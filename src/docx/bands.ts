import {paperSizePt} from '../composition/paperSize.js';
import { required } from './types.js';
import { Paragraph, Table, TableRow, TableCell, WidthType, TableLayoutType, BorderStyle, LineRuleType, type FileChild, type Run } from 'docx';
import { fail, type ExportIntent } from './types.js';
import { toPoints, toTwips, columnGrid } from './units.js';
import { buildTextParagraph } from './text.js';
import { buildImageParagraph } from './images.js';
import { textEnvelope } from './font-envelope.js';
import { buildTable,nativeFrame,structuralParagraph } from './tables.js';
import {bandTableEnvelope,frameEnvelope} from './bandTableEnvelope.js';
import type { NavigationContext } from './fields.js';
const take = (r: any) => { if (!r.ok)
    fail(r.issues[0].code, r.issues[0].path, r.issues[0].message); return r.value; };
const noBorder = { style: BorderStyle.NONE, size: 0, color: 'auto' }, borders = { top: noBorder, left: noBorder, bottom: noBorder, right: noBorder, insideHorizontal: noBorder, insideVertical: noBorder };
export {nativeRule} from './native-rule.js';
import {nativeRule} from './native-rule.js';
export function buildBand(intent: ExportIntent, band: any, scope: string, page: any, ctx: NavigationContext, options: {
    mapHeaderGap?: boolean;
    bandCellOffsets?: boolean;
    firstTableCellRun?: (topTwips:number)=>Run;
} = {}) {
    const bounds = band.sizing?.mode === 'content' ? band.sizing : undefined;
    const physicalWidth = paperSizePt(page)[0], left = band.placement ? toPoints(band.placement.left) : toPoints(page.margin.left), right = band.placement ? toPoints(band.placement.right) : toPoints(page.margin.right), width = physicalWidth - left - right;
    let imageReferences = 0;
    const quantization: any[] = [];
    function stack(ids: string[], available: number, afterTwips = 0): {
        children: (Paragraph | Table)[];
        height: number;
        overhead: number;
    } {
        const children: (Paragraph | Table)[] = [];
        let height = 0, overhead = 0;
        for (const id of ids) {
            const n = band.nodes[id];
            if (n.type === 'text-block') {
                if (n.props.heightMode === 'fixed' && n.children.length)
                    fail('DOCX_CAPABILITY_UNSUPPORTED', scope + '.' + id, 'Fixed band text frame unverified');
                const h = n.props.heightMode === 'fixed' ? toPoints(n.props.height) : textEnvelope(intent, id, scope, available);
                height += h;
                children.push(take(buildTextParagraph(intent, id, { scope, navigation: { ...ctx, inBand: true }, spaceAfterTwips: id === ids.at(-1) ? afterTwips : 0 })).paragraph);
            }
            else if (n.type === 'image') {
                if (toPoints(n.props.width) > available)
                    fail('DOCX_GEOMETRY_UNREPRESENTABLE', scope + '.' + id, 'Band image exceeds column');
                height += toPoints(n.props.height) + 1;
                overhead += 1;
                imageReferences++;
                children.push(take(buildImageParagraph(intent, id, scope)).paragraph);
            }
            else if (n.type === 'line') {
                const r = nativeRule(n, available);
                quantization.push({kind:'rule-thickness-quantization',scope,...r.quantization});
                height += r.heightPt;
                children.push(r.paragraph);
            }
            else if(n.type==='table'){
                const measured=bandTableEnvelope(intent,scope,id);
                height+=measured.height;
                overhead+=measured.overhead;
                imageReferences+=measured.imageReferences;
                children.push(take(buildTable(intent,id,{...ctx,inBand:true},undefined,scope,options.bandCellOffsets,
                    id===band.rootIds[0]?options.firstTableCellRun:undefined)).table);
                if(id!==ids.at(-1)){
                    children.push(structuralParagraph());
                    height+=1;
                    overhead+=1;
                }
            }
            else if(n.type==='frame'){
                children.push(nativeFrame(intent,n,available,scope,{...ctx,inBand:true}));
                height+=frameEnvelope(intent,scope,n,available);
                if(id!==ids.at(-1)){
                    children.push(structuralParagraph());
                    height+=1;
                    overhead+=1;
                }
            }
            else if (n.type === 'columns') {
                const gap = n.props.gap ? toPoints(n.props.gap) : 0, total = n.columns.reduce((s: number, c: any) => s + c.weight, 0), usable = available - gap * (n.columns.length - 1);
                if (usable <= 0)
                    fail('DOCX_GEOMETRY_UNREPRESENTABLE', scope + '.' + id, 'No usable band column width');
                const lengths: any[] = [], parts: {
                    children: (Paragraph | Table)[];
                    height: number;
                    overhead: number;
                }[] = [];
                for (const [i, c] of n.columns.entries()) {
                    const cw = usable * c.weight / total;
                    lengths.push({ unit: 'pt', value: cw });
                    parts.push(stack(c.childIds, cw));
                    if (i < n.columns.length - 1 && gap > 0) {
                        lengths.push({ unit: 'pt', value: gap });
                        parts.push({ children: [], height: 1, overhead: 1 });
                    }
                }
                const grid = columnGrid(lengths);
                grid.forEach((twips, i) => { const sourcePt = lengths[i].value; if (twips / 20 !== sourcePt)
                    quantization.push({ kind: 'band-grid-quantization', path: scope + '.' + id + '.derivedColumns.' + i, sourcePt, twips, errorPt: twips / 20 - sourcePt }); });
                const cells = parts.map((p, i) => new TableCell({ children: p.children.length ? p.children : [structuralParagraph()], width: { type: WidthType.DXA, size: required(grid[i], 'band.column.width') }, margins: { top: 0, right: 0, bottom: 0, left: 0 } }));
                children.push(new Table({ rows: [new TableRow({ children: cells, cantSplit: true })], columnWidths: grid, width: { type: WidthType.DXA, size: grid.reduce((a, b) => a + b, 0) }, layout: TableLayoutType.FIXED, borders }));
                height += Math.max(...parts.map(p => p.height), 1);
                overhead += parts.reduce((a,b)=>a.height>=b.height?a:b).overhead;
            }
            else
                fail('DOCX_CAPABILITY_UNSUPPORTED', scope + '.' + id, 'Unsupported band node');
        }
        if (children.at(-1) instanceof Table) {
            children.push(structuralParagraph(afterTwips));
            height += 1;
            overhead += 1;
        }
        return { children, height, overhead };
    }
    const built = stack(band.rootIds, width, options.mapHeaderGap && band.gap ? toTwips(band.gap) : 0);
    if (left !== toPoints(page.margin.left) || right !== toPoints(page.margin.right)) {
        const grid = columnGrid([{ unit: 'pt', value: width }]);
        const wrapper = new Table({ rows: [new TableRow({ children: [new TableCell({ children: built.children.length ? built.children : [structuralParagraph()], margins: { top: 0, right: 0, bottom: 0, left: 0 }, width: { type: WidthType.DXA, size: required(grid[0], 'band.wrapper.width') } })], cantSplit: true })], columnWidths: grid, width: { type: WidthType.DXA, size: required(grid[0], 'band.wrapper.width') }, indent: { type: WidthType.DXA, size: Math.round((left - toPoints(page.margin.left)) * 20) }, layout: TableLayoutType.FIXED, borders });
        built.children = [wrapper, structuralParagraph()];
        built.height += 1;
        built.overhead += 1;
    }
    if (bounds?.minHeight || bounds?.maxHeight) {
        const minimum = bounds.minHeight ? toPoints(bounds.minHeight) : 0;
        const maximum = bounds.maxHeight ? toPoints(bounds.maxHeight) : Infinity;
        const contentHeight = built.height - built.overhead;
        if (contentHeight > maximum + 1e-6)
            fail('DOCX_GEOMETRY_UNREPRESENTABLE', scope + '.sizing.maxHeight', 'Page band exceeds configured height');
        // Keep native text editable. Fill only the unused space below the content.
        const slack = Math.max(0, Math.ceil((minimum - contentHeight) * 20 - 1e-6));
        if (slack) {
            built.children.push(new Paragraph({run:{size:2,sizeComplexScript:2},spacing:{before:0,after:0,line:slack,lineRule:LineRuleType.EXACT}}));
            built.height += slack / 20;
        }
    }
    if (band.sizing?.mode === 'fixed') {
        const sourceHeightPt = toPoints(band.sizing.height), structuralOverheadPt = built.overhead, contentBoundPt = built.height - structuralOverheadPt;
        if (contentBoundPt > sourceHeightPt + 1e-6)
            fail('DOCX_CAPABILITY_UNSUPPORTED', scope + '.sizing', 'Band content exceeds the fixed source height');
        // Retain every native paragraph and image; never force an Exact row
        // that clips content. Account for Word's required structural paragraphs.
        const slackTwips = Math.max(0, Math.round((sourceHeightPt - contentBoundPt) * 20));
        if (slackTwips) built.children.push(new Paragraph({run:{size:2,sizeComplexScript:2},spacing:{before:0,after:0,line:slackTwips,lineRule:LineRuleType.EXACT}}));
        built.height += slackTwips / 20;
        quantization.push({kind:'fixed-band-native-reservation',scope,sourceHeightPt,contentBoundPt,structuralOverheadPt,nativeReservedHeightPt:built.height,policy:'source-height-plus-native-structural-overhead',wordVerified:false});
    }
    return { children: built.children.length ? built.children : [structuralParagraph()], reservedHeightTwips: Math.max(20, Math.ceil(built.height * 20)), imageReferences, offsetTwips: band.placement ? toTwips(band.placement.offset) : undefined, gapTwips: band.gap ? toTwips(band.gap) : 0, provisional: true, wordFootprintVerified: false, quantization };
}
