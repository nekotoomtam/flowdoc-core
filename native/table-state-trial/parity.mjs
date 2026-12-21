import {readFileSync as read} from 'node:fs';
import assert from 'node:assert/strict';
import {sample,font,reference} from './fixture.mjs';
import {measureText} from '../../dist/layout/measureText.js';
import {cacheTextRuntime} from '../../dist/runtime/cacheTextRuntime.js';
import {createTableTrial} from './layout.mjs';
const core={measureText,cacheTextRuntime};
const wasm=(await WebAssembly.instantiate(read(process.argv[2]))).instance.exports;
const runtime=createTableTrial(async()=>wasm);
const raw=(op,msg)=>{
 const b=Buffer.from(JSON.stringify(msg)),p=wasm.reserve(b.length);
 new Uint8Array(wasm.memory.buffer,p,b.length).set(b);return wasm.invoke(op)
};
const normalized=obj=>JSON.parse(JSON.stringify(obj));
{
 const {definition,src,compose}=sample();
 const nodes=definition.sections[0].source.fragment.nodes;
 const table=nodes[definition.sections[0].source.fragment.rootIds[0]];
 const at=(i,j)=>nodes[nodes[nodes[table.rowIds[i]].cellIds[j]].childIds[0]];
 let ctx={key:'input1',id:definition.templateId,revision:1,fp:'f1'},calls=0,rejected=0,checks=0;
 const variants=new Set();
 const state=async (node,text,expected=1)=>{
   if(node){
    const leaf=node.children[0];const {revision,fp}=ctx;
    ctx={...ctx,revision:revision+1,base:{revision,fingerprint:fp},fp:'f'+(revision+1),
      delta:{ref:{nodeId:node.id,part:'inline:'+leaf.id},before:leaf.text,text}};
    leaf.text=text;
   }
   const t={};
   const binding=await runtime.resolve(ctx,definition,new Map(),()=>{calls++;return compose()},t);
   const doc=compose(),b=await reference(doc),a=[];
   await runtime.open(core,font,definition.styles,new AbortController().signal,async(draw,step)=>{
    const p=draw.pages.at(-1);
    for(const cmd of p.commands)assert.deepStrictEqual(binding.sourceMap[cmd.nodeId],doc.sourceMap[cmd.nodeId]);
    a.push({p,step});
   },t);
   assert.deepStrictEqual(a,b);
   assert.deepStrictEqual(runtime.snapshot(),normalized(doc));
   assert.equal(t.measures,expected);
   assert(!binding.nodes);
   variants.add(a[0].p.commands.length);
   checks++;
 };
 await state(null,null,192);
 for(let j=0;j<25;j++)await state(src,'รายการ '+(j+101));
 await state(src,'ทดสอบข้อความภาษาไทยที่ต้องตัดบรรทัด '.repeat(4));
 await state(src,'รายการ');
 await state(at(28,0),'การแก้ไขแถวชิดขอบล่างของหน้ากระดาษ '.repeat(3));
 await state(at(29,1),'จำนวนหน่วย');
 await state(at(31,1),'2');
 await state(at(45,2),'ทดสอบราคา 456.00');
 assert.equal(calls,1);
 assert(variants.size>1);
 const snapshot=runtime.snapshot();
 const base={id:ctx.id,base:ctx.revision,revision:ctx.revision+1,parent:ctx.fp,fp:'new',
  nodeId:src.id,part:src.children[0].id,before:src.children[0].text,text:'ใหม่'};
 for(const alt of [{id:'other'},{base:1},{revision:1},{parent:'bad'},{fp:ctx.fp},
 {nodeId:'bad'},{part:'bad'},{before:'bad'},{text:''},{text:'ย'.repeat(257)},{text:'\u0000'},{text:77}]){
  assert.equal(raw(2,{...base,...alt}),0);assert.deepStrictEqual(runtime.snapshot(),snapshot);rejected++;
 }
 runtime.reset();
 assert.equal(raw(2,base),0);
 assert.equal(raw(3,{}),0);
 console.log({calls,checks,rejected,counts:[...variants]});
}
