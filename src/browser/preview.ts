import type {ResolvedDocument} from '../composition/resolvedDocument.js';
import type {TextRuntime} from '../layout/textFlow.js';
import type {PdfImageMetadata} from '../pdf/streamResources.js';
import type {DrawDocument} from '../pdf/drawContract.js';
import {documentFlow} from '../layout/documentFlow.js';
import {fillContentsNumbers} from '../layout/fillContentsNumbers.js';
import {fillPageFields} from '../layout/fillPageFields.js';
import {indexDestinations,resolveLinkGeometry} from '../layout/linkGeometry.js';
import {cacheTextRuntime} from '../runtime/cacheTextRuntime.js';
export {prepareGeneration} from '../data/prepareGeneration.js';
export {createBrowserComposer} from './composePreview.js';
export {composeDocument} from '../composition/composeDocument.js';
export {selectFont} from '../fonts/selection.js';
export {scriptSpans} from '../runtime/scriptSpans.js';
export {decodeShape} from '../runtime/decodeShape.js';

import {BrowserLayoutCache} from '../layout/browserLayoutCache.js';
import {tablePreview} from './tablePreview.js';
// Opt in only for a private Worker session with stable fonts and read-only output.
export function createBrowserLayoutCache(options?:{reusePages:boolean}){return new BrowserLayoutCache(options?.reusePages);}

// The host owns its font runtime. Yield on cache hits as well as native calls
// so the worker can process newer input while finishing a long document.
export async function layoutBrowserPreview(document:ResolvedDocument,base:TextRuntime,
  onPageClosed?: (partial:DrawDocument)=>void,signal?:AbortSignal,browserCache?:BrowserLayoutCache,
  images:PdfImageMetadata={}):Promise<DrawDocument>{
  const cache=cacheTextRuntime(base);
  let deadline=performance.now()+8;
  async function checkpoint(){
    if(performance.now()>=deadline){
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      deadline=performance.now()+8;
    }
    signal?.throwIfAborted();
  }
  const runtime:TextRuntime={
    ...cache,checkpoint,...(browserCache&&!base.spacingProbe?{browserCache}:{}),
    async breaks(text){await checkpoint();return cache.breaks(text);},
    async shape(text,font,size){await checkpoint();return cache.shape(text,font,size);},
  };
  const finishScan=runtime.browserCache?.beginScan();
  let completed=false;
  try{
    signal?.throwIfAborted();
    if(browserCache)browserCache.lastTableEdit=undefined;
    const edit=runtime.browserCache?.reusePages&&!Object.keys(images).length
      ?await tablePreview(document,base,runtime,runtime.browserCache,onPageClosed):undefined;
    signal?.throwIfAborted();
    if(edit?.patched){
      edit.commit(edit.patched);
      completed=true;
      return edit.patched;
    }
    const draw=await documentFlow(document,runtime,images,{
      ...(edit?{tablePass:edit.pass}:{}),
      maxPages:2000,signal,...(onPageClosed?{onPageClosed}:{}),
    });
    const anchors=indexDestinations(document,draw);
    await fillContentsNumbers(draw,anchors,runtime,true);
    await fillPageFields(draw,runtime);
    resolveLinkGeometry(document,draw,anchors);
    signal?.throwIfAborted();
    edit?.commit(draw);
    completed=true;
    return draw;
  }finally{finishScan?.(completed);cache.dispose();}
}
