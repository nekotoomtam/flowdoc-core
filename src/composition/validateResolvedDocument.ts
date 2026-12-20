import {isPaperSize,paperSizePt} from './paperSize.js';
import { validateRowGroupMetadata } from './validateRowGroupMetadata.js';
import {validateFormatInstances} from './validateFormatInstances.js';
import type {ResolvedDocument} from './resolvedDocument.js';
import { validateNumbering } from '../template/pageNumbering.js';
import { validatePageBand } from '../template/pageBands.js';
import { validateDestinations } from './linkContract.js';
import { validateGraphWithIds } from '../template/validateGraph.js';
import { isJson } from '../template/checks.js';
import {isFontSelection} from '../fonts/validateSelection.js';
import type { Issue } from '../result.js';
import {validEndingArea} from './endingArea.js';
import {validColumnRuleScope} from './columnRules.js';
const object = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const number = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const name = (v: unknown) => typeof v === 'string' && v.length > 0;
function keys(v: Record<string, unknown>, allowed: string[]) { return Object.keys(v).every(k => allowed.includes(k)); }
// Preserve independent sourceMap diagnostics even if graph validation
// short-circuited before it could visit every text child.
function collectIdsAfterGraphError(nodes: Record<string, unknown>): ReadonlySet<string> {
    const ids = new Set<string>(Object.keys(nodes));
    for (const n of Object.values(nodes))
        if (object(n) && n.type === 'text-block' && Array.isArray(n.children))
            for (const c of n.children)
                if (object(c) && typeof c.id === 'string')
                    ids.add(c.id);
    return ids;
}

