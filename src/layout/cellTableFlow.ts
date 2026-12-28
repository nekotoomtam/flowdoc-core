import {rowsForItems} from '../composition/tableSuffix.js';
import type {TableCut,RowShift} from './browserLayoutCache.js';
import {resolveTableGrid} from '../composition/tableGrid.js';
import type {GridCell} from '../composition/tableGrid.js';
import {toPt} from '../composition/resolvedDocument.js';
import type {ResolvedDocument,Table,TableRow} from '../composition/resolvedDocument.js';
import {measureCellContent} from './measureCellContent.js';
import {nativeTableProbe} from './nativeTableProbe.js';
import {resolveTableStroke,type ResolvedStroke,type TableBorderSide} from '../composition/strokeStyle.js';
import type {MeasuredCellItem,PaddingPt} from './measureCellContent.js';

import type {Issue} from '../result.js';
import {LayoutError} from './textFlow.js';
import {FormatStop,formatCursor} from './formatLayout.js';
import type {TextRuntime} from './textFlow.js';
// A private Browser Worker may share unpositioned cell measurements.
// The solver always clones mutable offsets and drawn flags before painting.
export interface TablePass {
 table:Table;reused:number;cells?:Cell[];recorded?:boolean;
 capture?:(cells:Cell[],xs:number[],left:number)=>void;
 previous?:{draw:import('../pdf/drawContract.js').DrawDocument;row:number};
 done?:boolean;
}
// An internal source cursor carries numeric line state, never glyphs or text.
export type TableCursor={row:number;rowY:number;from:number;lines:[number,boolean][][]};
export interface RowSource {
 start?:TableCursor;
 hasMore:boolean;
 save:(cursor:TableCursor)=>void;
 exhausted:()=>never;
}
export interface CellTablePageSink {
 minPreviousRows?:number;
 endingHeight?():Promise<number>;
 source?:RowSource;
 pauseAfterPage?:(measuredRows:number,retainedRows:number)=>Promise<void>;
 pass?:TablePass;reusePage?(page:number,tail:boolean):boolean;
 bounded?:boolean;omitImage?(nodeId:string):boolean;warn?(issue:Issue):void;top:number;bottom:number;nextCapacity?:number;left:number;availableWidth:number;y:number;fill?(x:number,y:number,width:number,height:number,color:string,nodeId:string):void;nextPage():void;emitItem(item:MeasuredCellItem,x:number,y:number,width:number):void;border(x1:number,y1:number,x2:number,y2:number,nodeId:string,stroke?:ResolvedStroke):void}
export interface Cell extends GridCell {fillColor?:string|undefined;padding:PaddingPt;contentWidth:number;lines:{line:MeasuredCellItem;offset:number;drawn:boolean}[];label?:{first:MeasuredCellItem[];continuation:()=>Promise<MeasuredCellItem[]>;active:MeasuredCellItem[];shown:boolean;windowFrom:number}}
const eps=1e-6;
export async function cellTableFlow(d:ResolvedDocument,t:Table,runtime:TextRuntime,s:CellTablePageSink):Promise<void>{
 for await(const _ of tablePages(d,t,runtime,s))s.nextPage();
}

