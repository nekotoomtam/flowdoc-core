import type {ResolvedDocument} from '../composition/resolvedDocument.js';
import type {TextRuntime} from '../layout/textFlow.js';
import type {PdfImageMetadata} from '../pdf/streamResources.js';
import type {DrawDocument} from '../pdf/drawContract.js';
import {windowEligible} from '../layout/tableWindow.js';
import {documentFlow,type TableProgress} from '../layout/documentFlow.js';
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

// A dedicated opening Worker owns this prefix and its fonts. Only a break
// with ink beyond the page is usable. Neither EOF nor a total is inferred.
export async function layoutBrowserOpening(document:ResolvedDocument,base:TextRuntime,signal:AbortSignal,
  publish:(draw:DrawDocument,progress:TableProgress)=>void|Promise<void>):Promise<number|undefined>{
  signal.throwIfAborted();
  if(base.spacingProbe||!windowEligible(document,true))return;
  const stop=Symbol('opening complete'),runtime=cacheTextRuntime(base);
  let saved=0,sent=0,closed:DrawDocument|undefined;
  try{
    await documentFlow(document,runtime,{},{
      signal,maxPages:3,
      rows:{hasMore:true,save(cursor){saved=cursor.page;},exhausted(){throw stop;}},
      onPageClosed({pages,pageTexts,pageFieldSlots,contentsSlots}){
        // A section transition or an unresolved field is not a table cut.
        if(pages.length!==sent+1||saved!==pages.length||pageTexts?.length||
           pageFieldSlots?.length||contentsSlots?.length||pages.at(-1)!.commands.some(c=>c.id.startsWith('system-page-')))throw stop;
        // nextPage appends to the live array. Keep prior ink for bindings of
        // editable lines that straddle the cut, without exposing the new page.
        closed={pages:pages.slice()};
      },
      async pauseTable(step){
        if(!closed||closed.pages.length!==step.closedPages||step.closedPages!==sent+1)throw stop;
        await publish(closed,step);
        closed=undefined;
        signal.throwIfAborted();
        if(++sent===2)throw stop;
        // The same table loop retains lookahead, split-line offsets, the
        // serial and absolute geometry. No replay or second composition.
      },
    });
  }catch(error){
    if(error!==stop)throw error;
  }finally{runtime.dispose();}
  return sent;
}
