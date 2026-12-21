import type {ResolvedDocument,Table} from '../composition/resolvedDocument.js';
import type {DrawDocument,GlyphRun} from '../pdf/drawContract.js';
import type {TextRuntime} from '../layout/textFlow.js';
import type {BrowserLayoutCache} from '../layout/browserLayoutCache.js';
import type {Cell,TablePass} from '../layout/cellTableFlow.js';
import {measureCellContent} from '../layout/measureCellContent.js';
import {compositionStamp} from './composePreview.js';

type Target={index:number;x:number;runs:[number,number][]};
type State={
  token:object;base:TextRuntime;draw:DrawDocument;table:Table;cells:Cell[];
  targets:Map<string,Target>;plan:ReturnType<BrowserLayoutCache['previous']>;
};
// One Worker session owns the draw and keeps it read-only. No document,
// prior state or parent chain is retained by a token.
const latest=new WeakMap<BrowserLayoutCache,State>();

function firstTable(doc:ResolvedDocument){
  const section=doc.sections?.[0];
  if(doc.sections?.length!==1||!section||section.role!=='body'||section.header||section.footer||
      section.endingArea||doc.formatInstances?.length)return;
  const table=doc.nodes[section.rootIds[0]!];
  if(table?.type!=='table'||table.props.headerRowCount||table.rowGroups?.length||
     !table.rowIds.length||table.rowIds.length*table.columns.length>24000)return;
  if(section.rootIds.slice(1).some(id=>doc.nodes[id]?.type!=='text-block'))return;
  return table;
}

function locate(draw:DrawDocument,targets:Map<string,Target>){
  for(const [page,p] of draw.pages.entries()){
    for(let i=0;i<p.commands.length;i++){
      targets.get(p.commands[i]!.nodeId)?.runs.push([page,i]);
    }
  }
}

// Measure in the original padded width. Identical line boxes and a
// one-to-one run mapping prove the cuts, carries and serials cannot move.
function repaint(old:State,target:Target,changed:Cell,closed?: (draw:DrawDocument)=>void){
  const prior=old.cells[target.index]!;
  if(changed.lines.length!==prior.lines.length||target.runs.length!==prior.lines.length)return;
  const pages=old.draw.pages.slice();
  for(const [i,{line:item}] of changed.lines.entries()){
    const original=prior.lines[i]!.line;
    if(item.kind!=='text-line'||original.kind!=='text-line'||item.heightPt!==original.heightPt||
       !item.line.run||item.line.runs||!original.line.run||original.line.runs)return;
    const [page,index]=target.runs[i]!,before=old.draw.pages[page]!;
    const command=before.commands[index]!;
    if(command.nodeId!==item.nodeId)return;
    if(pages[page]===before)pages[page]={...before,commands:before.commands.slice()};
    const run=item.line.run;
    const replacement:GlyphRun={...run,id:command.id,bounds:{...run.bounds,xPt:target.x+run.bounds.xPt,yPt:command.bounds.yPt}};
    pages[page]!.commands[index]=replacement;
  }
  const last=target.runs.at(-1)?.[0];
  if(last===undefined)return;
  if(closed&&last+1<pages.length)closed({pages:pages.slice(0,last+1)});
  return {...old.draw,pages};
}

// The caller commits only a completed, un-aborted layout. Changes outside
// the tracked lineage (including a failed or skipped edit) start from scratch.
export async function tablePreview(doc:ResolvedDocument,base:TextRuntime,runtime:TextRuntime,
  cache:BrowserLayoutCache,closed?: (partial:DrawDocument)=>void){
  const stamp=compositionStamp(doc),old=latest.get(cache);
  latest.delete(cache);
  if(!stamp?.fields.size)return;
  const table=firstTable(doc);
  if(!table)return;
  const pass:TablePass={table,reused:0};
  let targets=new Map<string,Target>();
  let patched:DrawDocument|undefined;
  const id=stamp.changed;
  const target=id&&old?.targets.get(id);
  if(old&&old.token===stamp.parent&&old.table===table&&base===old.base&&target&&id){
    const cell=old.cells[target.index]!;
    const measured=await measureCellContent(doc,[id],cell.contentWidth,runtime,table.rowIds[cell.row]);
    let y=cell.padding.top;
    const lines=measured.map(line=>{
      const offset=y;y+=line.heightPt;
      return {line,offset,drawn:false};
    });
    const changed={...cell,lines};
    patched=repaint(old,target,changed,closed);
    // Ownership was taken out of latest before the first await. The
    // private index is never exposed in the returned drawing.
    old.cells[target.index]=changed;
    pass.cells=old.cells;
    if(patched){
      targets=old.targets;
      pass.reused=patched.pages.length-new Set(target.runs.map(([p])=>p)).size;
    }else{
      for(const [key,loc] of old.targets)targets.set(key,{...loc,runs:[]});
      if(old.plan&&old.plan===cache.previous(table.id))pass.previous={draw:old.draw,row:cell.row};
    }
  }else{
    pass.capture=(cells,xs,left)=>{
      let total=0;
      for(const [index,c] of cells.entries()){
        const cell=doc.nodes[c.id];
        if(cell?.type!=='table-cell'||cell.childIds.length!==1||c.rowSpan!==1||c.colSpan!==1||c.label)return;
        const block=doc.nodes[cell.childIds[0]!];
        if(block?.type!=='text-block'||block.props.keepTogether)return;
        total+=c.lines.length;
        if(total>48000)return;
        if(stamp.fields.has(block.id))targets.set(block.id,{index,x:left+xs[c.column]!+c.padding.left,runs:[]});
      }
      if(targets.size)pass.cells=cells;
    };
  }
  return {pass,patched,commit(draw:DrawDocument){
    if(!pass.cells||draw.anchors||draw.omittedNodeIds||draw.pageTexts||draw.pageFieldSlots||
       draw.contentsSlots||draw.warnings||draw.pages.some(p=>p.annotations||p.images))return;
    if(!patched)locate(draw,targets);
    cache.lastTableEdit={reused:pass.reused,pages:draw.pages.length,patched:!!patched,measured:pass.capture?pass.cells.length:1};
    latest.set(cache,{token:stamp.token,base,table,cells:pass.cells,targets,draw,plan:patched?old?.plan:pass.recorded?cache.previous(table.id):undefined});
  }};
}
