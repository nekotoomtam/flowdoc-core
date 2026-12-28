import {formulaSource} from '../data/numericValues.js';
import { validateNumbering } from './pageNumbering.js';
import {normalizeOutputName} from './outputName.js';
import {isFormatSizing} from './formatSizing.js';
import { createHash } from 'node:crypto';
import { object, keys, name, own, isJson, issue, writeCanonicalJson, freeze } from './checks.js';
import { validateSchemas } from './validateSchemas.js';
import { validatePageSections } from './pageSections.js';
import { validatePageBand } from './pageBands.js';
import { validateGraph } from './validateGraph.js';
import { buildAreaIndex } from './areas.js';
import { validateValues } from '../data/validateValues.js';
import {prepareAssembly} from '../data/prepareAssembly.js';
import type { Format, ValidatedTemplate, ObjectSchema } from './types.js';
import type { Issue, Result } from '../result.js';
const empty: ObjectSchema = { type: 'object', fields: {} };
export function validateOwnedTemplate(input: unknown): Result<ValidatedTemplate> {
    const issues: Issue[] = [], fail = (p: string) => issues.push(issue('INVALID_TEMPLATE', p));
    // Both raw JSON and object inputs enter through this single check.
    // Check descriptors before accessing the model version or cloning.
    if (!isJson(input) || !object(input) || input.nodeModelVersion!==20)
        return {ok:false,issues:[issue('INVALID_TEMPLATE','nodeModelVersion','Only model20 documents are supported')],warnings:[]};
    const t = structuredClone(input) as any;
    if (!keys(t, ['schemaVersion', 'nodeModelVersion', 'templateId', 'docKey', 'version', 'name', 'defaultFileName', 'book', 'styles', 'globalSchema', 'examples', 'pageLayouts', 'sections', 'areaFormats']) || ![1,2].includes(t.schemaVersion) || t.nodeModelVersion!==20)
        fail('template');
    if(own(t,'defaultFileName')){const value=normalizeOutputName(t.defaultFileName);if(value===undefined)fail('defaultFileName');else if(value==='')delete t.defaultFileName;else t.defaultFileName=value;}
    for (const k of ['templateId', 'docKey', 'name'])
        if (!name(t[k]))
            fail(k);
    if (!Number.isInteger(t.version) || t.version < 1)
        fail('version');
    validateSchemas(t.globalSchema, 'globalSchema', issues, false, true, true, true, true, 2);
    if (!Array.isArray(t.sections) || !t.sections.length)
        fail('sections');
    const seen = new Set<string>(), areaIds = new Set<string>();
    const schemas: any[] = [t.globalSchema];
    for (const [i, s] of (Array.isArray(t.sections) ? t.sections : []).entries()) {
        const p = `sections[${i}]`;
        if (!object(s)) {
            fail(p);
            continue;
        }
        issues.push(...validateNumbering(s, p));
        if ((s.source?.kind === 'content' || own(s,'formats') || own(s,'key')))
            fail(p + '.source');
        validateSchemas(s.inputSchema, p + '.inputSchema', issues, false, true, true, true, true, 2, 0, true);
        schemas.push(s.inputSchema);
        for (const k of ['header', 'footer'])
            if (own(s, k) && !issues.length)
                issues.push(...validatePageBand(s[k], t.styles, p + '.' + k, false, { global: t.globalSchema, section: s.inputSchema, [k]: s[k]?.inputSchema }, p, true,true));
    }
    if (issues.length)
        return { ok: false, issues, warnings: [] };
    issues.push(...validatePageSections(t));
    for (const schema of schemas)
        for (const f of Object.values(schema.fields) as any[])
            if (f.type === 'area') {
                if (areaIds.has(f.areaId))
                    fail('areaId');
                areaIds.add(f.areaId);
            }
    if (t.areaFormats !== undefined && !object(t.areaFormats))
        fail('areaFormats');
    if (!issues.length)
        issues.push(...validateOwnedAreas(t));
    if (!Array.isArray(t.examples))
        fail('examples');
    if (issues.length)
        return { ok: false, issues, warnings: [] };
    const hash = createHash('sha256');
    writeCanonicalJson(t,chunk=>hash.update(chunk));
    const fingerprint = hash.digest('hex'), names = new Set<string>();
    for (const [i, e] of t.examples.entries()) {
        if (!object(e) || !keys(e, ['name', 'request']) || !name(e.name) || names.has(e.name)) {
            fail(`examples[${i}]`);
            continue;
        }
        names.add(e.name);
        if (e.request?.version !== t.version)
            fail(`examples[${i}].request.version`);
        const r = prepareAssembly(t,fingerprint,e.request);
        issues.push(...[...(!r.ok ? r.issues : []), ...r.warnings].map(x => ({ ...x, code: 'INVALID_TEMPLATE', path: `examples[${i}].request.` + x.path })));
    }
    return issues.length ? { ok: false, issues, warnings: [] } : { ok: true, value: freeze({ definition: t, fingerprint }), warnings: [] };
}
function validateOwnedGraph(t: import('./types.js').TemplateDefinition, s: import('./types.js').TemplateDefinition['sections'][number], f: Format, path: string, areas = true, fixedRootIds: string[] = []): Issue[] { return validateGraph(f.fragment, { assembly:true,  pageBreaks: true, fixedRootIds, styles: t.styles, globalSchema: t.globalSchema, localSchema: f.inputSchema, scopeSchemas: { global: t.globalSchema, section: s.inputSchema, local: f.inputSchema }, rowGroups: true, groupLabelSpans:true, groupDeclarations: f.rowGroups, repeats: f.repeats, cellRepeats: f.cellRepeats ?? [], heightModes: true, images: true, merged: true, links: true, contents: true, scopedContents:true, cellContent: true, itemImages: true, areas }, path + '.fragment'); }
function validateOwnedAreas(t: import('./types.js').TemplateDefinition): Issue[] {
    const issues: Issue[] = [], fail = (p: string) => issues.push(issue('INVALID_TEMPLATE', p)), index = buildAreaIndex(t), placements = new Map<string, {
        section: import('./types.js').TemplateDefinition['sections'][number];
        count: number;
        topLevel: boolean;
    }>();
    for (const s of t.sections)
        for (const [host, f] of (s.source.kind === 'authored' ? [['', s.source] as const] : []))
            for (const n of Object.values(f.fragment.nodes))
                if (n.type === 'area') {
                    const a = index.byId.get(n.props.areaId), p = `sections.${s.id}.area.${n.props.areaId}`;
                    const minimum=n.props.minPreviousRows??n.props.minPreviousItems;
                    if(minimum!==undefined&&f.fragment.nodes[f.fragment.rootIds.at(-2)!]?.type!=='table')fail(p+'.minPreviousRows');
                    if((n.props.verticalAlign==='bottom'||minimum!==undefined) && (s.role==='cover'||f.fragment.rootIds.at(-1)!==n.id||[...(a?.formatsByKey.values()??[])].some(v=>v.format.sizing?.mode==='fixed'||Object.values(v.format.fragment.nodes).some(n=>n.type==='page-break'||n.type==='table-of-contents'))))fail(p+'.verticalAlign');
                    if (!a || (a.sectionId !== undefined && a.sectionId !== s.id)) {
                        fail(p);
                        continue;
                    }
                    const prev = placements.get(a.field.areaId);
                    placements.set(a.field.areaId, { section: s, count: (prev?.count ?? 0) + 1, topLevel: f.fragment.rootIds.includes(n.id) });
                    const cell = Object.values(f.fragment.nodes).find((v: any) => v.type === 'table-cell' && v.childIds.includes(n.id)) as any;
                    if (cell) {
                        const row = Object.values(f.fragment.nodes).find((v: any) => v.type === 'table-row' && v.cellIds.includes(cell.id)) as any;
                        const table = Object.values(f.fragment.nodes).find((v: any) => v.type === 'table' && v.rowIds.includes(row?.id)) as any;
                        if (!row || !table || table.rowIds.indexOf(row.id) < table.props.headerRowCount || f.repeats.some(r => r.rowTemplateId === row.id) || f.cellRepeats?.some(r => r.childTemplateIds.includes(n.id)))
                            fail(p);
                        for (const sf of a.formatsByKey.values())
                            if (!sf.format.fragment?.rootIds?.every(id => ['text-block', 'image'].includes(sf.format.fragment.nodes[id]?.type ?? '')))
                                fail(p + '.cellContent');
                    }
                }
    const names = new Set<string>();
    for (const [id, f] of Object.entries(t.areaFormats ?? {})) {
        const p = 'areaFormats.' + id, a = index.byId.get(f?.ownerAreaId), place = a && placements.get(a.field.areaId), key = JSON.stringify([f?.ownerAreaId, f?.key]);
        if (!name(id) || id.includes('~') || !object(f) || !keys(f, ['key', 'ownerAreaId', 'label', 'description', 'inputSchema', 'fragment', 'repeats', 'cellRepeats', 'sizing', ...(['rowGroups'])]) || !name(f.key) || !a || !place || names.has(key)) {
            fail(p);
            continue;
        }
        names.add(key);
        if(own(f,'sizing')&&(!isFormatSizing(f.sizing)||(f.sizing.mode==='fixed'&&(!place.topLevel||Object.values(f.fragment?.nodes??{}).some((n:any)=>n?.type==='table-of-contents')))))fail(p+'.sizing');
        const valid = validateSchemas(f.inputSchema, p + '.inputSchema', issues, false, true, true, true, false, 2);
        if (!Array.isArray(f.repeats) || (f.cellRepeats !== undefined && !Array.isArray(f.cellRepeats)))
            fail(p + '.repeats');
        else if (valid)
            issues.push(...validateOwnedGraph(t, place.section, f, p, false, place.topLevel ? f.fragment.rootIds : []));
    }
    for (const [i,s] of t.sections.entries()) for (const [key,f] of Object.entries(s?.inputSchema?.fields??{})) {
        if (f?.type==='number' && own(f,'formula') && !formulaSource(f.formula,s.inputSchema,index)) fail('sections.'+i+'.inputSchema.fields.'+key+'.formula');
    }
    for (const [id, a] of index.byId) {
        if (placements.get(id)?.count !== 1 || !a.formatsByKey.size)
            fail('area.' + id);
        if (own(a.field, 'default')) {
            const errors: Issue[] = [], warnings: Issue[] = [];
            validateValues({ type: 'object', fields: { [a.key]: a.field } }, { [a.key]: a.field.default }, 'area.' + id, errors, warnings, 'request', false, index);
            issues.push(...[...errors, ...warnings].map(i => ({ ...i, code: 'INVALID_TEMPLATE' })));
        }
    }
    return issues;
}
