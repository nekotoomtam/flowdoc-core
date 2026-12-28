import {nativeRule} from './native-rule.js';
import { required } from './types.js';
import {resolveTableStroke,legacyTableStrokeGeometry} from '../composition/strokeStyle.js';
import {frameBox} from '../composition/frame.js';
import type {FrameBlock} from '../composition/resolvedDocument.js';
import {nativeStroke} from './borders.js';
import {columnGeometry} from '../composition/columnGeometry.js';
import {paperSizePt} from '../composition/paperSize.js';
import type {ColumnsBlock} from '../composition/resolvedDocument.js';
import { columnGrid, toPoints, toTwips } from './units.js';
import { deriveTableSpace, type TableSpaceDecision } from './geometry-policy.js';
import { Table, TableRow, TableCell, Paragraph, WidthType, TableLayoutType, BorderStyle, VerticalMergeType, LineRuleType, HeightRule, type FileChild, type Run } from 'docx';
import { capture, fail, type ExportIntent, type Result } from './types.js';
import { requireGenuineIntent } from './profile.js';
import { deriveReadingPlan, type ReadingPlan } from './groups.js';
import { buildTextParagraph } from './text.js';
import { baselineDecision,tableWidthProven } from './metric-baseline.js';
import {sourceGuide} from './source-layout.js';
import { buildImageParagraph } from './images.js';
import {sourceGraph,type NavigationContext} from './fields.js';
import {distributeVerticalOffsets} from './cell-vertical-offsets.js';
import {deriveMergedCellTopInset,type MergedCellTopInsetDecision} from './merged-cell-top-insets.js';
import {compoundTableRows} from './compound-table-strokes.js';
export type TableSpaceReceipt = {
    nodeId: string;
    scope: string;
    cellBorderPolicy: 'explicit-merged-cell-perimeter';
    policy: TableSpaceDecision['policy'];
    reason: string;
    horizontalPolicy: 'border-centre-inset' | 'border-centre-inset-preserve-width' | 'retain-native';
    verticalOffsetPolicy:'row-minimum-margins-and-paragraph-offsets'|'band-cell-paragraph-offsets'|'retain-native';
    mergedCellTopInsets:MergedCellTopInsetDecision[];
    cells: {
        nodeId: string;
        sourceTopPt: number;
        sourceBottomPt: number;
        sourceTopTwips: number;
        sourceBottomTwips: number;
        nativeTopTwips: number;
        nativeBottomTwips: number;
        paragraphBeforeTwips:number;
        paragraphAfterTwips:number;
        sourceLeftTwips: number;
        sourceRightTwips: number;
        nativeLeftTwips: number;
        nativeRightTwips: number;
    }[];
    baselinePolicy: 'native-at-least-unmatched' | 'per-paragraph-metric-or-native';
    baselineMatchVerified: false;
    terminalStrokeCompensationPt: number;
};
const take = <T>(r: Result<T>): T => { if (!r.ok) {
    const e = required(r.issues[0], 'issues');
    fail(e.code, e.path ?? 'nodes', e.message);
} return r.value; };
export function structuralParagraph(afterTwips = 0,beforeTwips = 0,lineTwips = 20) { return new Paragraph({ run: { size: 2, sizeComplexScript: 2, bold: false, italics: false }, spacing: { before: beforeTwips, after: afterTwips, line: lineTwips, lineRule: LineRuleType.EXACT } }); }
export function nativeFrame(intent:ExportIntent,node:FrameBlock,availableWidth:number,scope:string,navigation?:NavigationContext){
 const box=frameBox(node,availableWidth);
 if(!box.fits)fail('DOCX_GEOMETRY_UNREPRESENTABLE',scope+'.'+node.id,'Frame exceeds available width or fixed height',node.id);
 const twips=(pt:number)=>Math.round(pt*20);
 const width={type:WidthType.DXA,size:twips(box.width)};
 const edge=nativeStroke(box.stroke);
 const borders={top:edge,right:edge,bottom:edge,left:edge};
 const paragraphs=node.childIds.map(id=>take(buildTextParagraph(intent,id,{scope,...(navigation?{navigation}:{})})).paragraph);
 const cell=new TableCell({
  width,borders,children:paragraphs.length?paragraphs:[structuralParagraph()],
  margins:{top:twips(box.top),right:twips(box.right),bottom:twips(box.bottom),left:twips(box.left)},
 });
 // Word adds the cell's vertical margins to its row height.
 const height=twips(box.fixedHeight??box.minHeight)-twips(box.top)-twips(box.bottom);
 const row=new TableRow({children:[cell],cantSplit:true,height:{
  value:Math.max(height,1),rule:box.fixedHeight===undefined?HeightRule.ATLEAST:HeightRule.EXACT,
 }});
 return new Table({width,borders,rows:[row],columnWidths:[width.size],layout:TableLayoutType.FIXED});
}
function textParts(intent: ExportIntent, id: string, plan: ReadingPlan, forceKeep = false, navigation?: NavigationContext, protectedFlow = false,offsets?:{before:number;after:number},measuredLines=false) {
 const fragments=plan.fragments.filter(f=>f.nodeId===id).sort((a,b)=>a.start-b.start);
 return fragments.map((f,i)=>take(buildTextParagraph(intent,id,{...f,measuredLines,keepNext:forceKeep||f.keepNext,ordinaryBodyOrCell:!protectedFlow&&!plan.edges.some(e=>e.from===id||e.to===id),...(navigation?{navigation}:{}),...(offsets?{spaceBeforeTwips:i===0?offsets.before:0,spaceAfterTwips:i===fragments.length-1?offsets.after:0}:{})})).paragraph);
}
export function buildTable(intent: ExportIntent, nodeId: string, navigation?: NavigationContext,bodyHeightPt?:number,scope='nodes',cellOffsets=false,firstCellRun?:(topTwips:number)=>Run,keepLastWithClosing=false,pageDividers=false,inlineTotalRow?:number,measuredTailRows?:number,separateTopPt=0,separateBottom=false,detachedTank=false): Result<{
    table: Table;
    receipt: {
        spacePolicy: TableSpaceReceipt;
        nodeId: string;
        logicalCellIds: string[];
        continuationCells: number;
        structuralEmptyParagraphs: number;
        keptRowIds: string[];
        groupEdges: number;
        wordLayoutVerified: false;
    };
}> {
    return capture(() => {
        requireGenuineIntent(intent);
        const nodes=sourceGraph(intent,scope), n=nodes[nodeId], mapped=intent.tables.find(t=>t.nodeId===nodeId&&t.scope===scope), inBand=scope!=='nodes';
        if (n?.type !== 'table' || !mapped)
            fail('DOCX_CAPABILITY_UNSUPPORTED', scope + '.' + nodeId, 'Expected source table');
        if (!n.rowIds.length)
            fail('DOCX_CAPABILITY_UNSUPPORTED', 'nodes.' + nodeId, 'Native empty table without rows is unsupported');
        const plainTextGrid = mapped.cells.every(cell => { const c = nodes[cell.nodeId]; return c.childIds.every((id: string) => nodes[id].type === 'text-block' && nodes[id].props.heightMode !== 'fixed'); });
        const sourcePoints = mapped.cells.map(cell => { const padding = nodes[cell.nodeId].props.padding; return { sourceTopPt: padding?.top ? toPoints(padding.top) : 4, sourceBottomPt: padding?.bottom ? toPoints(padding.bottom) : 4 }; });
        const decisions = mapped.cells.map((cell, i) => deriveTableSpace({ plainTextGrid, uniformSingleHalfPointBorder: legacyTableStrokeGeometry(n), ...required(sourcePoints[i], 'table.padding'), sourceTopTwips: cell.paddingTwips.top, sourceBottomTwips: cell.paddingTwips.bottom }));
        const allPadding = !inBand&&decisions.every(d => d.policy === 'border-centre-inset');
        // Word reserves a stroke outside the text margins. Shared row
        // margins also take the maxima across columns, even across a span.
        const width=n.props.borderWidth?toPoints(n.props.borderWidth):0;
        const groupedInset=!inBand&&plainTextGrid&&n.props.borderStyle==='single'&&!n.props.borders&&
            n.rowGroups?.length&&n.rowGroups.every((g:{groupLabel?:unknown;summaryRowId?:string})=>g.groupLabel&&g.summaryRowId)&&
            width>0&&sourcePoints.every(p=>Math.min(p.sourceTopPt,p.sourceBottomPt)>=width/2);
        const adapted = plainTextGrid && (allPadding||!!groupedInset);
        if(groupedInset)for(const [i,cell] of mapped.cells.entries()){
            const decision=required(decisions[i],'table.decision');
            decision.nativeTopTwips=cell.paddingTwips.top-Math.floor(width*10);
            decision.nativeBottomTwips=cell.paddingTwips.bottom-Math.ceil(width*10);
        }
        const border = nativeStroke(resolveTableStroke(n,'insideHorizontal'));
        const sides={top:nativeStroke(resolveTableStroke(n,'top')),right:nativeStroke(resolveTableStroke(n,'right')),bottom:nativeStroke(resolveTableStroke(n,'bottom')),left:nativeStroke(resolveTableStroke(n,'left')),insideHorizontal:border,insideVertical:nativeStroke(resolveTableStroke(n,'insideVertical')),headerBottom:nativeStroke(resolveTableStroke(n,'headerBottom'))};
        if(separateTopPt)sides.top={...sides.top,style:BorderStyle.NONE,size:0};
        if(separateBottom)sides.headerBottom={...sides.headerBottom,style:BorderStyle.NONE,size:0};
        // Ordinary open rows inherit the table outline. Explicit cell-level
        // NONE would override that outline at a native Word page boundary.
        // Keep merged tables on the explicit perimeter policy.
        const inheritOpenBodyEdges = sides.insideHorizontal.style === BorderStyle.NONE && sides.bottom.style !== BorderStyle.NONE && mapped.cells.every(cell => (nodes[cell.nodeId].props.rowSpan ?? 1) === 1 && (nodes[cell.nodeId].props.colSpan ?? 1) === 1);
        // Suppress paint explicitly while retaining the established spacing rules.
        // Source row flow excludes its painted stroke envelope. In the bounded
        // native Exact/one-line profile Word also reserves the terminal outer
        // stroke. Charge that emitted thickness once, at the physical last row,
        // rather than shifting following paragraphs or changing source geometry.
        // Guided rows own a separate frame budget; vertical merges can share
        // margins across physical rows and remain outside this accommodation.
        const terminalStrokeCompensationPt=allPadding&&plainTextGrid&&tableWidthProven(intent,nodeId)&&mapped.cells.every(cell=>{
            const c=nodes[cell.nodeId];return (c.props.rowSpan??1)===1&&c.childIds.length>0&&c.childIds.every((id:string)=>{
                const b=intent.textBlocks.find(t=>t.scope==='nodes'&&t.nodeId===id);
                return b?.text.trim()&& !sourceGuide(intent,id)&&baselineDecision(intent,'nodes',id)?.policy==='font-metric-exact';
            });
        })?border.size/8:0;
        const terminalCells=new Set<string>(nodes[n.rowIds.at(-1)!].cellIds);
        // Same measured half-stroke origin as the vertical mapper. Keep the
        // horizontal accommodation within proven text grids and exact4pt sides.
        const horizontal=allPadding&&plainTextGrid&&mapped.cells.every(cell=>{
            const c=nodes[cell.nodeId],padding=c.props.padding;
            return cell.paddingTwips.left===80&&cell.paddingTwips.right===80&&
                (!padding?.left||toPoints(padding.left)===4)&&(!padding?.right||toPoints(padding.right)===4)&&
                c.childIds.every((id:string)=>baselineDecision(intent,'nodes',id)?.policy==='font-metric-exact');
        });
        const preserveWidth=horizontal&&!tableWidthProven(intent,nodeId);
        const metricParagraphs=mapped.cells.some(cell=>nodes[cell.nodeId].childIds.some((id:string)=>baselineDecision(intent,'nodes',id)!==undefined));
        const spacePolicy: TableSpaceReceipt = { nodeId, scope, cellBorderPolicy: 'explicit-merged-cell-perimeter', terminalStrokeCompensationPt, policy: adapted ? 'border-centre-inset' : 'retain-native', horizontalPolicy: horizontal?(preserveWidth?'border-centre-inset-preserve-width':'border-centre-inset'):'retain-native',verticalOffsetPolicy:'retain-native', mergedCellTopInsets:[], reason: !plainTextGrid ? 'unverified-grid-or-content' : !allPadding ? 'unverified-vertical-padding' : 'bounded-half-stroke-inset', cells: mapped.cells.map((cell, i) => ({ nodeId: cell.nodeId, ...required(sourcePoints[i], 'table.padding'), sourceTopTwips: cell.paddingTwips.top, sourceBottomTwips: cell.paddingTwips.bottom, nativeTopTwips: adapted ? required(decisions[i], 'table.decision').nativeTopTwips : cell.paddingTwips.top, nativeBottomTwips: (adapted ? required(decisions[i], 'table.decision').nativeBottomTwips : cell.paddingTwips.bottom)-(terminalCells.has(cell.nodeId)?Math.round(terminalStrokeCompensationPt*20):0),paragraphBeforeTwips:0,paragraphAfterTwips:0,
            sourceLeftTwips:cell.paddingTwips.left,sourceRightTwips:cell.paddingTwips.right,
            nativeLeftTwips:cell.paddingTwips.left-(horizontal?5:0),nativeRightTwips:cell.paddingTwips.right+(horizontal?(preserveWidth?5:-5):0) })), baselinePolicy: metricParagraphs?'per-paragraph-metric-or-native':'native-at-least-unmatched', baselineMatchVerified: false };
        if(cellOffsets){
            // Word shares vertical cell margins across a row, including vMerge continuations.
            spacePolicy.verticalOffsetPolicy=inBand?'band-cell-paragraph-offsets':'row-minimum-margins-and-paragraph-offsets';
            for(const cell of spacePolicy.cells){
                cell.paragraphBeforeTwips=cell.nativeTopTwips;cell.nativeTopTwips=0;
                cell.paragraphAfterTwips=cell.nativeBottomTwips;cell.nativeBottomTwips=0;
            }
        }
        // In a measured, open grouped grid the source header padding
        // already includes the two strokes Word adds outside the text.
        if(cellOffsets&&!inBand&&!pageDividers&&(n.rowGroups?.length||inlineTotalRow!==undefined||detachedTank)&&n.props.headerRowCount===1&&
           n.props.repeatHeaderRows&&n.props.borderStyle==='none'&&n.props.borders?.top?.width&&n.props.borders.headerBottom?.width){
            const heading=new Set(nodes[n.rowIds[0]].cellIds);
            for(const cell of spacePolicy.cells)if(heading.has(cell.nodeId)){
                // A top rule drawn by the repeating band consumes no cell space.
                if(!separateTopPt)cell.paragraphBeforeTwips=Math.max(0,cell.paragraphBeforeTwips-toTwips(n.props.borders.top.width));
                if(!separateBottom)cell.paragraphAfterTwips=Math.max(0,cell.paragraphAfterTwips-toTwips(n.props.borders.headerBottom.width));
                // Compensate Word's line rounding once on inline-summary headings.
                if(separateTopPt&&(inlineTotalRow!==undefined||detachedTank))cell.paragraphAfterTwips+=5;
            }
            if(separateBottom&&n.rowGroups?.length){
                // One tenth of a point per prefix/detail join accumulates over
                // repeated items. Consume only available trailing whitespace.
                const joins=new Set<string>();
                for(const group of n.rowGroups){
                    if(group.empty||!group.prefixRowIds.length)continue;
                    const prefix=nodes[group.prefixRowIds.at(-1)];
                    for(const id of prefix.cellIds)joins.add(id);
                }
                for(const cell of spacePolicy.cells)if(joins.has(cell.nodeId))
                    cell.paragraphAfterTwips=Math.max(0,cell.paragraphAfterTwips-2);
            }
        }
        if(pageDividers&&n.props.headerRowCount===1){
            // Word adds the two horizontal strokes to the header height,
            // plus one structural paragraph in the empty spacer row.
            const first=nodes[n.rowIds[0]],spacer=nodes[n.rowIds[1]];
            const head=new Set(first.cellIds);
            const gap=new Set(spacer?.cellIds.every((id:string)=>!nodes[id].childIds.length)?spacer.cellIds:[]);
            for(const cell of spacePolicy.cells){
                if(head.has(cell.nodeId)&&separateTopPt){
                    // Keep the text baseline and restore the other half stroke
                    // after the heading. Four twips compensate for Word's
                    // paragraph rounding, once per repeated header, not per item.
                    const half=Math.round(separateTopPt*10);
                    cell.paragraphBeforeTwips=Math.max(0,cell.paragraphBeforeTwips-half);
                    cell.paragraphAfterTwips+=half+4;
                }else if(head.has(cell.nodeId)&&n.props.borders?.top?.width)
                    cell.paragraphBeforeTwips=Math.max(0,cell.paragraphBeforeTwips-toTwips(n.props.borders.top.width));
                if(gap.has(cell.nodeId)&&n.props.borders?.headerBottom?.width)
                    cell.paragraphAfterTwips=Math.max(0,cell.paragraphAfterTwips-toTwips(n.props.borders.headerBottom.width)-20);
            }
        }
        const plan=inBand?undefined:take(deriveReadingPlan(intent));
        const keptRowIds=[...new Set<string>(plan?.keptRows[nodeId]??[])];
        const suffix=intent.document.sections?.find(s=>s.endingArea?.rootIds.length&&
            s.rootIds[s.endingArea.rootStartIndex-1]===nodeId)?.endingArea;
        if(suffix?.minPreviousRows){
            const kept=new Set(keptRowIds);
            for(const id of n.rowIds.slice(Math.max(n.props.headerRowCount,n.rowIds.length-Math.min(suffix.minPreviousRows,measuredTailRows??Infinity))))
                if(!kept.has(id))keptRowIds.push(id);
        }
        if(keepLastWithClosing&&!keptRowIds.includes(n.rowIds.at(-1)))keptRowIds.push(n.rowIds.at(-1));
        if(inlineTotalRow!==undefined){
            // Keep the total and following notes with the final item and
            // the paragraph carrying the signed image.
            for(const rid of n.rowIds.slice(inlineTotalRow-1))if(!keptRowIds.includes(rid))keptRowIds.push(rid);
        }
        const hasVerticalMerge=mapped.cells.some(cell=>(nodes[cell.nodeId].props.rowSpan??1)>1);
        const isEndingArea=intent.document.sections?.some(s=>s.endingArea?.rootIds.includes(nodeId));
        for(const rid of n.rowIds){
            const ids:string[]=nodes[rid].cellIds;
            const independent=groupedInset&&ids.every(id=>(nodes[id].props.rowSpan??1)===1)&&
                ids.reduce((sum,id)=>sum+(nodes[id].props.colSpan??1),0)===n.columns.length;
            const eligible=!cellOffsets&&!inBand&&!isEndingArea&&(!hasVerticalMerge||independent)&&ids.every(id=>{
                const c=nodes[id];return (independent||(c.props.colSpan??1)===1)&&c.childIds.length>0&&c.childIds.every((id:string)=>nodes[id].type==='text-block'&&nodes[id].props.heightMode!=='fixed'&&!sourceGuide(intent,id));
            });
            if(distributeVerticalOffsets(ids.map(id=>required(spacePolicy.cells.find(c=>c.nodeId===id),'table.cell.space')),eligible))spacePolicy.verticalOffsetPolicy='row-minimum-margins-and-paragraph-offsets';
        }
        for(const group of n.rowGroups??[]){
            if(!plan)break;
            const label=group.groupLabel;if(!label)continue;
            const cell=nodes[label.cellId],space=spacePolicy.cells.find(v=>v.nodeId===label.cellId);
            if(!cell||!space)continue; // Genuine intent validation owns metadata integrity.
            const start=n.rowIds.indexOf(group.firstMemberRowId),span=cell.props.rowSpan??1;
            const rowIds:string[]=n.rowIds.slice(start,start+span),children:string[]=cell.childIds;
            const text=children.length===1?nodes[children[0]!]:undefined;
            const block=intent.textBlocks.find(v=>v.scope==='nodes'&&v.nodeId===text?.id);
            const fragments=plan.fragments.filter(v=>v.nodeId===text?.id);
            let reason:string|undefined;
            if(span<2)reason='not-a-merged-label';
            else if(isEndingArea||start<n.props.headerRowCount||!legacyTableStrokeGeometry(n)||(cell.props.colSpan??1)!==1)reason='protected-table-geometry';
            else if(text?.type!=='text-block'||text.props.heightMode==='fixed'||text.props.anchorId||text.props.toc||!block?.text.trim()||block.spans.some(v=>v.type!=='text')||sourceGuide(intent,text.id))reason='unsupported-label-content';
            else if(fragments.length!==1||fragments[0]!.start!==0||fragments[0]!.end!==block.text.length||fragments[0]!.keepNext||fragments[0]!.keepLines||plan.edges.some(v=>v.from===text.id||v.to===text.id||v.from===nodeId||v.to===nodeId))reason='protected-label-flow';
            else if(plan.keptRows[nodeId]?.includes(group.firstMemberRowId))reason='protected-label-flow';
            else if(space.paragraphBeforeTwips!==0)reason='existing-paragraph-offset';
            const peers=rowIds.map(rid=>{
                const ids:string[]=nodes[rid].cellIds.filter((id:string)=>id!==cell.id);
                if(ids.length!==n.columns.length-1||ids.some(id=>(nodes[id].props.rowSpan??1)!==1||(nodes[id].props.colSpan??1)!==1))return [];
                return ids.map(id=>spacePolicy.cells.find(v=>v.nodeId===id)?.nativeTopTwips??NaN);
            });
            const decision=deriveMergedCellTopInset({cellId:cell.id,rowIds,sourceTopTwips:space.sourceTopTwips,nativeTopTwips:space.nativeTopTwips,peerTopTwips:peers,...reason?{ineligibleReason:reason}:{}});
            spacePolicy.mergedCellTopInsets.push(decision);
            if(decision.policy==='peer-top-and-single-label-offset'){
                space.nativeTopTwips=decision.physicalTopTwips;
                space.paragraphBeforeTwips=decision.firstLabelBeforeTwips;
            }
        }
        const grid = mapped.columnTwips, rows: TableRow[] = [], logicalCellIds: string[] = [], occupancy = new Map<string, {
            id: string;
            row: number;
            col: number;
            span: number;
            rowSpan: number;
        }>();
        const compound=inBand?undefined:compoundTableRows(intent,n,mapped,spacePolicy,bodyHeightPt);
        let continuationCells = 0, structuralEmptyParagraphs = 0;
        n.rowIds.forEach((rid: string, row: number) => nodes[rid].cellIds.forEach((cid: string, index: number) => { const p = nodes[cid].props, col = p.columnIndex ?? index, span = p.colSpan ?? 1, rs = p.rowSpan ?? 1; logicalCellIds.push(cid); for (let y = row; y < row + rs; y++)
            for (let x = col; x < col + span; x++)
                occupancy.set(y + ':' + x, { id: cid, row, col, span, rowSpan: rs }); }));
        for (const [row, rid] of n.rowIds.entries()) {
            const cells: TableCell[] = [];
            for (let col = 0; col < grid.length;) {
                const pos = occupancy.get(row + ':' + col)!;
                if (!pos || pos.col !== col)
                    fail('DOCX_INPUT_INVALID', 'nodes.' + nodeId, 'Invalid verified cell placement');
                const c = nodes[pos.id], space=required(spacePolicy.cells.find(cell=>cell.nodeId===pos.id),'table.cell.space');
                const continuation = pos.row !== row, children: (Paragraph|Table)[] = [];
                let framed=false;
                if (!continuation)
                    for (const child of c.childIds) {
                        const offsets={before:child===c.childIds[0]?space.paragraphBeforeTwips:0,after:child===c.childIds.at(-1)?space.paragraphAfterTwips:0};
                        if(nodes[child].type==='text-block'&&inBand)
                            children.push(take(buildTextParagraph(intent,child,{scope,spaceBeforeTwips:offsets.before,spaceAfterTwips:offsets.after,...(navigation?{navigation}:{})})).paragraph);
                        else if (nodes[child].type === 'text-block'&&plan)
                            children.push(...textParts(intent, child, plan, keptRowIds.includes(rid), navigation, row < n.props.headerRowCount || !nodes[rid].props.allowBreak || (n.rowGroups ?? []).some((g: any) => g.keepStart && g.prefixRowIds.length > 0 && g.rowIds.includes(rid)) || (c.props.rowSpan ?? 1) > 1 || (c.props.colSpan ?? 1) > 1 || plan.edges.some(e => e.from === nodeId || e.to === nodeId),offsets,cellOffsets));
                        else if(nodes[child].type==='line'){
                            const width=(grid.slice(col,col+pos.span).reduce((sum,n)=>sum+n,0)-space.nativeLeftTwips-space.nativeRightTwips)/20;
                            children.push(nativeRule(nodes[child],width).paragraph);
                        }else if (nodes[child].type === 'image')
                            children.push(take(buildImageParagraph(intent,child,scope,inBand&&cellOffsets?offsets:undefined)).paragraph);
                        else if(nodes[child].type==='frame'&&inBand){
                            const width=(grid.slice(col,col+pos.span).reduce((sum,n)=>sum+n,0)-space.nativeLeftTwips-space.nativeRightTwips)/20;
                            children.push(nativeFrame(intent,nodes[child],width,scope,navigation),structuralParagraph());
                            framed=true;
                        }
                        else
                            fail('DOCX_CAPABILITY_UNSUPPORTED', 'nodes.' + child, 'Unsupported cell content');
                    }
                else
                    continuationCells++;
                if (!children.length) {
                    children.push(cellOffsets&&!continuation?structuralParagraph(space.paragraphAfterTwips,space.paragraphBeforeTwips):structuralParagraph());
                    structuralEmptyParagraphs++;
                }
                const fill = c.props.fillColor ?? (pos.row < n.props.headerRowCount ? n.props.headerFillColor : undefined);
                if(firstCellRun&&row===0&&col===0){
                    const first=children[0];
                    if(first instanceof Paragraph)first.addRunToFront(firstCellRun(space.nativeTopTwips));
                    else{const anchor=structuralParagraph();anchor.addRunToFront(firstCellRun(space.nativeTopTwips));children.unshift(anchor);}
                }
                if(compound&&col===0){const first=children[0];if(children.length!==1||!(first instanceof Paragraph))fail('DOCX_CAPABILITY_UNSUPPORTED','nodes.'+nodeId,'B DOCX rows require one native paragraph per cell');for(const run of compound.draw(row))first.addRunToFront(run);}
                // Make the perimeter explicit on each physical cell. A native
                // vertical merge has no horizontal edge between its members.
                const noBorder = { style: BorderStyle.NONE, size: 0, color: border.color };
                const topBorder=row===0?sides.top:row===n.props.headerRowCount?sides.headerBottom:sides.insideHorizontal;
                const bottomBorder=row===n.rowIds.length-1?sides.bottom:row===n.props.headerRowCount-1?sides.headerBottom:sides.insideHorizontal;
                const cellBorders = { ...(inheritOpenBodyEdges && row > n.props.headerRowCount ? {} : { top: continuation ? noBorder : topBorder }), ...(inheritOpenBodyEdges && row >= n.props.headerRowCount && row < n.rowIds.length - 1 ? {} : { bottom: row < pos.row + pos.rowSpan - 1 ? noBorder : bottomBorder }), left: col===0?sides.left:pageDividers?noBorder:sides.insideVertical, right: col+pos.span===grid.length?sides.right:pageDividers?noBorder:sides.insideVertical };
                cells.push(new TableCell({ children, borders: cellBorders, width: { type: WidthType.DXA, size: grid.slice(col, col + pos.span).reduce((a, b) => a + b, 0) }, ...(pos.span > 1 ? { columnSpan: pos.span } : {}), ...(pos.rowSpan > 1 ? { verticalMerge: continuation ? VerticalMergeType.CONTINUE : VerticalMergeType.RESTART } : {}), margins: { top: space.nativeTopTwips+(framed?space.paragraphBeforeTwips:0), right: space.nativeRightTwips, bottom: space.nativeBottomTwips+(framed?space.paragraphAfterTwips:0), left: space.nativeLeftTwips }, ...(fill ? { shading: { fill } } : {}) }));
                col += pos.span;
            }
            rows.push(new TableRow({ children: cells, tableHeader: n.props.repeatHeaderRows && row < n.props.headerRowCount, cantSplit: inBand||!nodes[rid].props.allowBreak, keepNext: keptRowIds.includes(rid) }));
        }
        const position=n.props.tableOffsetRatio;
        const table = new Table({ rows, columnWidths: [...grid], width: { type: WidthType.DXA, size: grid.reduce((a, b) => a + b, 0) },
            layout: TableLayoutType.FIXED,
            ...(position===.5?{alignment:'center' as const}:position===1?{alignment:'right' as const}:{}),
            indent: { type: WidthType.DXA, size: mapped.indentTwips??0 }, borders: { top: sides.top, right: sides.right, bottom: sides.bottom, left: sides.left, insideHorizontal: sides.insideHorizontal, insideVertical: sides.insideVertical } });
        return { table, receipt: { spacePolicy, nodeId, logicalCellIds, continuationCells, structuralEmptyParagraphs, keptRowIds, groupEdges: plan?.edges.length??0, wordLayoutVerified: false } };
    });
}
// OOXML newspaper columns flow from one side into the next. A splittable
// fixed grid preserves independent stacks in Word without changing the source.
function bodyColumns(intent:ExportIntent, block:ColumnsBlock, available:number, plan:ReadingPlan, spaces:TableSpaceReceipt[], navigation?:NavigationContext, bodyHeightPt?:number) {
    const geometry=columnGeometry(block,available);
    if(!geometry)fail('DOCX_GEOMETRY_UNREPRESENTABLE','nodes.'+block.id,'No usable body column width');
    const parts:{width:number;paragraphs:(Paragraph|Table)[]}[]=[];
    for(const [i,c] of block.columns.entries()){
        const width=geometry.widths[i]!,paragraphs:(Paragraph|Table)[]=[];
        if(i && geometry.gap>0)parts.push({width:geometry.gap,paragraphs:[]});
        for(const id of c.childIds){
            const child=intent.document.nodes[id]!;
            if(child.type==='text-block')paragraphs.push(...textParts(intent,id,plan,false,navigation));
            else if(child.type==='image')paragraphs.push(take(buildImageParagraph(intent,id)).paragraph);
            else if(child.type==='line')paragraphs.push(nativeRule(child,width).paragraph);
            else if(child.type==='table'){
                const built=take(buildTable(intent,id,navigation,bodyHeightPt));
                paragraphs.push(built.table,structuralParagraph(0,0,1));
                spaces.push(built.receipt.spacePolicy);
            }
            else fail('DOCX_CAPABILITY_UNSUPPORTED','nodes.'+id,'Invalid body column child');
        }
        parts.push({width,paragraphs});
    }
    const grid=columnGrid(parts.map(p=>({unit:'pt',value:p.width})));
    const cells=parts.map(({paragraphs},i)=>new TableCell({
        children:paragraphs.length?paragraphs:[structuralParagraph()],
        margins:{left:0,right:0,top:0,bottom:0},width:{type:WidthType.DXA,size:grid[i]!},
    }));
    const edge={style:BorderStyle.NONE,size:0,color:'auto'};
    return new Table({
        rows:[new TableRow({children:cells})],columnWidths:grid,layout:TableLayoutType.FIXED,
        width:{type:WidthType.DXA,size:grid.reduce((a,b)=>a+b,0)},
        borders:{left:edge,right:edge,top:edge,bottom:edge,insideHorizontal:edge,insideVertical:edge},
    });
}

