import {expect,it} from 'vitest';
import {createBrowserLayoutCache} from '../../src/browser/preview.js';
import {measureCellContent} from '../../src/layout/measureCellContent.js';
import {document,fakeRuntime} from '../helpers/document.js';
import type {TextBlock} from '../../src/composition/resolvedDocument.js';

const d=document('กิ้ง\tก้าง');
const base=d.nodes.t as TextBlock;
const style=d.styles.body!;
const empty=async()=>[{heightPt:18}];

it('keeps measurement and alignment independent for siblings, breaks and undo',async()=>{
 const doc=document('กิ้ง\tก้าง'),cache=createBrowserLayoutCache();
 const a=doc.nodes.t as TextBlock;
 a.children.push({type:'line-break',id:'break'},{type:'text',text:'ถัดไป',id:'last'});
 const b:TextBlock={...structuredClone(a),id:'sibling',props:{...a.props,textAlign:'right'}};
 doc.nodes[b.id]=b;
 const measure=(width=140,font='regular',warm=true)=>measureCellContent(doc,[a.id,b.id],width,
  {...fakeRuntime,fontId:()=>font,
   // Exercise actual left overhang and right alignment, including subpoints.
   async shape(text){return {...await fakeRuntime.shape(text),inkLeftPt:-1.25};},
   ...(warm?{browserCache:cache}:{})},'row');
 const first=await measure();
 expect(first).toHaveLength(4);
 for(const item of first){
  if(item.kind!=='text-line')throw Error('expected text');
  expect(item.line.run!.nodeId).toBe(item.nodeId);
  if(item.nodeId===a.id)expect(item.line.run!.bounds.xPt).toBe(1.25);
  else expect(item.line.run!.bounds.xPt).toBeGreaterThan(1.25);
  item.line.run!.bounds.xPt=999;
  item.line.run!.glyphs[0]!.advancePt=999;
 }
 const expected=await measure(140,'regular',false);
 expect(await measure()).toEqual(expected);
 expect(cache.stats.reusedBlocks).toBe(2);
 const saved=structuredClone(a.children);
 a.children=[{type:'text',text:'เปลี่ยนคำ',id:'edited'}];
 expect(await measure()).toEqual(await measure(140,'regular',false));
 expect(cache.stats.measuredBlocks).toBe(3);
 a.children=saved;
 expect(await measure()).toEqual(expected);
 expect(cache.stats.measuredBlocks).toBe(3);
 expect(await measure(125)).toEqual(await measure(125,'regular',false));
 expect(await measure(125,'other')).toEqual(await measure(125,'other',false));
 doc.styles.body={...doc.styles.body!,lineHeightPt:22,color:'abcdef',underline:true};
 expect(await measure(125,'other')).toEqual(await measure(125,'other',false));
 expect(cache.stats.measuredBlocks).toBe(9);
});

it('keeps unread groups through a longer sequential scan, then retires unused groups only on success',async()=>{
 const cache=createBrowserLayoutCache();
 const get=(i:number)=>cache.measure({...base,id:String(i)},style,140,'font',empty);
 let finish=cache.beginScan();
 for(let row=0;row<8200;row++)await get(row);
 finish(true);
 finish=cache.beginScan();
 for(let row=0;row<8200;row++)await get(row);
 finish(true);
 expect(cache.stats.reusedBlocks).toBe(8192);
 finish=cache.beginScan();
 await get(-1);
 finish(false);
 const previous=cache.beginScan();
 await get(-1);
 finish=cache.beginScan();
 previous(true);
 await get(-2);
 await get(8199);
 finish(true);
 expect(cache.stats.reusedBlocks).toBe(8193);
 await get(-2);
 await get(-2);
 expect(cache.stats.reusedBlocks).toBe(8194);
});

it('charges every value within one group and recovers after byte pressure',async()=>{
 const cache=createBrowserLayoutCache(),large='ก'.repeat(131072);
 const get=(i:number)=>cache.measure({...base,id:String(i),children:[{type:'text',id:'a',text:large}]},
  style,140,'font',empty,'same-row');
 const finish=cache.beginScan();
 for(let i=0;i<132;i++)await get(i);
 finish(true);
 await get(0);
 await get(131);
 expect(cache.stats.measuredBlocks).toBe(133);
 expect(cache.stats.reusedBlocks).toBe(1);
});

it('does not publish a late result over a newer scan or store rejected work',async()=>{
 const cache=createBrowserLayoutCache();
 let resolve!:(value:{heightPt:number}[])=>void;
 const old=cache.beginScan();
 const pending=cache.measure(base,style,140,'font',()=>new Promise(done=>{resolve=done;}));
 const current=cache.beginScan();
 await expect(cache.measure(base,style,140,'font',async()=>{throw Error('cancelled');})).rejects.toThrow('cancelled');
 await cache.measure(base,style,140,'font',empty);
 resolve([{heightPt:999}]);
 await pending;
 old(false);
 expect(await cache.measure(base,style,140,'font',empty)).toEqual([{heightPt:18}]);
 expect(cache.stats.reusedBlocks).toBe(1);
 current(true);
});

it('reconstructs every glyph field in an isolated copy across a small and a large scan',async()=>{
 const cache=createBrowserLayoutCache();
 const get=()=>cache.measure(base,style,140,'font',async()=>[
  {heightPt:18},{heightPt:18,occupiedWidthPt:20,run:{
   nodeId:base.id,kind:'glyph-run',fontId:'font',text:'กิ้ง',fontSizePt:12,lineHeightPt:18,
   baselineOffsetPt:13,color:'00AABB',bounds:{xPt:1.25,yPt:0,widthPt:20,heightPt:18},
   glyphs:[
    {glyphId:52,advancePt:10,offsetXPt:-1.5,offsetYPt:2,clusterStartOffset:0,clusterEndOffset:3},
    {glyphId:74,advancePt:0,offsetXPt:1,offsetYPt:-2.25,clusterStartOffset:0,clusterEndOffset:3},
    {glyphId:84,advancePt:10,offsetXPt:0,offsetYPt:0,clusterStartOffset:3,clusterEndOffset:4},
   ],
  }},
 ],'row');
 const first=cache.beginScan(),expected=await get();
 first(true);
 const many=cache.beginScan();
 for(let i=0;i<3000;i++)await cache.measure({...base,id:'other'+i},style,140,'font',empty,'group'+i);
 const hit=await get();
 expect(hit).toEqual(expected);
 hit[1]!.run!.glyphs[1]!.clusterEndOffset=0;
 hit[1]!.run!.bounds.xPt=42;
 many(true);
 const final=cache.beginScan();
 expect(await get()).toEqual(expected);
 expect(cache.stats.reusedBlocks).toBe(2);
 final(true);
});
