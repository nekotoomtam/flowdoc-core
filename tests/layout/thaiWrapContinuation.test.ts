import {expect,it} from 'vitest';
import {BrowserLayoutCache} from '../../src/layout/browserLayoutCache.js';
import {measureStyledCell} from '../../src/layout/measureStyledCell.js';
import {measureText} from '../../src/layout/measureText.js';
import {document,fakeRuntime} from '../helpers/document.js';

const sample='ห'.repeat(52)+'ก'.repeat(47)+'\n'+'ชื่อ ผู้รับสินค้า';
const longRun=sample.split('\n')[0]!;
const runtime={...fakeRuntime,async breaks(text:string){
 return text.startsWith('ห')?[0,52,99]:fakeRuntime.breaks(text);
}};

it('fills the remainder of an already split Thai run and honors the hard line break',async()=>{
 const d=document(sample);
 const lines=await measureText(d.nodes.t!,d.styles.body!,200,runtime);
 const firstParagraph=lines.map(line=>line.run?.text??'').filter(t=>/^[หก]+$/u.test(t));
 expect(firstParagraph.map(line=>line.length)).toEqual([40,40,19]);
 expect(firstParagraph.join('')).toBe(longRun);
 expect(lines.at(-1)?.run?.text).toBe('ชื่อ ผู้รับสินค้า');
});

it('uses the same emergency continuation in differently styled inlines',async()=>{
 const d=document();
 const block=d.nodes.t!;
 block.children=[
  {id:'a',type:'text',text:longRun.slice(0,52)},
  {id:'b',type:'text',text:longRun.slice(52),styleOverride:{color:'334455'}},
 ];
 const lines=await measureStyledCell(block,d.styles,200,runtime);
 expect(lines.map(line=>line.runs?.map(run=>run.text).join('').length)).toEqual([40,40,19]);
 expect(lines.flatMap(line=>line.runs??[]).map(run=>run.text).join('')).toBe(longRun);
});

it('reuses measurements for the same text across consecutive edits',async()=>{
 const browserCache=new BrowserLayoutCache();
 let calls=0;
 const tracked={...runtime,browserCache,async shape(text:string){
  calls++;
  return fakeRuntime.shape(text);
 }};
 const first=document(longRun),next=document(longRun+'ก');
 const style=first.styles.body!;
 await measureText(first.nodes.t!,style,200,tracked);
 const old=calls;
 const warm=await measureText(next.nodes.t!,style,200,tracked);
 const warmCalls=calls-old;
 calls=0;
 const cold=await measureText(next.nodes.t!,style,200,{...tracked,browserCache:new BrowserLayoutCache()});
 expect(warm).toEqual(cold);
 expect(warmCalls).toBeLessThan(calls/2);
});