export function buildBodyFlow(intent: ExportIntent, options: {
    bodyHeightPt?:number;
    sectionId?: string;
    rootIds?: readonly string[];
    navigation?: NavigationContext;
    omittedRootIds?: ReadonlySet<string>;
    special?: (id: string) => FileChild[];
} = {}): Result<{
    children: FileChild[];
    receipt: {
        tableSpaces: TableSpaceReceipt[];
        tableSeparators: number;
        wordLayoutVerified: false;
        readingPlan: ReadingPlan;
    };
}> {
    return capture(() => {
        requireGenuineIntent(intent);
        if (intent.document.sections!.length !== 1 && !options.sectionId)
            fail('DOCX_CAPABILITY_UNSUPPORTED', 'sections', 'Multiple section serialization requires U4');
        const plan = take(deriveReadingPlan(intent)), nodes: any = intent.document.nodes, children: FileChild[] = [], tableSpaces: TableSpaceReceipt[] = [];
        let previous = '', tableSeparators = 0;
        for (const section of (intent.document.sections as any[]).filter(s => !options.sectionId || s.sectionId === options.sectionId)) {
            previous = '';
            let hasRoot = false, pendingBreak: string | undefined;
            for (const id of options.rootIds??section.rootIds) {
                if (options.omittedRootIds?.has(id)) continue;
                const n = nodes[id];
                if (n.type === 'page-break') {
                    if (!options.special)
                        fail('DOCX_CAPABILITY_UNSUPPORTED', 'nodes.' + id, 'Body-flow harness supports U2/U3 nodes only; U4 pending');
                    if (hasRoot)
                        pendingBreak ??= id;
                    continue;
                }
                // Coalesce source requests only: all non-break roots retain their
                // footprint, including empty text, fixed spacers and native TOC.
                // A pending request at the Section end has no following root.
                if (pendingBreak !== undefined) {
                    children.push(...options.special!(pendingBreak));
                    previous = 'page-break';
                    pendingBreak = undefined;
                }
                if ((n.type === 'table' || n.type === 'columns') && (previous === 'table' || previous === 'columns')) {
                    // Word merges adjacent grids without a paragraph. Column layouts have
                    // no authored gap here, so use the smallest positive exact line.
                    const touchesColumns = previous === 'columns' || n.type === 'columns';
                    children.push(touchesColumns ? structuralParagraph(0, 0, 1) : structuralParagraph());
                    tableSeparators++;
                }
                if (n.type === 'columns') {
                    const page=section.page;
                    const available=paperSizePt(page)[0]-toPoints(page.margin.left)-toPoints(page.margin.right);
                    children.push(bodyColumns(intent,n,available,plan,tableSpaces,options.navigation,options.bodyHeightPt));
                }
                else if (n.type === 'table') {
                    const built = take(buildTable(intent, id, options.navigation,options.bodyHeightPt));
                    children.push(built.table);
                    tableSpaces.push(built.receipt.spacePolicy);
                }
                else if (n.type === 'text-block')
                    children.push(...textParts(intent, id, plan, false, options.navigation));
                else if (n.type === 'image')
                    children.push(take(buildImageParagraph(intent, id)).paragraph);
                else if (options.special)
                    children.push(...options.special(id));
                else
                    fail('DOCX_CAPABILITY_UNSUPPORTED', 'nodes.' + id, 'Body-flow harness supports U2/U3 nodes only; U4 pending');
                previous = n.type;
                hasRoot = true;
            }
        }
        return { children, receipt: { tableSpaces, tableSeparators, wordLayoutVerified: false, readingPlan: plan } };
    });
}