// Suspend at a page boundary before painting the next row. A column stack
// resumes only after its siblings finish painting the same page.
export async function* tablePages(d:ResolvedDocument,t:Table,runtime:TextRuntime,s:Omit<CellTablePageSink,'nextPage'>):AsyncGenerator<void>{
 const pass=s.pass?.table===t?s.pass:undefined;
 const grid=pass?.cells?undefined:resolveTableGrid(t,d.nodes);
 const widths=t.columns.map(c=>toPt(c.width));
 if(widths.some(w=>w<=0)||widths.reduce((a,b)=>a+b,0)>s.availableWidth+eps)throw new LayoutError(t.id,'Table columns exceed available content width');
 const xs=[0];for(const w of widths)xs.push(xs.at(-1)!+w);
 const labelIds=new Set((t.rowGroups??[]).flatMap(g=>g.groupLabel?[g.groupLabel.cellId]:[]));
 const cells:Cell[]=pass?.cells??[];
 const measure=async(c:GridCell):Promise<Cell>=>{
  if(runtime.checkpoint)await runtime.checkpoint();
  const n=d.nodes[c.id];if(n?.type!=='table-cell')throw new LayoutError(c.id,'Expected cell');
  const probe=nativeTableProbe(t.id,n,runtime),padding=probe.padding,contentWidth=xs[c.column+c.colSpan]!-xs[c.column]!-padding.left-padding.right;
  if(Object.values(padding).some(v=>!Number.isFinite(v)||v<0))throw new LayoutError(c.id,'Invalid converted cell padding');
  if(!Number.isFinite(contentWidth)||contentWidth<=0)throw new LayoutError(c.id,'Cell padding leaves no content width');
  let offset=padding.top;const lines:Cell['lines']=[];
  for(const measured of await measureCellContent(d,n.childIds,contentWidth,runtime,t.rowIds[c.row])){const line=probe.item(measured);lines.push({line,offset,drawn:false});offset+=line.heightPt;}
  const cell:Cell={...c,padding,contentWidth,lines,fillColor:n.props.fillColor??(c.row<t.props.headerRowCount?t.props.headerFillColor:undefined)};
  if(labelIds.has(c.id)){
   const text=d.nodes[n.childIds[0]!];if(text?.type!=='text-block')throw new LayoutError(c.id,'Expected group label text');
   const continued={...text,children:[...text.children,{id:text.id+'~group-label-continuation',type:'text' as const,text:' (ต่อ)'}]};
   let measured:MeasuredCellItem[]|undefined;
   const continuation=async()=>measured??(measured=await measureCellContent({...d,nodes:{...d.nodes,[text.id]:continued}},n.childIds,contentWidth,runtime)),first=lines.map(l=>l.line);
   cell.label={first,continuation,active:first,shown:false,windowFrom:0};cell.lines=[];
  }
  return cell;
 };
 const canBatch=runtime.nativeCellBatch&&!s.bounded&&!runtime.checkpoint&&!runtime.browserCache&&!runtime.spacingProbe&&!t.rowGroups?.length;
 const shortText=(c:GridCell)=>{
  if(c.rowSpan!==1||c.colSpan!==1)return false;
  const n=d.nodes[c.id];
  if(n?.type!=='table-cell'||n.childIds.length!==1)return false;
  const block=d.nodes[n.childIds[0]!];
  if(block?.type!=='text-block'||block.props.pageFieldLayout||block.children.length!==1)return false;
  const leaf=block.children[0]!;
  return leaf.type==='text'&&!leaf.styleOverride&&!leaf.textStyleId&&leaf.text.length<=256;
 };
 // A suspended pass owns this solver, including line carries and drawing
 // order. Only independent text rows can discard finished measurements.
 const pause=!s.minPreviousRows&&grid&&s.pauseAfterPage&&!pass&&!s.bounded&&!runtime.browserCache&&!runtime.spacingProbe&&
  !t.props.headerRowCount&&!t.rowGroups?.length&&(s.source||t.rowIds.length>=100)&&grid.cells.every(c=>{
   const cell=d.nodes[c.id];
   if(c.rowSpan!==1||c.colSpan!==1||cell?.type!=='table-cell'||cell.childIds.length!==1)return false;
   const block=d.nodes[cell.childIds[0]!];
   return block?.type==='text-block'&&!block.props.keepTogether&&!block.props.pageFieldLayout;
  })?s.pauseAfterPage:undefined;
 if(s.source&&!pause)throw new LayoutError(t.id,'Unsupported partial table');
 const measureRange=async(start:number,until:number,out:Cell[])=>{
 if(grid)for(let i=start;i<until;){
  let end=i;
  // The native segmenter accepts eight outstanding requests, including the active one.
  if(canBatch)while(end<until&&end-i<8&&shortText(grid.cells[end]!))end++;
  if(end-i<2){out.push(await measure(grid.cells[i++]!));continue;}
  // Drain all in-flight work, then surface errors and commit cells in authored order.
  for(const item of await Promise.allSettled(grid.cells.slice(i,end).map(measure))){
   if(item.status==='rejected')throw item.reason;
   out.push(item.value);
  }
  i=end;
 }
 };
 if(grid&&!pause)await measureRange(0,grid.cells.length,cells);
 const headerCount=t.props.headerRowCount,headerCells=cells.filter(c=>c.row<headerCount);
 const body=cells.filter(c=>c.row>=headerCount).map(c=>({...c,row:c.row-headerCount}));
 // Index only opted-in paragraphs. Offsets remain live as lines flow between pages.
 const keptParagraphs: {cell:Cell; first:Cell['lines'][number]; last:Cell['lines'][number]}[] = [];
 for (const cell of body) {
  for (let i = 0; i < cell.lines.length;) {
   const first = cell.lines[i++]!;
   const block = d.nodes[first.line.nodeId];
   if (block?.type !== 'text-block' || !block.props.keepTogether) continue;
   let last = first;
   while (i < cell.lines.length && cell.lines[i]!.line.nodeId === block.id) last = cell.lines[i++]!;
   if (last !== first) keptParagraphs.push({cell, first, last});
  }
 }
 const labelsById=new Map(body.filter(c=>c.label).map(c=>[c.id,c]));
 const rowIds:string[]=pause?[]:t.rowIds.slice(headerCount);
 const rowPositions=new Map(rowIds.map((id,i)=>[id,i]));
 const starts=(t.rowGroups??[]).flatMap((group,index)=>group.keepStart?[{group,index,start:rowPositions.get(group.prefixRowIds[0]??group.firstMemberRowId)!,member:rowPositions.get(group.firstMemberRowId)!,relaxed:false}]:[]);
 const labelHeight=(c:Cell)=>c.padding.top+c.label!.active.reduce((sum,line)=>sum+line.heightPt,0)+c.padding.bottom;
 const cellsByRow=new Map<number,Cell[]>();for(const c of body){const list=cellsByRow.get(c.row)??[];list.push(c);cellsByRow.set(c.row,list);}
 const omitOversizedImages=(list:Cell[],capacity:number)=>{for(const c of list){let offset=c.padding.top;const retained:Cell['lines']=[];
  for(const item of c.lines){if(item.line.kind==='image-frame'&&item.line.heightPt+c.padding.top+c.padding.bottom>capacity+eps&&s.omitImage?.(item.line.nodeId))continue;retained.push({...item,offset});offset+=item.line.heightPt;}c.lines=retained;
 }};
 omitOversizedImages(headerCells,Math.max(s.bottom-s.top,s.nextCapacity??0));
 const headerHeight=headerCount?Math.max(0,...headerCells.map(c=>(c.lines.at(-1)?.offset??c.padding.top)+(c.lines.at(-1)?.line.heightPt??0)+c.padding.bottom)):0;
 if(headerHeight>Math.max(s.bottom-s.top,s.nextCapacity??0)+eps){if(s.bounded)throw new FormatStop('height-limit',[formatCursor(d,t.id,'node',{nodeType:'table'})]);throw new LayoutError(t.id,'Header exceeds page content height');}
 const stroke=runtime.spacingProbe?.rowStrokePt?.(t.id)??0;
 if(!Number.isFinite(stroke)||stroke<0||stroke>1)throw new LayoutError(t.id,'Invalid spacing probe row stroke');
 if(stroke&&(headerCount||body.some(c=>c.rowSpan!==1||c.label)))throw new LayoutError(t.id,'Spacing probe requires ordinary unmerged rows without headers');
 const rowSpace=rowIds.map(()=>stroke);
 // Within a pass, geometry is reusable even when no browser plan survives it.
 const simpleRows=!s.bounded&&!t.rowGroups?.length&&!runtime.spacingProbe&&!keptParagraphs.length&&
  body.every(c=>c.rowSpan===1);
 const planCache=simpleRows&&!s.minPreviousRows?runtime.browserCache:undefined;
 // The grid already visits rows in order. Within an unmerged row only
 // the maximum matters. Retain the full solver for non-independent rows.
 const independent=simpleRows&&body.every(c=>c.colSpan===1);
 if(independent&&planCache)pass?.capture?.(cells,xs,s.left);
 const cellHeight=(c:Cell)=>(c.lines.at(-1)?.offset??c.padding.top)+(c.lines.at(-1)?.line.heightPt??0)+c.padding.bottom;
 const fullGeometry=()=>{const heights=rowIds.map(()=>0),ordered=independent?body:[...body].sort((a,b)=>a.row+a.rowSpan-b.row-b.rowSpan||a.row-b.row||a.column-b.column);
  for(const c of ordered.filter(c=>!c.label&&c.rowSpan===1))heights[c.row]=Math.max(heights[c.row]!,cellHeight(c));
  for(const c of ordered.filter(c=>!c.label&&c.rowSpan>1)){const need=(c.lines.at(-1)?.offset??c.padding.top)+(c.lines.at(-1)?.line.heightPt??0)+c.padding.bottom,have=heights.slice(c.row,c.row+c.rowSpan).reduce((a,b)=>a+b,0);if(need>have)heights[c.row+c.rowSpan-1]!+=need-have;}
  for(let i=0;i<heights.length;i++)heights[i]!+=rowSpace[i]!;
  for(const c of ordered.filter(c=>c.label)){const start=heights.slice(0,c.row).reduce((a,b)=>a+b,0),need=Math.max(0,c.label!.windowFrom-start)+labelHeight(c),have=heights.slice(c.row,c.row+c.rowSpan).reduce((a,b)=>a+b,0);if(need>have)heights[c.row+c.rowSpan-1]!+=need-have;}
  const ys=[s.source?.start?.rowY??0];for(const h of heights)ys.push(ys.at(-1)!+h);return {heights,ys};
 };
 // This state lives for one pagination pass, after image omission. Only
 // line carries (including replayed ones) can change an independent row.
 let current:ReturnType<typeof fullGeometry>|undefined;
 const shiftedRows=new Set<number>();
 const geometry=()=>{
  if(!independent)return fullGeometry();
  if(!current)return current=fullGeometry();
  if(!shiftedRows.size)return current;
  const {heights,ys}=current;
  let start=heights.length;
  for(const row of shiftedRows){
   let height=0;
   for(const c of cellsByRow.get(row)!)height=Math.max(height,cellHeight(c));
   if(height!==heights[row]){heights[row]=height;start=Math.min(start,row);}
  }
  shiftedRows.clear();
  // Preserve the exact addition order, including at fractional page cuts.
  for(let row=start;row<heights.length;row++)ys[row+1]=ys[row]!+heights[row]!;
  return current;
 };
 // Search only the ordered body. Keep the original epsilon and clipping
 // tests in paint, which also handles partially visible and empty rows.
 const bodyBound=(ys:number[],y:number,end:boolean)=>{
  let lo=0,hi=body.length;
  while(lo<hi){
   const mid=Math.floor((lo+hi)/2),row=body[mid]!.row;
   if(end?ys[row]!<y:ys[row+1]!<=y)lo=mid+1;
   else hi=mid;
  }
  return lo;
 };
 const paintedCells=new Set<string>();
 // Advance the carried line state without emitting any paint on an
 // unchanged page. Keep the same clipping tests as the painter.
 const consume=(ys:number[],from:number,to:number)=>{
  const end=bodyBound(ys,to,true);
  for(let i=bodyBound(ys,from,false);i<end;i++){
   const c=body[i]!,start=ys[c.row]!;
   if(Math.min(ys[c.row+1]!,to)-Math.max(start,from)<=eps)continue;
   for(const l of c.lines){
    const y=start+l.offset;
    if(y>=from-eps&&y+l.line.heightPt<=to+eps)l.drawn=true;
   }
  }
 };
 const paint=(list:Cell[],ys:number[],from:number,to:number,at:number,sharedTop=false,header=false)=>{
  // Union collinear edges: shared or partially shared cell edges are stroked once.
  const edges=new Map<string,{axis:'h'|'v';fixed:number;segments:[number,number][];stroke:ResolvedStroke}>();
  const edge=(axis:'h'|'v',fixed:number,a:number,b:number)=>{if(b-a<eps)return;
   const side:TableBorderSide=axis==='v'?Math.abs(fixed-s.left)<eps?'left':Math.abs(fixed-s.left-xs.at(-1)!)<eps?'right':'insideVertical':Math.abs(fixed-at)<eps?(sharedTop?'headerBottom':'top'):Math.abs(fixed-(at+to-from))<eps?(header&&body.length?'headerBottom':'bottom'):'insideHorizontal';
   const stroke=resolveTableStroke(t,side);if(stroke.style==='none')return;
   const key=axis+':'+fixed.toFixed(6),e=edges.get(key)??{axis,fixed,segments:[],stroke};e.segments.push([a,b]);edges.set(key,e);};
  const windowed=independent&&list===body;
  const begin=windowed?bodyBound(ys,from,false):0,limit=windowed?bodyBound(ys,to,true):list.length;
  for(let i=begin;i<limit;i++){const c=list[i]!,start=ys[c.row]!,end=ys[c.row+c.rowSpan]!,lo=Math.max(start,from),hi=Math.min(end,to);if(hi-lo<=eps)continue;
   if(s.bounded)paintedCells.add(c.id);
   const x=s.left+xs[c.column]!,right=s.left+xs[c.column+c.colSpan]!,top=at+lo-from,bottom=at+hi-from;
   if(c.fillColor)s.fill?.(x,top,right-x,bottom-top,c.fillColor,c.id);
   if(!sharedTop||lo>from+eps)edge('h',top,x,right);edge('h',bottom,x,right);edge('v',x,top,bottom);edge('v',right,top,bottom);
   if(c.label){let y=top+c.padding.top;for(const line of c.label.active){s.emitItem(line,x+c.padding.left,y,c.contentWidth);y+=line.heightPt;}c.label.shown=true;}
   for(const l of c.lines){const y=start+l.offset;if(!l.drawn&&y>=from-eps&&y+l.line.heightPt<=to+eps){s.emitItem(l.line,x+c.padding.left,at+y-from,c.contentWidth);l.drawn=true;}}
  }
  // Hiding strokes does not change the existing cell measurement or page cuts.
  for(const e of edges.values()){e.segments.sort((a,b)=>a[0]-b[0]);let [a,b]=e.segments[0]!;const emit=()=>e.axis==='h'?s.border(a,e.fixed,b,e.fixed,t.id,e.stroke):s.border(e.fixed,a,e.fixed,b,t.id,e.stroke);
   for(const [lo,hi] of e.segments.slice(1)){if(lo<=b+eps)b=Math.max(b,hi);else{emit();a=lo;b=hi;}}emit();}
 };
 const drawHeader=()=>{for(const c of headerCells)for(const l of c.lines)l.drawn=false;paint(headerCells,[0,headerHeight],0,headerHeight,s.y,false,true);s.y+=headerHeight;};
 const fullBodyHeight=Math.max(s.bottom-s.top,s.nextCapacity??0)-(t.props.repeatHeaderRows?headerHeight:0);
 omitOversizedImages(body,fullBodyHeight);
 let from=s.source?.start?.from??0,first=!s.source?.start,pendingLabel:Cell|undefined;
 const stop=(reason:'height-limit'|'unbreakable-item-does-not-fit'='height-limit'):never=>{
  const unfinished=body.filter(c=>c.lines.some(l=>!l.drawn)),ys=geometry().ys;
  const row=Math.min(rowIds.length-1,Math.max(0,ys.findLastIndex(y=>y<=from+eps)));
  const cursors=unfinished.filter(c=>c.row<=row&&c.row+c.rowSpan>row).map(c=>{
   const item=c.lines.find(l=>!l.drawn)!.line,extra={tableId:t.id,rowId:rowIds[c.row]!,cellId:c.id};
   return formatCursor(d,item.nodeId,item.kind==='image-frame'?'image':item.kind==='rule'?'node':'text',{...extra,...(item.kind==='text-line'?{lineIndex:c.lines.filter(l=>l.line.nodeId===item.nodeId&&l.drawn).length,...(item.line.run?.sourceStart===undefined?{}:{sourceOffset:item.line.run.sourceStart})}:{})});
  });
  if(pendingLabel){const c=pendingLabel;const n=d.nodes[c.id];if(n?.type==='table-cell')cursors.unshift(formatCursor(d,n.childIds[0]!,'text',{tableId:t.id,rowId:rowIds[c.row]!,cellId:c.id}));}
  const actual=cursors.some(c=>c.kind==='image')?'image-does-not-fit':reason;
  const completedNodeIds=[...headerCells,...body].flatMap(c=>{const cell=d.nodes[c.id];return cell?.type==='table-cell'&&paintedCells.has(c.id)?cell.childIds.filter(id=>c.lines.filter(l=>l.line.nodeId===id).every(l=>l.drawn)):[];});
  throw new FormatStop(actual,cursors.length?cursors:[formatCursor(d,t.id,'node',{nodeType:'table'})],completedNodeIds);
 };
 for(const c of body)if(!s.bounded&&c.padding.top+c.padding.bottom>fullBodyHeight+eps)throw new LayoutError(c.id,'Cell padding exceeds printable page');
 if(!pause&&(!rowIds.length||geometry().ys.at(-1)!<=eps)){if(s.y+headerHeight>s.bottom+eps)yield;if(headerCount)drawHeader();return;}
 // The cut planner may inspect the row just beyond the available height. A
 // proof row containing later ink also guards the trailing-padding decision.
 // Regular cut replay always paints current ink. A certified Worker
 // edit can also reuse drawing output outside its dependency interval.
 const metric=(id:string,row:number)=>JSON.stringify([
  (d.nodes[id] as TableRow).props.allowBreak,
  cellsByRow.get(row)?.map(c=>[c.column,c.colSpan,c.padding.top,c.padding.bottom,c.lines.map(l=>l.line.heightPt)])
 ]);
 const prior=planCache?.previous(t.id);
 const changed=pass?.previous?.row;
 const rowMetrics=prior&&changed!==undefined?prior.rows.slice():planCache?rowIds.map(metric):undefined;
 if(rowMetrics&&changed!==undefined)rowMetrics[changed]=metric(rowIds[changed]!,changed);
 let equalRows=0;
 if(prior&&rowMetrics)while(equalRows<rowMetrics.length&&equalRows<prior.rows.length&&prior.rows[equalRows]===rowMetrics[equalRows])equalRows++;
 // A page needs only rows through its capacity and proof that later
 // ink exists. Empty rows still consume height. Grid coverage guarantees
 // exactly widths.length cells per independent row, in row order.
 const nextInk=independent&&!pause?new Int32Array(rowIds.length+1):undefined;
 if(nextInk){
  nextInk[rowIds.length]=-1;
  for(let row=rowIds.length-1;row>=0;row--)
   nextInk[row]=cellsByRow.get(row)!.some(c=>c.lines.length)?row:nextInk[row+1]!;
 }
 const pastRow=(ys:number[],y:number)=>{
  let lo=0,hi=rowIds.length;
  while(lo<hi){
   const mid=Math.floor((lo+hi)/2);
   if(ys[mid]!<=y)lo=mid+1;else hi=mid;
  }
  return lo;
 };
 let firstPending=0,checkedCapacity=Infinity,lastShift=-1;
 // Resume only the cut arithmetic, never the drawing or page state. A
 // certified start has no unfinished row above it or carried offset below.
 let suffix=rowIds.length;
 if(independent&&prior&&rowMetrics&&prior.rows.length===rowMetrics.length){
  while(suffix>equalRows&&prior.rows[suffix-1]===rowMetrics[suffix-1])suffix--;
 }
 const cuts:TableCut[]=[];
 let canReplay=!!prior;

 let lastInk=-1,released=0;
 const extend=async(g:ReturnType<typeof geometry>,edge:number)=>{
  // A measured prefix must never masquerade as EOF. Require a row
  // containing later ink beyond the cut, even after blank rows.
  while(rowIds.length<t.rowIds.length&&(lastInk<0||g.ys[lastInk]!<=edge+eps)){
   const first=rowIds.length,until=Math.min(first+8,t.rowIds.length);
   const batch:Cell[]=[];
   await measureRange(first*widths.length,until*widths.length,batch);
   for(let row=first;row<until;row++){
    const offset=(row-first)*widths.length;
    const list=batch.slice(offset,offset+widths.length);
    if(row===0&&s.source?.start){
     const {lines}=s.source.start;
     if(lines.length!==list.length)throw new LayoutError(t.id,'Changed cursor columns');
     for(const [col,cell] of list.entries()){
      const saved=lines[col]!;
      if(saved.length!==cell.lines.length)throw new LayoutError(t.id,'Changed cursor lines');
      for(const [i,line] of cell.lines.entries())[line.offset,line.drawn]=saved[i]!;
     }
    }
    let height=0;
    for(const cell of list){
     if(cell.padding.top+cell.padding.bottom>fullBodyHeight+eps)throw new LayoutError(cell.id,'Cell padding exceeds printable page');
     if(cell.lines.length)lastInk=row;
     height=Math.max(height,cellHeight(cell));
     body.push(cell);
    }
    cellsByRow.set(row,list);
    rowIds.push(t.rowIds[row]!);
    g.heights.push(height);
    g.ys.push(g.ys.at(-1)!+height);
   }
  }
  if(s.source?.hasMore&&(lastInk<0||g.ys[lastInk]!<=edge+eps))s.source.exhausted();
 };
 pages: while(true){if(runtime.checkpoint)await runtime.checkpoint();let g=geometry();
  if(pause)await extend(g,from+s.bottom-s.y);
  if(from>=g.ys.at(-1)!-eps)break;
  if(!independent)for(const c of body)if(c.label&&g.ys[c.row+c.rowSpan]!>from+eps){c.label.active=c.label.shown?await c.label.continuation():c.label.first;c.label.windowFrom=from;}
  g=geometry();pendingLabel=undefined;
  const hh=first||t.props.repeatHeaderRows?headerHeight:0,capacity=s.bottom-s.y-hh;
  const full=Math.max(s.bottom-s.top,s.nextCapacity??0)-(t.props.repeatHeaderRows?headerHeight:0);
  // In independent rows, remaining lines only disappear and protected
  // rows cannot grow. Recheck if a later page has less usable space.
  if(pause||!independent||full<checkedCapacity){
   for(const c of body)if(!s.bounded&&c.label&&g.ys[c.row+c.rowSpan]!>from+eps&&labelHeight(c)>full+eps){const error=new LayoutError(c.id,'Group label cannot fit a usable page');error.reason='group-label-does-not-fit';throw error;}
   for(let i=released;i<rowIds.length;i++){const id=rowIds[i]!,r=d.nodes[id];if(!s.bounded&&r?.type==='table-row'&&!r.props.allowBreak&&g.ys[i+1]!>from+eps&&g.heights[i]!>full+eps)throw new LayoutError(id,'Protected row exceeds page');}
   for(const c of body)for(const l of c.lines)if(!s.bounded&&!l.drawn&&l.line.heightPt+c.padding.top+c.padding.bottom>full+eps)throw new LayoutError(l.line.nodeId,l.line.kind==='image-frame'?'Image frame cannot fit with table header and padding':'Next whole line cannot fit with header');
   checkedCapacity=full;
  }
  let restartRow:number|undefined;
  if(independent){
   while(firstPending<body.length&&body[firstPending]!.lines.every(l=>l.drawn))firstPending++;
   const row=pastRow(g.ys,from)-1;
   if(row>=0&&g.ys[row]===from&&lastShift<row&&firstPending>=(row-released)*widths.length)
    restartRow=row;
  }
  const saved=prior?.cuts[cuts.length];
  const resume=restartRow!==undefined&&restartRow>=suffix&&restartRow===saved?.restartRow;
  if(saved&&((canReplay&&saved.requiredRows<=equalRows)||resume)&&
     saved.from===from&&saved.capacity===capacity&&saved.header===hh){
   // The previous plan belongs to the exact prior draw. At a clean
   // boundary past the edit the remainder is identical, including the
   // trailing roots, provided the next global command id also matches.
   if(resume&&pass?.previous&&restartRow!>pass.previous.row&&s.reusePage?.(cuts.length,true)){
    pass.recorded=planCache!.save(t.id,rowMetrics!,cuts.concat(prior!.cuts.slice(cuts.length)));
    pass.done=true;
    return;
   }
   if(resume){canReplay=true;equalRows=rowIds.length;}
   for(const shift of saved.shifts){
    const cell=body[shift.cell]!;
    for(const line of cell.lines.slice(shift.line))line.offset+=shift.delta;
    if(independent){shiftedRows.add(cell.row);lastShift=Math.max(lastShift,cell.row);}
   }
   if(saved.shifts.length)g=geometry();
   if(hh)drawHeader();
   if(pass?.previous&&saved.requiredRows<=pass.previous.row&&s.reusePage?.(cuts.length,false)){
    consume(g.ys,from,saved.paintTo);
   }else paint(body,g.ys,from,saved.paintTo,s.y,hh>0);
   s.y+=saved.cut-from;from=saved.cut;first=false;
   cuts.push(saved);planCache!.stats.replayedCuts++;yield;continue;
  }
  canReplay=false;
  const shifts:RowShift[]=[];
  const through=independent?pastRow(g.ys,from+capacity+eps):rowIds.length;
  const guard=pause?(lastInk>=through?lastInk:-1):nextInk?nextInk[through]!:planCache?rowIds.findIndex((_,row)=>g.ys[row]!>from+capacity+eps&&cellsByRow.get(row)?.some(c=>c.lines.length>0)):-1;
  let cut=Math.min(g.ys.at(-1)!,from+capacity);
  const limit=independent?(through-released)*widths.length:body.length;
  const candidates=independent?body.slice(firstPending,limit):body;
  const later=independent&&guard>=0;
  const pending=candidates.flatMap(c=>c.lines.filter(l=>!l.drawn).map(l=>({start:g.ys[c.row]!+l.offset,end:g.ys[c.row]!+l.offset+l.line.heightPt+c.padding.bottom})));
  // Carry the final line with trailing padding rather than create an empty
  // continuation page. Preserve padding instead of clipping the cell rectangle.
  if(!later&&cut<g.ys.at(-1)!-eps&&pending.length&&pending.every(l=>l.end<=cut+eps))cut=Math.min(cut,Math.max(...pending.map(l=>l.start)));

  // A tall label may need blank space below complete protected members. Extend the
  // last legal row, rather than cutting another protected row or dropping the group.
  for(const c of labelsById.values()){
   const lo=Math.max(from,g.ys[c.row]!),target=lo+labelHeight(c);
   if(g.ys[c.row+c.rowSpan]!<=from+eps||target>cut+eps)continue;
   let row=-1;
   for(let i=c.row;i<c.row+c.rowSpan;i++)if(g.ys[i+1]!>lo+eps&&g.ys[i+1]!<=cut+eps)row=i;
   if(row>=0&&g.ys[row+1]!<target-eps){rowSpace[row]!+=target-g.ys[row+1]!;continue pages;}
  }

  // A protected logical row may move, but a spanning cell is not an indivisible group.
  for(let i=independent?Math.max(0,pastRow(g.ys,cut)-1):0;i<through;i++){const r=d.nodes[rowIds[i]!];if(r?.type==='table-row'&&!r.props.allowBreak&&cut>g.ys[i]!+eps&&cut<g.ys[i+1]!-eps)cut=g.ys[i]!;}

  // Keep the final protected member with its subtotal when a fresh page
  // can fit both. A continued label may be taller than the original one.
  if(!s.bounded)for(const {group,member,start} of starts){
   if(!group.summaryRowId||!group.groupLabel)continue;
   const summary=rowPositions.get(group.summaryRowId)!;
   if(Math.abs(g.ys[summary]!-cut)>eps)continue;
   const last=summary-1,carry=member===last?start:last;
   const row=d.nodes[rowIds[last]!],total=d.nodes[group.summaryRowId];
   if(g.ys[carry]!<=from+eps||row?.type!=='table-row'||row.props.allowBreak||
      total?.type!=='table-row'||total.props.allowBreak)continue;
   const label=labelsById.get(group.groupLabel.cellId)!;
   const lines=member===last?label.label!.first:await label.label!.continuation();
   const height=label.padding.top+label.padding.bottom+lines.reduce((h,l)=>h+l.heightPt,0);
   const needed=g.ys[last]!-g.ys[carry]!+Math.max(height,g.heights[last]!)+g.heights[summary]!;
   const available=(s.nextCapacity??(s.bottom-s.top))-(t.props.repeatHeaderRows?headerHeight:0);
   if(needed<=available+eps)cut=g.ys[carry]!;
   break;
  }
  // Group boundaries are indexed once; use existing measured items, never re-wrap.
  for(const entry of starts){
   const start=g.ys[entry.start]!;
   if(entry.relaxed||start<from-eps||start>=cut-eps)continue;
   const row=d.nodes[rowIds[entry.member]!];
   const label=entry.group.groupLabel?labelsById.get(entry.group.groupLabel.cellId):undefined;
   const firstHeight=Math.max(label?labelHeight(label):0,row?.type==='table-row'&&!row.props.allowBreak?g.heights[entry.member]!:Math.max(0,...(cellsByRow.get(entry.member)??[]).map(c=>c.padding.top+(c.lines[0]?.line.heightPt??0)+c.padding.bottom)));
   const end=g.ys[entry.member]!+firstHeight;
   if(cut>=end-eps)continue;
   if(s.bounded){cut=start;break;}
   const nextHeader=t.props.repeatHeaderRows||(first&&start<=from+eps)?headerHeight:0;
   const nextSpace=(s.nextCapacity??(s.bottom-s.top))-nextHeader;
   if(end-start<=nextSpace+eps){cut=start;break;}
   entry.relaxed=true;
   const source=d.sourceMap[t.id];
   s.warn?.({code:'ROW_GROUP_KEEP_START_RELAXED',path:`nodes.${t.id}.rowGroups[${entry.index}]`,nodeId:t.id,groupId:entry.group.groupId,groupIndex:entry.group.groupIndex,
    ...(source?{...(source.sectionId?{sectionId:source.sectionId}:{}),...(source.origin==='authored'?{}:{contentIndex:source.contentIndex,format:source.format})}:{}),
    message:'Group start exceeds usable page capacity; keepStart relaxed for this instance'});
  }
  // A repeated label is an atomic neighbour of this page's first legal member fragment.
  for(const c of labelsById.values()){
   const lo=Math.max(from,g.ys[c.row]!),end=g.ys[c.row+c.rowSpan]!;
   if(end<=from+eps||lo>=cut-eps)continue;
   const height=labelHeight(c);
   const remaining=body.filter(v=>!v.label&&v.row>=c.row&&v.row<c.row+c.rowSpan).flatMap(v=>v.lines.filter(l=>!l.drawn).map(l=>g.ys[v.row]!+l.offset+l.line.heightPt+v.padding.bottom));
   const required=Math.max(lo+height,remaining.length?Math.min(...remaining):lo);
   if(Math.min(cut,end)<required-eps){cut=lo;pendingLabel=c;break;}
  }
  // Opt-in native paragraph minimum. Move a cut, never remeasure text or keep
  // a long row whole. Text-block IDs delimit paragraphs; images stay atomic.
  // Relax only when no legal two-line split fits even a fresh usable page.
  let paragraphCut=true;
  while(paragraphCut){paragraphCut=false;
   for (const {cell, first: firstItem, last} of keptParagraphs) {
    if (firstItem.drawn) continue;
    const base = g.ys[cell.row]!;
    const start = base + firstItem.offset - cell.padding.top;
    const end = base + last.offset + last.line.heightPt + cell.padding.bottom;
    if (cut <= start + eps || cut >= end - eps) continue;

    // Roll back to a legal boundary if the paragraph starts inside a protected row.
    let before = Math.max(start, from);
    let after = end;
    for (let i = cell.row; i < cell.row + cell.rowSpan; i++) {
     const row = d.nodes[rowIds[i]!];
     if (row?.type !== 'table-row' || row.props.allowBreak) continue;
     const top = g.ys[i]!, bottom = g.ys[i + 1]!;
     if (before > top + eps && before < bottom - eps) before = Math.max(from, top);
     if (after > top + eps && after < bottom - eps) after = bottom;
    }
    const nextHeader = t.props.repeatHeaderRows || (first && before <= from + eps) ? headerHeight : 0;
    const freshCapacity = (s.nextCapacity ?? (s.bottom - s.top)) - nextHeader;
    // An oversized paragraph must retain ordinary pagination on a fresh page.
    if (!s.bounded && (after - before > freshCapacity + eps ||
        (before <= from + eps && s.y <= s.top + eps && freshCapacity <= capacity + eps))) continue;
    if (before < cut - eps) { cut = before; paragraphCut = true; }
   }
   if(!independent)for(const c of body){const row=d.nodes[rowIds[c.row]!];
    if(c.rowSpan!==1||c.label||row?.type!=='table-row'||!row.props.allowBreak)continue;
    const base=g.ys[c.row]!;
    for(let i=0;i<c.lines.length;){
     const firstLine=c.lines[i]!,id=firstLine.line.nodeId;let end=i+1;
     while(end<c.lines.length&&c.lines[end]!.line.kind==='text-line'&&c.lines[end]!.line.nodeId===id)end++;
     const paragraph=c.lines.slice(i,end);i=end;
     if(firstLine.line.kind!=='text-line'||!runtime.spacingProbe?.paragraphWidowOrphan?.(id))continue;
     const remaining=paragraph.filter(l=>!l.drawn);
     const fitting=remaining.filter(l=>base+l.offset>=from-eps&&base+l.offset+l.line.heightPt+c.padding.bottom<=cut+eps);
     if(!fitting.length||fitting.length===remaining.length)continue;
     let carry=-1;
     if(!paragraph.some(l=>l.drawn)&&fitting.length===1)carry=0;
     else if(remaining.length-fitting.length===1)carry=fitting.length-1;
     if(carry<0)continue;
     // A three-line paragraph cannot split 2+2: move it intact if possible.
     if(!paragraph.some(l=>l.drawn)&&carry===1)carry=0;
     const minimum=remaining.slice(carry,carry+(carry===0&&remaining.length===3?3:2));
     const need=minimum.reduce((h,l)=>h+l.line.heightPt,0)+c.padding.top+c.padding.bottom;
     if(need>full+eps)continue;
     // The preceding retained line needs its bottom padding before the cut.
     // Subtracting top padding makes whole-line carry move that line as well.
     const earlier=base+remaining[carry]!.offset+c.padding.bottom;
     if(earlier>=from-eps&&earlier<cut-eps){cut=Math.max(from,earlier);paragraphCut=true;}
    }
   }
  }
  // A natural cut can leave fewer than N rows on the final page even
  // when the Area already fits there. Move the entire suffix in that case.
  if(s.minPreviousRows&&!s.bounded&&rowIds.length){
   const end=g.ys.at(-1)!;
   const requested=Math.max(0,rowIds.length-s.minPreviousRows);
   if(cut>g.ys[requested]!+eps){
    const reserve=s.endingHeight?await s.endingHeight():0;
    if(end-from+reserve>capacity+eps){
     // A tall suffix may fit only one item. Try its complete group,
     // including any following notes, before allowing an orphaned Area.
     const one=s.endingHeight?rowsForItems(d,t.id,1):undefined;
     const boundaries=new Map(starts.map(v=>[v.start,v.start+v.group.rowIds.length]));
     for(let index of new Set([requested,...(one?[rowIds.length-one]:[])])){
      for(let i=index-1;i>=0;i--){
       if(cellsByRow.get(i)?.some(c=>i+c.rowSpan>index)||(boundaries.get(i)??0)>index)index=i;
      }
      const start=g.ys[index]!;
      const nextHeader=t.props.repeatHeaderRows||start<=eps?headerHeight:0;
      if(start<from-eps||nextHeader+end-start+reserve>(s.nextCapacity??0)+eps)continue;
      if(start>from+eps)cut=Math.min(cut,start);
      else if(s.y>s.top+eps){cut=from;}
      break;
     }
    }
   }
  }
  // Move a protected final group as a unit when a bottom area would
  // otherwise be alone. Never cut a span, a group already in progress,
  // or the only group on this page. Horizontal merges stay within a row.
  const tail=starts.at(-1);
  if(s.endingHeight&&tail&&!tail.relaxed&&!pause&&!pass&&!s.bounded&&headerCount&&t.props.repeatHeaderRows&&
     tail.group.rowIds.at(-1)===rowIds.at(-1)&&!tail.group.groupLabel&&!tail.group.summaryRowId&&
     cut>=g.ys.at(-1)!-eps&&g.ys[tail.start]!>from+eps){
   const start=g.ys[tail.start]!;
   if(tail.group.rowIds.every(id=>{const row=d.nodes[id];return row?.type==='table-row'&&!row.props.allowBreak;})&&
      body.every(c=>c.row>=tail.start||c.row+c.rowSpan<=tail.start)&&
      pending.some(l=>l.start>=start-eps)&&pending.some(l=>l.end<=start+eps)){
    const reserve=await s.endingHeight();
    if(cut-from+reserve>capacity+eps&&hh+cut-start+reserve<=(s.nextCapacity??0)+eps)cut=start;
   }
  }
  // A complete, independent last row can travel with the closing area. Never
  // move the only row left on this page or split a row to satisfy this preference.
  if(s.endingHeight&&independent&&!pause&&!pass&&headerCount&&t.props.repeatHeaderRows&&
     cut>=g.ys.at(-1)!-eps&&g.ys.at(-2)!>from+eps){
   const last=d.nodes[rowIds.at(-1)!],start=g.ys.at(-2)!;
   if(last?.type==='table-row'&&!last.props.allowBreak&&
      pending.some(l=>l.start>=start-eps)&&pending.some(l=>l.end<=start+eps)){
    const reserve=await s.endingHeight();
    if(cut-from+reserve>capacity+eps&&hh+cut-start+reserve<=(s.nextCapacity??0)+eps)cut=start;
   }
  }
  const hasLine=pending.some(l=>l.start>=from-eps&&l.end<=cut+eps);
  const startsHere=pending.some(l=>l.start<cut+eps);
  if(cut<=from+eps||(!hasLine&&(startsHere||(hh>0&&(later||pending.length>0))))){
   if(s.bounded)stop(rowIds.some((id,i)=>{const r=d.nodes[id];return r?.type==='table-row'&&!r.props.allowBreak&&g.ys[i]!<=from+eps&&g.ys[i+1]!>from+eps;})?'unbreakable-item-does-not-fit':'height-limit');
   if(s.y>s.top+eps||(s.nextCapacity??0)>s.bottom-s.top+eps){yield;continue;}throw new LayoutError(t.id,'Merged row made no progress');
  }
  // Keep each cell's next line whole. Carry its remaining offsets into the next
  // fragment; any resulting height deficit still belongs to its ending row.
  let shifted=true;
  while(shifted){shifted=false;
   for(let cell=firstPending;cell<limit;cell++){
    const c=body[cell]!,base=g.ys[c.row]!;const index=c.lines.findIndex(l=>!l.drawn&&base+l.offset<cut+c.padding.top-eps&&base+l.offset+l.line.heightPt+c.padding.bottom>cut+eps);
    if(index>=0){const delta=cut+c.padding.top-base-c.lines[index]!.offset;
     if(planCache&&guard>=0)shifts.push({cell,line:index,delta});
     for(const l of c.lines.slice(index))l.offset+=delta;
     if(independent){
      shiftedRows.add(c.row);lastShift=Math.max(lastShift,c.row);
      if(!(d.nodes[rowIds[c.row]!] as TableRow).props.allowBreak)checkedCapacity=Infinity;
     }
     shifted=true;g=geometry();}}
  }
  // Do not paint the empty start of a row whose content all moved forward.
  // Keep the layout cut unchanged: only the visible border/fill ends earlier.
  // Authored empty rows and rows crossed by a rowspan keep their geometry.
  let paintTo=cut;
  for(let row=(independent?pastRow(g.ys,cut):rowIds.length)-1;row>=0;row--){
   const start=g.ys[row]!,end=g.ys[row+1]!;
   if(independent&&end<=from+eps)break;
   if(start>=paintTo-eps||end<=from+eps)continue;
   if(start<from-eps)break;
   const active=independent?(cellsByRow.get(row)??[]):body.filter(c=>c.row<=row&&c.row+c.rowSpan>row);
   if(active.some(c=>!c.label&&(c.row!==row||c.rowSpan!==1)))break;
   if(active.some(c=>c.label&&start-Math.max(from,g.ys[c.row]!)<labelHeight(c)-eps))break;
   const lines=active.filter(c=>!c.label).flatMap(c=>c.lines.map(l=>({l,y:start+l.offset})));
   if(!lines.length||lines.some(({l,y})=>l.drawn||(y>=from-eps&&y+l.line.heightPt<=paintTo+eps)))break;
   paintTo=start;
  }
  if(planCache&&guard>=0&&cut<g.ys.at(-1)!-eps&&(cuts.at(-1)?.cut??0)===from){
   cuts.push({from,capacity,header:hh,cut,paintTo,requiredRows:guard+1,shifts,...(restartRow===undefined?{}:{restartRow})});
  }
  if(hh)drawHeader();paint(body,g.ys,from,paintTo,s.y,hh>0);s.y+=cut-from;from=cut;first=false;
  if(from<g.ys.at(-1)!-eps){
   if(s.bounded)stop();
   // Save before nextPage closes the window. A row can straddle a cut
   // even when all its visible ink moved to the next page.
   if(s.source){
    let row=released;
    while(row<rowIds.length&&g.ys[row+1]!<=from&&
     cellsByRow.get(row)!.every(c=>c.lines.every(l=>l.drawn)))row++;
    const lines=cellsByRow.get(row)!.map(c=>c.lines.map(l=>[l.offset,l.drawn] as [number,boolean]));
    s.source.save({row:(s.source.start?.row??0)+row,rowY:g.ys[row]!,from,lines});
   }
   yield;
   if(pause){
    // Do not discard a row split across pages. The next page continues
    // with its exact offsets, including any shifts from the last cut.
    const before=released;
    while(released<rowIds.length&&g.ys[released+1]!<=from&&
          cellsByRow.get(released)!.every(c=>c.lines.every(l=>l.drawn))){
     cellsByRow.delete(released++);
    }
    body.splice(0,(released-before)*widths.length);
    firstPending=0;
    await pause(rowIds.length,rowIds.length-released);
   }
  }
 }
 if(body.some(c=>c.lines.some(l=>!l.drawn)))throw new LayoutError(t.id,'Merged table left pending content');
 if(rowMetrics&&cuts.length){
  const saved=planCache!.save(t.id,rowMetrics,cuts);
  if(pass)pass.recorded=saved;
 }
}