// Validation guards untrusted JSON before typed layout; no implicit coercions.
export function validateResolvedDocument(input: unknown): Issue[] {
    const issues: Issue[] = [];
    const fail = (path: string, nodeId?: string) => issues.push({ code: 'LAYOUT_FAILED', path, message: 'Invalid or unsupported resolved document value', ...(nodeId ? { nodeId } : {}) });
    if (!isJson(input) || !object(input)) {
        fail('document');
        return issues;
    }
    const d = input;
    if (d.nodeModelVersion!==20) {
        fail("nodeModelVersion");
        return issues;
    }
    if (!keys(d, ['schemaVersion', 'nodeModelVersion', 'template', 'book', 'styles', 'rootIds', 'nodes', 'sourceMap', 'formatInstances', ...([]), ...(['sections'])]) || ![1,2].includes(d.schemaVersion) || d.nodeModelVersion!==20)
        fail('document');
    if (!object(d.template) || !keys(d.template, ['templateId', 'docKey', 'version']) || !name(d.template.templateId) || !name(d.template.docKey) || !Number.isInteger(d.template.version) || d.template.version < 1)
        fail('template');
    issues.push(...validateBookStyles(d));
    if (!object(d.styles))
        return issues;
    if (!Array.isArray(d.rootIds) || (d.rootIds.length === 0 && !(Array.isArray(d.sections) && d.sections.some((s: any) => s?.role === 'cover' || s?.sourceKind === 'blank'))) || !d.rootIds.every(name) || !object(d.nodes) || !object(d.sourceMap)) {
        fail('graph');
        return issues;
    }
    const empty = { type: 'object' as const, fields: {} };
    const graph = validateGraphWithIds({ rootIds: d.rootIds, nodes: d.nodes }, { bodyColumns: true, pageBreaks: true, allowEmptyRoots: true, heightModes: true, fixedRootIds: Array.isArray(d.sections) ? d.sections.filter((s: any) => s?.sourceKind === 'authored').flatMap((s: any) => Array.isArray(s.rootIds) ? s.rootIds.filter((id: string) => d.sourceMap[id]?.origin === 'authored') : []) : [], styles: d.styles, globalSchema: empty, localSchema: empty, repeats: [], resolved: true, rowGroups: true, images: true, merged: true, links: true, contents: true, scopedContents: true, cellContent: true }, 'document');
    issues.push(...graph.issues.map(i => ({ ...i, code: 'LAYOUT_FAILED' })));
    const ids = graph.ids ?? collectIdsAfterGraphError(d.nodes);
    for (const [id, s] of Object.entries(d.sourceMap)) {
        if (object(s) && ['areaId', 'areaEntryIndex', 'areaFormatId'].some(k => Object.hasOwn(s, k)) && (!name(s.areaId) || s.areaId.includes('~') || !name(s.areaFormatId) || s.areaFormatId.includes('~') || !Number.isSafeInteger(s.areaEntryIndex) || s.areaEntryIndex < 0))
            fail('sourceMap.' + id);
        if (!ids.has(id) || !object(s) || !keys(s, ['contentIndex', 'format', 'sourceId', 'itemIndex', ...(['groupId', 'groupIndex']), ...(['repeatId']), ...(['areaId', 'areaEntryIndex', 'areaFormatId']), ...(['origin', 'sectionId'])]) || !(s.origin === 'authored' ? s.contentIndex === undefined && s.format === undefined : Number.isInteger(s.contentIndex) && s.contentIndex >= 0 && name(s.format)) || !name(s.sourceId) || (s.itemIndex !== undefined && (!Number.isInteger(s.itemIndex) || s.itemIndex < 0)) || (s.repeatId !== undefined && (!name(s.repeatId) || s.repeatId.includes('~') || s.itemIndex === undefined)))
            fail('sourceMap.' + id);
    }
    validateSections(d, issues);
    if(!issues.length)issues.push(...validateFormatInstances(d as ResolvedDocument));
    if(!issues.length){
        const document=d as ResolvedDocument;
        for(const [index,section] of document.sections!.entries())
            if(!validColumnRuleScope(section,document))issues.push({code:'LAYOUT_FAILED',
                path:`sections[${index}].rootIds`,message:'Column continuation requires one unmerged body grid and a repeating table footer'});
    }
    if(!issues.length){
        const scopes=new Set<string>();
        for(const node of Object.values(d.nodes) as any[])if(node.type==='table-of-contents'){
            const key=node.props.scope.kind==='document'?'document':'section:'+d.sourceMap[node.id].sectionId;
            if(scopes.has(key))fail('nodes.'+node.id+'.props.scope',node.id);
            scopes.add(key);
        }
    }
    for (const id of d.rootIds)
        if (!Object.hasOwn(d.sourceMap, id))
            fail('sourceMap.' + id);
    ;
    if (!issues.length)
        issues.push(...validateRowGroupMetadata(d));
    if (!issues.length)
        issues.push(...validateDestinations(d as import('./resolvedDocument.js').ResolvedDocument));
    return issues;
}
export function validateBookStyles(d: Record<string, any>): Issue[] {
    const issues: Issue[] = [];
    const fail = (path: string) => issues.push({ code: "LAYOUT_FAILED", path, message: "Invalid page or text style" });
    const page = d.book?.page;
    if (!object(d.book) || !keys(d.book, ['contentSlot', 'page']) || d.book.contentSlot !== 'body' || !object(page) || !keys(page, ['size', 'orientation', 'margin']) || !isPaperSize(page.size) || !['portrait', 'landscape'].includes(page.orientation) || !object(page.margin))
        fail('book');
    else {
        if (!keys(page.margin, ['top', 'right', 'bottom', 'left']))
            fail('book.page.margin');
        const values: Record<string, number> = {};
        for (const side of ['top', 'right', 'bottom', 'left']) {
            const v = page.margin[side];
            if (!object(v) || !keys(v, ['value', 'unit']) || !['pt', 'mm'].includes(v.unit) || typeof v.value !== 'number' || !Number.isFinite(v.value) || v.value < 0)
                fail('book.page.margin.' + side);
            else
                values[side] = v.value * (v.unit === 'mm' ? 72 / 25.4 : 1);
        }
        const [w,h]=paperSizePt({size:page.size,orientation:page.orientation});
        if ((values.left ?? Infinity) + (values.right ?? Infinity) >= w || (values.top ?? Infinity) + (values.bottom ?? Infinity) >= h)
            fail('book.page.margin');
    }
    if (!object(d.styles)) {
        fail('styles');
        return issues;
    }
    for (const [id, s] of Object.entries(d.styles)) {
        if(object(s)&&((s.color!==undefined&&(typeof s.color!=='string'||!/^[0-9a-f]{6}$/i.test(s.color)))||
            (s.underline!==undefined&&typeof s.underline!=='boolean')))fail('styles.'+id);
        if(d.schemaVersion===2){
            if(!object(s)||!keys(s,['font','fontSize','lineHeightPt', 'color', 'underline'])||!isFontSelection(s.font))
                issues.push({code:'INVALID_FONT_SELECTION',path:'/styles/'+id.replaceAll('~','~0').replaceAll('/','~1')+'/font',message:'Invalid font selection'});
            if(!object(s)||!object(s.fontSize)||!keys(s.fontSize,['value','unit'])||s.fontSize.unit!=='pt'||!number(s.fontSize.value)||!number(s.lineHeightPt))fail('styles.'+id);
            continue;
        }
        if (!object(s) || !keys(s, ['fontFamilyKey', 'fontWeight', 'fontStyle', 'fontSize', 'lineHeightPt', 'color', 'underline']) || s.fontFamilyKey !== 'sarabun' || !['normal', 'bold'].includes(s.fontWeight) || (s.fontStyle !== undefined && !['normal', 'italic'].includes(s.fontStyle)) || !object(s.fontSize) || !keys(s.fontSize, ['value', 'unit']) || s.fontSize.unit !== 'pt' || !number(s.fontSize.value) || !number(s.lineHeightPt))
            fail('styles.' + id);
    }
    return issues;
}
function validateSections(d: Record<string, any>, issues: Issue[]): void {
    const fail = (path: string) => issues.push({ code: 'LAYOUT_FAILED', path, message: 'Invalid section membership or page' });
    if (!Array.isArray(d.sections) || !d.sections.length) {
        fail('sections');
        return;
    }
    const seen = new Set<string>(), roots: string[] = [], members = new Map<string, string>();
    for (const [i, s] of d.sections.entries()) {
        const p = `sections[${i}]`;
        if (!object(s) || !keys(s, [...(['definitionId','instanceKey','sectionKey']),'endingArea','bodySideBorders','sectionId', 'pageLayoutId', 'page', 'rootIds', ...(['numbering']), ...(['headerMode', 'footerMode']), ...(['header', 'footer']), ...(['role', 'sourceKind'])]) || !name(s.sectionId) || s.sectionId.includes('~') || seen.has(s.sectionId) || !name(s.pageLayoutId) || s.pageLayoutId.includes('~') || !Array.isArray(s.rootIds) || !s.rootIds.every(name)) {
            fail(p);
            continue;
        }
        if ((!['body', 'cover'].includes(s.role) || !['authored', 'blank'].includes(s.sourceKind) || (s.role === 'cover' && (i !== 0 || s.sourceKind !== 'authored')) || (s.sourceKind === 'blank' && s.rootIds.length)))
            fail(p);
        if(!validEndingArea(s,d as ResolvedDocument))fail(p+'.endingArea');
        if(Object.hasOwn(s,'bodySideBorders')&&typeof s.bodySideBorders!=='boolean')fail(p+'.bodySideBorders');
        for (const k of ['headerMode', 'footerMode'])
            if (!['all', 'first', 'continuation', 'none'].includes(s[k]))
                fail(p + '.' + k);
        issues.push(...validateNumbering(s, p).map(e => ({ ...e, code: 'LAYOUT_FAILED' })));
        for (const k of ['header', 'footer'])
            if (Object.hasOwn(s, k))
                issues.push(...validatePageBand(s[k], d.styles, p + '.' + k, true, undefined, s.sectionId, true).map(e => ({ ...e, code: 'LAYOUT_FAILED' })));
        if((!name(s.definitionId)||!name(s.instanceKey)||!name(s.sectionKey)||s.sectionId!=='instance-'+s.instanceKey))fail(p+'.instanceKey');
        seen.add(s.sectionId);
        roots.push(...s.rootIds);
        issues.push(...validateBookStyles({schemaVersion:d.schemaVersion, book: { contentSlot: 'body', page: s.page }, styles: d.styles }).map(e => ({ ...e, path: e.code==='INVALID_FONT_SELECTION'?e.path:p + '.' + e.path })));
        const pending = [...s.rootIds], visited = new Set<string>();
        while (pending.length) {
            const id = pending.pop()!;
            if (visited.has(id)) {
                fail(p + '.rootIds');
                continue;
            }
            visited.add(id);
            if (members.has(id)) {
                fail(p + '.rootIds');
                continue;
            }
            members.set(id, s.sectionId);
            const n = d.nodes[id];
            if (!object(n))
                continue;
            if (n.type === 'text-block' && Array.isArray(n.children))
                for (const c of n.children)
                    if (object(c))
                        members.set(c.id, s.sectionId);
            if (n.type === 'table' && n.props?.tableOffsetRatio !== undefined &&
                (s.role !== 'body' || s.sourceKind !== 'authored' || d.sourceMap[id]?.areaId !== undefined))
                fail(p + '.rootIds');
            if (n.type === 'columns' && Array.isArray(n.columns)) {
                if (s.role !== 'body' || s.sourceKind !== 'authored' || d.sourceMap[id]?.areaId !== undefined)
                    fail(p + '.rootIds');
                for (const column of n.columns) {
                    if (!object(column) || !Array.isArray(column.childIds)) continue;
                    for (const child of column.childIds) {
                        if (!name(child)) continue;
                        if (d.sourceMap[child]?.areaId !== undefined) fail('sourceMap.' + child);
                        pending.push(child);
                    }
                }
            }
            for (const key of ['rowIds', 'cellIds', 'childIds'])
                if (Array.isArray(n[key]))
                    pending.push(...n[key]);
        }
    }
    if (JSON.stringify(roots) !== JSON.stringify(d.rootIds))
        fail('sections.rootIds');
    for (const [id, s] of Object.entries(d.sourceMap))
        if (!object(s) || s.origin !== 'authored' || members.get(id) !== s.sectionId)
            fail('sourceMap.' + id);
    for (const id of members.keys())
        if (!Object.hasOwn(d.sourceMap, id))
            fail('sourceMap.' + id);
}
