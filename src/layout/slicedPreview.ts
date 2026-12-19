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
