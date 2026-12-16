import {it,expect} from 'vitest';
import {createBrowserComposer,composeDocument,prepareGeneration,layoutBrowserPreview,createBrowserLayoutCache} from '../../src/browser/preview.js';
import {columnTemplate,pt,paragraph,result} from '../helpers/bodyColumns.js';
import {valid} from '../helpers/sections.js';
import {fakeRuntime} from '../helpers/document.js';

function sample(at=74,options:{repeat?:boolean;shared?:boolean;protected?:boolean;dominant?:boolean}={}){
  const t=columnTemplate(),s=t.sections[0];
  delete t.globalSchema.fields.logo;
  const nodes:any={items:s.source.fragment.nodes.items,after:paragraph('after','After the last table page')};
  s.source.fragment={nodes,rootIds:['items','after']};
  const table=nodes.items;
  table.rowIds=[];
  table.columns=[{width:pt(109.25)},{width:pt(127.33)}];
  if(options.repeat)Object.assign(table.props,{headerRowCount:1,repeatHeaderRows:true});
  for(let i=0;i<196;i++){
    const id='row'+i;
    table.rowIds.push(id);
    const row=nodes[id]={id,type:'table-row',props:{allowBreak:!options.protected},cellIds:[] as string[]};
    for(let j=0;j<2;j++){
      const cell=id+'c'+j,block=cell+'t';
      row.cellIds.push(cell);
      nodes[cell]={id:cell,type:'table-cell',props:{columnIndex:j,...(i%7?{}:{fillColor:'EEEEEE'})},childIds:[block]};
      const b=nodes[block]=paragraph(block,options.dominant&&i===at&&j===0?'เดิม '.repeat(10):'รายการ '+i);
      Object.assign(b.props,{textAlign:'right'});
      if(j===1&&(i===at||(options.shared&&i===156)))nodes[block].children=[
        {id:block+'field',type:'field-ref',scope:'section',key:'recipient'}];
    }
  }
  const runtime=options.dominant?{...fakeRuntime,async shape(text:string){
    const glyphs=await fakeRuntime.shape(text);
    return text==='สูง'?{...glyphs,ascentPt:29}:glyphs;
  }}:fakeRuntime;
  const template=valid(t),compose=createBrowserComposer(),cache=createBrowserLayoutCache({reusePages:true});
  function input(recipient:string){
    return result(prepareGeneration(template,{docKey:t.docKey,data:{projectName:'Quotation'},
      sections:[{sectionKey:'intro',instanceKey:'quote',data:{recipient}}]}));
  }
  const doc=(text:string)=>result(compose(template,input(text)));
  const reference=async(text:string)=>layoutBrowserPreview(result(composeDocument(template,input(text))),runtime);
  const draw=async(text:string,closed?:Parameters<typeof layoutBrowserPreview>[2])=>{
    const d=await layoutBrowserPreview(doc(text),runtime,closed,undefined,cache);
    expect(d).toEqual(await reference(text));
    return d;
  };
  return {draw,cache,doc,reference};
}

it('patches only changed ink at equal heights, preserves positioned glyphs and previous revisions',async()=>{
  const {draw,cache}=sample();
  const first=await draw('โต๊ะ'),original=structuredClone(first);
  const published:number[]=[];
  const second=await draw('เก้าอี้สีฟ้า',d=>published.push(d.pages.length));
  const index=second.pages.findIndex(p=>p.commands.some(c=>c.text==='เก้าอี้สีฟ้า'));
  expect(index).toBeGreaterThan(0);
  expect(published).toEqual([index+1]);
  expect(cache.lastTableEdit).toEqual({pages:second.pages.length,reused:second.pages.length-1,patched:true,measured:1});
  expect(second.pages[0]).toBe(first.pages[0]);
  expect(second.pages[index]).not.toBe(first.pages[index]);
  await draw('ตู้');
  expect(await draw('โต๊ะ')).toEqual(first);
  expect(first).toEqual(original);
},30000);

it('reflows wraps and undo with split rows, exact run serials, numbering and trailing text',async()=>{
  const {draw,cache}=sample(99);
  const first=await draw('ก่อน'),snapshot=structuredClone(first);
  const tall=await draw('จัดส่งอุปกรณ์สำหรับลูกค้า '.repeat(105));
  expect(tall.pages.length).toBeGreaterThan(first.pages.length);
  expect(cache.lastTableEdit?.reused).toBeGreaterThan(0);
  expect(cache.lastTableEdit?.measured).toBe(1);
  expect(tall.pages[0]!.commands).toBe(first.pages[0]!.commands);
  await draw('ข้อความยาว มีหลายคำเพื่อให้ตัดบรรทัด '.repeat(3));
  expect(await draw('ก่อน')).toEqual(snapshot);
  expect(first).toEqual(snapshot);
},30000);

it('stops after a clean matching page boundary when a taller sibling absorbs the change',async()=>{
  const {cache,draw}=sample(74,{protected:true,dominant:true});
  const first=await draw('เดิม');
  const second=await draw('สูง');
  expect(cache.lastTableEdit?.patched).toBe(false);
  expect(cache.lastTableEdit?.reused).toBeGreaterThanOrEqual(first.pages.length-2);
  expect(second.pages.at(-1)!.commands).toBe(first.pages.at(-1)!.commands);
},30000);

it('checks first and last cells, clean cuts and protected rows after edits',async()=>{
  for(const at of [0,27,195]){
    const {draw}=sample(at,{protected:true});
    await draw('ก');await draw('ขนส่งเพิ่มเติม '.repeat(5));await draw('ก');
  }
},30000);

it('discards a stale layout on abort, missing revisions, repeated headers or shared field references',async()=>{
  const {cache,doc,draw}=sample();
  await draw('เดิม');
  const controller=new AbortController();
  await expect(layoutBrowserPreview(doc('เปลี่ยน'),fakeRuntime,()=>controller.abort(),controller.signal,cache)).rejects.toThrow();
  await draw('รอบใหม่');
  expect(cache.lastTableEdit?.measured).toBe(392);
  doc('ข้าม');
  await draw('ข้อความ');
  expect(cache.lastTableEdit?.measured).toBe(392);
  for(const opts of [{repeat:true},{shared:true}]){
    const other=sample(0,opts);
    await other.draw('หัวเรื่อง');await other.draw('ชื่อใหม่');
    expect(other.cache.lastTableEdit).toBeUndefined();
  }
},30000);
