import {linkLabel} from '../composition/linkContract.js';
import {fontIdForStyle} from '../fonts/selection.js';
import type {LinkSpan} from '../pdf/drawContract.js';
import type {TextBlock,TextStyle} from '../composition/resolvedDocument.js';
import type {GlyphRun} from '../pdf/drawContract.js';
import type {TextRuntime,ShapedText} from './textFlow.js';
import {LayoutError} from './textFlow.js';
import {tryPrefixFit} from '../runtime/prefixFit.js';
import {wrapParagraph} from './wrapParagraph.js';
export interface MeasuredLine {heightPt:number;occupiedWidthPt?:number;runs?:Omit<GlyphRun,'id'>[];run?:Omit<GlyphRun,'id'>}
export async function measureText(node:TextBlock,style:TextStyle,available:number,runtime:TextRuntime,firstLineWidth=available):Promise<MeasuredLine[]>{
 let lineWidth=firstLineWidth;
 let raw='',rawSpans:LinkSpan[]=[];
 for(const c of node.children){const start=raw.length;raw+=c.type==='system-page-field'?'':c.type==='text'?c.text:c.type==='line-break'?'\n':linkLabel(c);if(c.type==='url'||c.type==='link'||c.type==='reference')rawSpans.push({id:c.id,start,end:raw.length,link:c});}
 const normalizedOffset=(offset:number)=>raw.slice(0,offset).replace(/\r\n?/g,'\n').length;
 const spans=rawSpans.map(s=>({...s,start:normalizedOffset(s.start),end:normalizedOffset(s.end)}));
 const id=node.id,epsilon=1e-6,size=style.fontSize.value,lineHeight=style.lineHeightPt;
 const probe=runtime.spacingProbe?.lineBox?.(id,style);
 if(probe&&(!Number.isFinite(probe.heightPt)||probe.heightPt<=0||!Number.isFinite(probe.baselineOffsetPt)||probe.baselineOffsetPt<0||probe.baselineOffsetPt>probe.heightPt))throw new LayoutError(id,'Invalid spacing probe line box');
 const fontId=fontIdForStyle(style,runtime);
 if(available<=0)throw new LayoutError(id,'No content width');
  const cache=new Map<string,{shaped:ShapedText;advance:number;extent:number}>();
  const sizes=runtime.spacingProbe?undefined:runtime.browserCache;
  async function measure(text:string){
   const cached=cache.get(text);if(cached)return cached;
   const native=await runtime.shape(text,fontId,size);
   const shaped=runtime.spacingProbe?.shapedText?.(id,text,fontId,size,native)??native;
   const advance=shaped.glyphs.reduce((sum,g)=>sum+g.advancePt,0);
   const extent=Math.max(advance,shaped.inkRightPt??0)-Math.min(0,shaped.inkLeftPt??0);
   const result={shaped,advance,extent};
   cache.set(text,result);sizes?.rememberTextWidth(fontId,size,text,extent);
   return result;
  }
  const lines:MeasuredLine[]=[];
  const emit=async(text:string,sourceStart=0)=>{
   if(!text){lines.push({heightPt:Math.max(lineHeight,probe?.heightPt??0)});lineWidth=available;return;}
   const {shaped,advance,extent}=await measure(text);
   if(extent>lineWidth+epsilon)throw new LayoutError(id,'Text ink does not fit the configured line');
   // Keep authored text intact; stacked marks may need more than the requested leading.
   const actualHeight=Math.max(lineHeight,shaped.ascentPt+shaped.descentPt,probe?.heightPt??0);
   const baseline=runtime.spacingProbe?.baselineOffsetPt?.(id,style,actualHeight,shaped);
   if(baseline!==undefined&&(!Number.isFinite(baseline)||baseline<0||baseline>actualHeight))throw new LayoutError(id,'Invalid spacing probe baseline');
   lines.push({heightPt:actualHeight,occupiedWidthPt:extent,run:{nodeId:id,kind:'glyph-run',text,fontId,fontSizePt:size,lineHeightPt:actualHeight,baselineOffsetPt:baseline??probe?.baselineOffsetPt??shaped.ascentPt+(actualHeight-shaped.ascentPt-shaped.descentPt)/2,color:style.color?.toUpperCase()??'000000',...(style.underline?{underline:true}:{}),bounds:{xPt:-Math.min(0,shaped.inkLeftPt??0),yPt:0,widthPt:advance,heightPt:actualHeight},glyphs:shaped.glyphs,...(spans.length?{sourceStart,...(shaped.glyphInkBoundsPt?{glyphInkBoundsPt:shaped.glyphInkBoundsPt}:{}),links:spans.filter(s=>s.start<sourceStart+text.length&&s.end>sourceStart)}:{})}});
   lineWidth=available;
  };
  // Tabs are display spaces, not tab stops. One UTF-16 unit remains one unit,
  // so normalized link offsets stay valid and authored input stays untouched.
  const text=raw.replace(/\r\n?/g,'\n').replace(/\t/g,' ');
  let paragraphStart=0;
  for(const paragraph of text.split('\n')){
   if(!paragraph){await emit('');paragraphStart++;continue;}
   const wrapped=await wrapParagraph(paragraph,await runtime.breaks(paragraph),async(start,end)=>{
    const part=paragraph.slice(start,end);
    const known=cache.get(part)?.extent??sizes?.textWidth(fontId,size,part);
    if(known!==undefined&&sizes)return known<=lineWidth+epsilon;
    return await tryPrefixFit(runtime,part,fontId,size,lineWidth,epsilon)||(await measure(part)).extent<=lineWidth+epsilon;
   },(start,end)=>emit(paragraph.slice(start,end),paragraphStart+start),firstLineWidth===available);
   if(!wrapped)throw new LayoutError(id,'A whole grapheme cannot fit the content width');
   paragraphStart+=paragraph.length+1;
  }
 return lines;
}
