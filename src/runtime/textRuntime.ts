import {NativeShapeSession} from './nativeShapeSession.js';
import {NativeSegmenterSession} from './nativeSegmenterSession.js';
import {selectFont} from '../fonts/selection.js';
import {FontError} from '../fonts/types.js';
import type {ExportResources} from './exportResources.js';
import type {ShapedText,TextRuntime} from '../layout/textFlow.js';
import {scriptSpans} from './scriptSpans.js';
import {registerPrefixOwner,invalidatePrefixOwner,closePrefixOwner} from './prefixFit.js';
export const subprocessOptions={timeout:30_000,maxBuffer:16*1024*1024,windowsHide:true};
export {byteOffsets,decodeShape} from './decodeShape.js';
import {decodeShape} from './decodeShape.js';
export function createTextRuntime(resources:Pick<ExportResources,'fonts'|'shaperPath'|'segmenterPath'>,signal?:AbortSignal):TextRuntime&{close():Promise<void>}{
 resources={...resources,fonts:structuredClone(resources.fonts)};
 const sessions=new Map<string,NativeShapeSession>();
 let segmenter:NativeSegmenterSession|undefined,closed=false,closing:Promise<void>|undefined;
 let runtime:TextRuntime&{close():Promise<void>};
 const close=()=>{
  if(closing)return closing;closed=true;signal?.removeEventListener('abort',abort);
  closing=(async()=>{
   const results=await Promise.allSettled([...sessions.values()].map(s=>s.close()).concat(segmenter?[segmenter.close()]:[],[closePrefixOwner(runtime)]));
   sessions.clear();segmenter=undefined;
   const errors=results.filter(r=>r.status==='rejected');if(errors.length)throw new AggregateError(errors.map(r=>r.reason),'Text runtime cleanup failed');
  })();return closing;
 };
 const abort=()=>{void close().catch(()=>{});};
 const check=()=>{if(closed)throw Error('Text runtime closed');signal?.throwIfAborted();segmenter?.assertUsable();for(const s of sessions.values())s.assertUsable();};
 runtime={
  nativeCellBatch:true,
  fontId:style=>selectFont(style,resources.fonts).id,
  close,
  async breaks(text){
   check();
   segmenter??=new NativeSegmenterSession(resources.segmenterPath,['--serve'],{signal});
   return segmenter.request(text);
  },
  async shape(text,fontId,sizePt){
   check();
   const font=resources.fonts.find(f=>f.id===fontId);if(!font)throw Error('Missing font');
   let session=sessions.get(fontId);
   if(!session){session=new NativeShapeSession(resources.shaperPath,['--serve',font.path,fontId]);sessions.set(fontId,session);}
   try{
   const spans=scriptSpans(text),shapes:ShapedText[]=[];
   for(const span of spans){
    check();
    const raw=await session.request(span.text);
    if(raw.text!==span.text||raw.fontId!==fontId)throw Error('Mismatched shape result');
    if(raw.glyphs?.some((g:any)=>g.glyphId===0))throw new FontError('FONT_GLYPH_MISSING');
    try{shapes.push(decodeShape(raw,span.text,sizePt));}catch{throw new FontError('FONT_SHAPING_FAILED');}
   }
   if(shapes.length===1)return shapes[0]!;
   const combined:ShapedText={glyphs:[],ascentPt:0,descentPt:0,inkLeftPt:0,inkRightPt:0,glyphInkBoundsPt:[]};
   let cursor=0;
   for(let i=0;i<shapes.length;i++){
    const shape=shapes[i]!,span=spans[i]!;
    combined.ascentPt=Math.max(combined.ascentPt,shape.ascentPt);
    combined.descentPt=Math.max(combined.descentPt,shape.descentPt);
    combined.inkLeftPt=Math.min(combined.inkLeftPt!,cursor+shape.inkLeftPt!);
    combined.inkRightPt=Math.max(combined.inkRightPt!,cursor+shape.inkRightPt!);
    combined.glyphs.push(...shape.glyphs.map(g=>({...g,clusterStartOffset:g.clusterStartOffset+span.start,clusterEndOffset:g.clusterEndOffset+span.start})));
    combined.glyphInkBoundsPt!.push(...shape.glyphInkBoundsPt!);
    cursor+=shape.glyphs.reduce((sum,g)=>sum+g.advancePt,0);
   }
   return combined;
   }catch(error){invalidatePrefixOwner(runtime);throw error;}
  }
 };
 registerPrefixOwner(runtime,resources.fonts,check,signal);
 signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();return runtime;
}
