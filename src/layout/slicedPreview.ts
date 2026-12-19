import type {ResolvedDocument} from '../composition/resolvedDocument.js';
import {validateResolvedDocument} from '../composition/validateResolvedDocument.js';
import type {DrawDocument} from '../pdf/drawContract.js';
import type {PdfImageMetadata} from '../pdf/streamResources.js';
import type {ExportResources} from '../runtime/exportResources.js';
import type {Result} from '../result.js';
import {cacheTextRuntime} from '../runtime/cacheTextRuntime.js';
import {createTextRuntime} from '../runtime/textRuntime.js';
import {documentFlow,type TableProgress} from './documentFlow.js';
import {fillContentsNumbers} from './fillContentsNumbers.js';
import {fillPageFields} from './fillPageFields.js';
import {indexDestinations,resolveLinkGeometry} from './linkGeometry.js';

// One live continuation per invocation. A checkpoint exposes counters only.
// Returning from the callback releases the same layout stack. Partial pages
// must not escape before final page fields and destinations are resolved.
export async function layoutPreviewInSlices(
 document:ResolvedDocument,resources:ExportResources,images:PdfImageMetadata,
 pauseTable:(progress:TableProgress)=>Promise<void>,signal:AbortSignal
):Promise<Result<DrawDocument>>{
 signal.throwIfAborted();
 const issues=validateResolvedDocument(document);
 if(issues.length)return {ok:false,issues,warnings:[]};
 const session=createTextRuntime(resources,signal),runtime=cacheTextRuntime(session);
 try{
  const draw=await documentFlow(document,runtime,images,{maxPages:2000,maxImagePlacements:10000,signal,pauseTable});
  const anchors=indexDestinations(document,draw);
  await fillContentsNumbers(draw,anchors,runtime,true);
  await fillPageFields(draw,runtime);
  resolveLinkGeometry(document,draw,anchors);
  return {ok:true,value:draw,warnings:draw.warnings??[]};
 }catch(error){
  signal.throwIfAborted();
  const failure=error as {code?:string;path?:string};
  return {ok:false,issues:[{code:failure?.code??'LAYOUT_FAILED',path:failure?.path??'document',
   message:error instanceof Error?error.message:'Preview layout failed'}],warnings:[]};
 }finally{
  runtime.dispose();
  await session.close();
 }
}

// Page-window results are provisional. Keep absolute positions for binding,
// but discard the drawing payload as each page outside the window closes.
// Cross-page finalizers and export always require the ordinary full layout.
export type PreviewWindow={draw:DrawDocument;first:number;index:number;more:boolean};

export type PageCursor=import('./cellTableFlow.js').TableCursor&{page:number;serial:number};
type SourceRange={start?:PageCursor;hasMore:boolean;last:number};
function windowEligible(d:ResolvedDocument,range?:SourceRange){
 const section=d.sections?.[0];
 if(d.sections?.length!==1||!section||section.header||section.footer||section.endingArea||
    d.formatInstances?.length||section.role==='cover')return false;
 const table=d.nodes[section.rootIds[0]??''];
 if(table?.type!=='table'||table.props.headerRowCount||table.props.repeatHeaderRows||
    table.rowGroups?.length||table.rowIds.length<(range?1:100))return false;
 for(const id in d.nodes){
  const n=d.nodes[id]!;
  if(n.type==='text-block'){
   if(n.props.anchorId||n.props.toc||n.props.keepTogether||n.props.pageFieldLayout||
      n.children.some(i=>i.type!=='text'&&i.type!=='line-break'))return false;
  }else if(n.type==='table-cell'){
   if(n.childIds.length!==1||(n.props.rowSpan??1)!==1||(n.props.colSpan??1)!==1||
      d.nodes[n.childIds[0]!]?.type!=='text-block')return false;
  }else if(n!==table&&n.type!=='table-row')return false;
 }
 return true;
}

export async function drawPageWindow(d:ResolvedDocument,runtime:Parameters<typeof documentFlow>[1],
 index:number,signal:AbortSignal,range?:SourceRange):Promise<(PreviewWindow&{cursors?:PageCursor[]})|undefined>{
 signal.throwIfAborted();
 if(!Number.isSafeInteger(index)||index<0||index>=2000||!windowEligible(d,range))return;
 if(range&&(index!==(range.start?.page??0)||!Number.isInteger(range.last)||range.last<index||range.last>=2000))return;
 const cursors:PageCursor[]=[];
 const first=range?index:Math.max(0,index-1),stop=Symbol('preview window complete');
 let partial:DrawDocument|undefined;
 try{
  const draw=await documentFlow(d,runtime,{},{
   ...(range?{rows:{...range,save(cursor:PageCursor){cursors.push(cursor);},
    exhausted():never{throw moreSource;}}}:{}),
   maxPages:2000,signal,async pauseTable(){signal.throwIfAborted();},
   onPageClosed({pages}){
    signal.throwIfAborted();
    const last=pages.length-1;
    if(last<first){
     const {widthPt,heightPt,backgroundColor,sectionId}=pages[last]!;
     pages[last]={widthPt,heightPt,backgroundColor,commands:[],...(sectionId?{sectionId}:{})};
    }
    if(last===(range?.last??index+1)){partial={pages};throw stop;}
   }
  });
  if(index>=draw.pages.length)return;
  return {draw,first,index,more:false,...(range?{cursors}:{})};
 }catch(error){
  if(error!==stop||!partial)throw error;
  return {draw:partial,first,index,more:true,...(range?{cursors}:{})};
 }
}

const moreSource=Symbol('row lookahead required');
export async function layoutPreviewWindow(d:ResolvedDocument,resources:ExportResources,index:number,signal:AbortSignal,range?:SourceRange){
 signal.throwIfAborted();
 if(validateResolvedDocument(d).length)return;
 const session=createTextRuntime(resources,signal),runtime=cacheTextRuntime(session);
 try{return await drawPageWindow(d,runtime,index,signal,range);}
 catch(error){if(error===moreSource)return {needRows:true as const};throw error;}
 finally{runtime.dispose();await session.close();}
}
