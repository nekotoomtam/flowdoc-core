import {drawPageWindow} from '../../src/layout/slicedPreview.js';
import {expect,it} from 'vitest';
import {createBrowserLayoutCache,layoutBrowserOpening,layoutBrowserPreview} from '../../src/browser/preview.js';
import {columnDocument,columnTemplate} from '../helpers/bodyColumns.js';
import {imageId} from '../docx/imageFixtures.js';
import {mergedDoc} from '../helpers/merged.js';
import {fakeRuntime} from '../helpers/document.js';
import {documentFlow} from '../../src/layout/documentFlow.js';
import {cacheTextRuntime} from '../../src/runtime/cacheTextRuntime.js';

function thaiTable(){
 const d=mergedDoc(),t=d.nodes.table;
 t.rowIds=['header'];
 for(let row=0;row<180;row++){
  const id='row'+row,cellIds=[];
  for(let column=0;column<3;column++){
   const cell=id+'c'+column,block=cell+'t';
   cellIds.push(cell);
   d.nodes[cell]={id:cell,type:'table-cell',props:{columnIndex:column},childIds:[block]};
   d.nodes[block]={...d.nodes.bt,id:block,children:[{id:block+'leaf',type:'text',text:'แถว '+row+' รายละเอียดสินค้า'}]};
  }
  d.nodes[id]={id,type:'table-row',props:{allowBreak:row%3!==0},cellIds};
  t.rowIds.push(id);
 }
 return d;
}

function plainTable(){
 const d=thaiTable(),table=d.nodes.table;
 table.rowIds.shift();
 table.props={headerRowCount:0,repeatHeaderRows:false};
 return d;
}

it('pauses before reading the tail, then continues a split line without repeating measurements',async()=>{
 const d=plainTable();
 d.nodes.row7c0t.children[0].text='หลายบรรทัด\n'.repeat(65)+'จบ';
 for(let i=20;i<80;i++)d.nodes['row'+i+'c2t'].children[0].text='';
 const calls:string[]=[],runtime={...fakeRuntime,nativeCellBatch:true,async breaks(text:string){
  calls.push(text);
  return fakeRuntime.breaks(text);
 }};
 const expected=await documentFlow(d,runtime);
 const baseline=calls.splice(0);
 const waiting=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
 const progress:number[]=[];
 const run=documentFlow(d,runtime,{}, {maxPages:2000,async pauseTable(step){
  expect(step.closedPages).toBe(progress.length+1);
  progress.push(step.measuredRows);
  if(progress.length===1){waiting.resolve();await resume.promise;}
 }});
 await Promise.race([waiting.promise,run]);
 const count=calls.length;
 expect(progress[0]).toBeLessThan(180);
 expect(count).toBeLessThan(baseline.length);
 await new Promise(resolve=>setImmediate(resolve));
 expect(calls).toHaveLength(count);
 resume.resolve();
 expect(await run).toEqual(expected);
 expect(progress).toHaveLength(expected.pages.length-1);
 expect(progress).toEqual([...progress].sort((a,b)=>a-b));
 expect(calls.sort()).toEqual(baseline.sort());
});
it('keeps later row checks, aborts at a cut, and leaves repeated headers on the original path',async()=>{
 const options={maxPages:2000,async pauseTable(){throw Error('unexpected pause');}};
 const headers=thaiTable();
 expect(await documentFlow(headers,fakeRuntime,{},options)).toEqual(await documentFlow(headers,fakeRuntime));
 const d=plainTable(),abort=new AbortController();
 await expect(documentFlow(d,fakeRuntime,{}, {maxPages:2000,signal:abort.signal,
  async pauseTable(){abort.abort(new Error('cancel during break'));}})).rejects.toThrow('cancel during break');
 d.nodes.row150c0t.children[0].text='สูงเกินหน้า\n'.repeat(100);
 await expect(documentFlow(d,fakeRuntime,{}, {maxPages:2000,async pauseTable(){}})).rejects.toThrow('Protected row exceeds page');
});
it('groups only short native cells, preserving row order, fallback barriers and output',async()=>{
 const d=thaiTable();
 d.nodes.table.rowIds.length=12;
 d.nodes.row3c0t.children[0].text='ยาว'.repeat(100);
 d.nodes.row6c0.childIds=[];
 d.nodes.row7c0t.children[0].text='ข้อความ\nคนละบรรทัด';
 const expected=await documentFlow(d,fakeRuntime);
 let active=0,peak=0;
 const runtime=cacheTextRuntime({...fakeRuntime,nativeCellBatch:true,async breaks(text){
  active++;peak=Math.max(active,peak);
  if(text.length>256)expect(active).toBe(1);
  try{
   if(text.includes(' 0 '))await new Promise(resolve=>setTimeout(resolve,5));
   return await fakeRuntime.breaks(text);
  }finally{active--;}
 }});
 try{
  expect(await documentFlow(d,runtime)).toEqual(expected);
  expect(peak).toBeGreaterThan(1);expect(peak).toBeLessThanOrEqual(8);
  runtime.dispose();
  peak=0;
  expect(await documentFlow(d,{...runtime,checkpoint:async()=>{}})).toEqual(expected);
  expect(peak).toBe(1);
  expect(active).toBe(0);
 }finally{runtime.dispose();}
});

it('drains a failed native cell group and reports its first authored error',async()=>{
 const d=thaiTable();
 d.nodes.row0c0t.children[0].text='first';
 d.nodes.row0c1t.children[0].text='second';
 let active=0,second=false;
 const result=documentFlow(d,{...fakeRuntime,nativeCellBatch:true,async breaks(text){
  active++;
  try{
   if(text==='first'){await new Promise(resolve=>setTimeout(resolve,10));throw Error('first failure');}
   if(text==='second'){second=true;throw Error('second failure');}
   return await fakeRuntime.breaks(text);
  }finally{active--;}
 }});
 await expect(result).rejects.toThrow('first failure');
 expect(second).toBe(true);expect(active).toBe(0);
});

it('replays certified cuts before a changed Thai row and keeps current run text on every page',async()=>{
 const d=thaiTable(),cache=createBrowserLayoutCache();
 const warm=()=>layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
 await warm();
 const before={...cache.stats};
 d.nodes.row90c1t.children[0].text+=' บรรทัดที่เปลี่ยนไปทำให้แถวนี้สูงขึ้น'.repeat(8);
 const edited=await warm();
 expect(edited.pages.length).toBeGreaterThan(5);
 expect(edited).toEqual(await layoutBrowserPreview(d,fakeRuntime));
 expect(cache.stats.measuredBlocks-before.measuredBlocks).toBe(1);
 expect(cache.stats.reusedBlocks-before.reusedBlocks).toBeGreaterThan(500);
 expect(cache.stats.replayedCuts-before.replayedCuts).toBeGreaterThan(1);
 const undo={...cache.stats};
 d.nodes.row90c1t.children[0].text='แถว 90 รายละเอียดสินค้า';
 expect(await warm()).toEqual(await layoutBrowserPreview(d,fakeRuntime));
 expect(cache.stats.measuredBlocks).toBe(undo.measuredBlocks);

 d.nodes.table.columns[1].width.value=110;
 d.styles.body={...d.styles.body,lineHeightPt:21};
 d.nodes.table.rowIds.splice(20,0,d.nodes.table.rowIds.splice(100,1)[0]);
 const otherFace={...fakeRuntime,fontId:()=> 'a-different-font'};
 expect(await layoutBrowserPreview(d,otherFace,undefined,undefined,cache)).toEqual(await layoutBrowserPreview(d,otherFace));
},30000);

it('uses ordinary pagination for spans while measuring unchanged cells from this session',async()=>{
 const d=mergedDoc(82),cache=createBrowserLayoutCache(),original=structuredClone(d);
 const first=await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
 expect(first).toEqual(await layoutBrowserPreview(original,fakeRuntime));
 d.nodes.bt.children[0].text='แก้ค่ากลางตาราง';
 const edited=await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
 expect(edited).toEqual(await layoutBrowserPreview(d,fakeRuntime));
 expect(edited).not.toEqual(first);
 expect(await layoutBrowserPreview(original,fakeRuntime,undefined,undefined,cache)).toEqual(first);
 expect(cache.stats.replayedCuts).toBe(0);
 expect(cache.stats.reusedBlocks).toBeGreaterThan(0);
});

it('matches full geometry for shifted lines, replay, changed media, font, style and page size',async()=>{
 const d=thaiTable(),cache=createBrowserLayoutCache(),pt=(value:number)=>({value,unit:'pt'});
 const cell=d.nodes.row31c1;
 cell.childIds.push('pic','rule');
 d.nodes.pic={id:'pic',type:'image',props:{width:pt(45),height:pt(92),resourceId:'p',align:'center'}};
 d.nodes.rule={id:'rule',type:'line',props:{color:'123456',thickness:pt(1.5),spaceAfter:pt(2)}};
 d.nodes.row31c0t.children[0].text='หลายบรรทัดในช่องเดียว '.repeat(130);
 d.nodes.row31c2t.children[0].text='สินค้า '.repeat(300);
 d.nodes.row31c0.props.fillColor='DDFFEE';
 d.nodes.row16c0.childIds=[];
 d.nodes.row16c1.childIds=[];
 d.nodes.row16c2.childIds=[];
 const match=async(runtime=fakeRuntime)=>{
  const result=await layoutBrowserPreview(d,runtime,undefined,undefined,cache);
  // An empty spacing probe forces the general solver without changing the spacing.
  const reference=await layoutBrowserPreview(d,{...runtime,spacingProbe:{}});
  expect(await layoutBrowserPreview(d,runtime)).toEqual(reference);
  expect(result).toEqual(reference);
  return result;
 };
 const first=await match();
 expect(await match()).toEqual(first);
 expect(cache.stats.replayedCuts).toBeGreaterThan(0);
 d.nodes.pic.props.height=pt(110);
 d.nodes.rule.props.thickness=pt(3);
 await match();
 d.styles.body.lineHeightPt=19.375;
 d.book.page.orientation='landscape';
 const other={...fakeRuntime,fontId:()=> 'wider',async shape(text:string){
  const shaped=await fakeRuntime.shape(text);
  for(const glyph of shaped.glyphs)glyph.advancePt=6.75;
  return shaped;
 }};
 expect(await match(other)).not.toEqual(first);
 d.book.page.orientation='portrait';
 d.styles.body.lineHeightPt=18;
 d.nodes.pic.props.height=pt(92);
 d.nodes.rule.props.thickness=pt(1.5);
 expect(await match()).toEqual(first);
},30000);

function numberedTable(pages:number){
 const d=mergedDoc(),nodes=d.nodes,t=nodes.table;
 t.rowIds=[];t.props.headerRowCount=0;t.props.repeatHeaderRows=false;
 d.styles.body.lineHeightPt=90;
 const pt=(value:number)=>({value,unit:'pt'});
 // Three two-line rows fit on each page. Compact page fields are filled
 // only after the final page count is known.
 d.sections[0].footer={baseTextStyleId:'body',rootIds:['folio'],nodes:{
  folio:{id:'folio',type:'text-block',props:{textStyleId:'body',pageFieldLayout:'compact'},children:[
   {id:'current',type:'system-page-field',field:'current',width:pt(40)},
   {id:'slash',type:'text',text:' / '},
   {id:'total',type:'system-page-field',field:'total',width:pt(40)}
  ]}
 }};
 for(let row=0;row<pages*3;row++){
  const id='num'+row,cell=id+'c',block=id+'t';
  t.rowIds.push(id);
  nodes[id]={id,type:'table-row',props:{allowBreak:false},cellIds:[cell]};
  nodes[cell]={id:cell,type:'table-cell',props:{columnIndex:0},childIds:[block]};
  nodes[block]={...nodes.bt,id:block,children:[{id:block+'leaf',type:'text',text:'แถว '+row+'\nสินค้า'}]};
 }
 t.columns=t.columns.slice(0,1);
 return d;
}

for(const pages of [9,99])it('updates totals on every page after a page-three edit at '+pages+' pages',async()=>{
 const d=numberedTable(pages),cache=createBrowserLayoutCache();
 async function check(total:number){
  const draw=await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
  expect(draw.pages).toHaveLength(total);
  expect(draw).toEqual(await layoutBrowserPreview(d,fakeRuntime));
  for(const [index,page] of draw.pages.entries())
   expect(page.commands.some((c:any)=>c.text===(index+1)+' / '+total)).toBe(true);
  return draw;
 }
 const first=await check(pages);
 const leaf=d.nodes.num7t.children[0],original=leaf.text;
 expect(first.pages[2]!.commands.some((c:any)=>c.text?.includes('แถว 7'))).toBe(true);
 leaf.text='แก้ 7\nสินค้า';
 const edited=await check(pages);
 expect(edited).not.toEqual(first);
 leaf.text+='\nบรรทัดเพิ่ม\nอีกบรรทัด';
 await check(pages+1);
 leaf.text=original;
 expect(await check(pages)).toEqual(first);
},30000);

it('resumes cut arithmetic only after returning to a clean matching row boundary',async()=>{
 const d=numberedTable(12),cache=createBrowserLayoutCache();
 const run=()=>layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
 const first=await run();
 // Redistribute one line inside page three. Its neighbours regain the
 // original y at the next page, but the edited page must be planned anew.
 d.nodes.num6t.children[0].text+='\nเพิ่ม';
 d.nodes.num7t.children[0].text='สั้น';
 d.nodes.num22t.children[0].text='เนื้อหาใหม่\nท้ายตาราง';
 const before=cache.stats.replayedCuts;
 const changed=await run();
 expect(changed.pages).toHaveLength(first.pages.length);
 expect(changed).toEqual(await layoutBrowserPreview(d,fakeRuntime));
 expect(cache.stats.replayedCuts-before).toBeGreaterThan(5);
 expect(changed.pages[7]!.commands.some((c:any)=>c.text==='เนื้อหาใหม่')).toBe(true);
 d.nodes.num16t.children[0].text+='\nเพิ่ม\nเพิ่ม';
 expect(await run()).toEqual(await layoutBrowserPreview(d,fakeRuntime));
});

it('distinguishes a later line beyond blank rows from trailing padding',async()=>{
 const d=numberedTable(6),cache=createBrowserLayoutCache();
 // Keep authored empty rows at the page boundary and at the tail.
 for(const i of [3,4,5,6,16,17])d.nodes['num'+i+'c'].childIds=[];
 const compare=async()=>{
  const draw=await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
  const reference=await layoutBrowserPreview(d,{...fakeRuntime,spacingProbe:{}});
  expect(await layoutBrowserPreview(d,fakeRuntime)).toEqual(reference);
  expect(draw).toEqual(reference);
  return draw;
 };
 const first=await compare();
 d.nodes.num7c.childIds=[];
 d.nodes.num8c.childIds=[];
 await compare();
 d.nodes.num7c.childIds=['num7t'];
 d.nodes.num8c.childIds=['num8t'];
 expect(await compare()).toEqual(first);
 d.nodes.num7t.children[0].text='สูงเกินหน้า\n'.repeat(10);
 await expect(layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache)).rejects.toThrow('Protected row exceeds page');
});

it('keeps Thai runs, unequal columns, an image and a forced break identical through edit and undo',async()=>{
 const template=columnTemplate(95),cache=createBrowserLayoutCache();
 const {nodes,rootIds}=template.sections[0].source.fragment;
 nodes.br={id:'br',type:'page-break'};
 rootIds.splice(rootIds.indexOf('after'),0,'br');
 nodes.amount.children=[
  {id:'label',type:'text',text:'ยอดสุทธิ ',styleOverride:{bold:true}},
  {id:'total',type:'text',text:'เก้าอี้สีฟ้า'},
 ];
 const images={[imageId]:{width:32,height:16}};
 const check=async(t:typeof template)=>{
  const d=columnDocument(t),snapshot=structuredClone(d);
  const draw=await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache,images);
  expect(draw).toEqual(await layoutBrowserPreview(snapshot,fakeRuntime,undefined,undefined,undefined,images));
  expect(d).toEqual(snapshot);
  expect(draw.pages.length).toBeGreaterThan(2);
  expect(draw.pages.flatMap(p=>p.images??[])).toHaveLength(1);
  expect(draw.pages.at(-1)!.commands.some(c=>c.text==='After columns')).toBe(true);
  return draw;
 };
 const original=structuredClone(template),first=await check(template);
 nodes['line-5'].children[0].text='น้ำผึ้ง เก้าอี้ ค่าจัดส่ง '.repeat(28);
 nodes.amount.children[1].text='แก้ไขจำนวนชิ้น';
 const edited=await check(template);
 expect(edited).not.toEqual(first);
 expect(edited.pages.at(-1)!.commands.some(c=>c.text?.includes('แก้ไข'))).toBe(true);
 expect(await check(original)).toEqual(first);
 expect(cache.stats.reusedBlocks).toBeGreaterThan(0);
});

it('keeps only the adjacent table pages, stops early and regenerates a discarded page',async()=>{
 const d=plainTable();
 for(const id of Object.keys(d.nodes))if(id!=='table'&&!id.startsWith('row'))delete d.nodes[id];
 const signal=new AbortController().signal;
 const expected=await documentFlow(d,fakeRuntime);
 expect(expected.pages.length).toBeGreaterThan(4);
 for(const index of [0,1,3,0,expected.pages.length-1]){
  const result=await drawPageWindow(d,fakeRuntime,index,signal);
  expect(result?.more).toBe(index+2<expected.pages.length);
  const {pages}=result!.draw;
  expect(pages.length).toBe(Math.min(expected.pages.length,index+2));
  for(let i=0;i<pages.length;i++){
   if(i<index-1){expect(pages[i].commands).toEqual([]);expect(pages[i].borders).toBeUndefined();}
   else {
    const ink=({pageNumbering,countedPageNumber,...rest})=>rest;
    expect(ink(pages[i])).toEqual(ink(expected.pages[i]));
   }
  }
 }
 d.nodes.table.props.headerRowCount=1;
 expect(await drawPageWindow(d,fakeRuntime,1,signal)).toBeUndefined();
 await expect(drawPageWindow(d,fakeRuntime,1,AbortSignal.abort())).rejects.toThrow();
});

it('resumes from a partial row with absolute geometry and run order, including a short tail',async()=>{
 const d=plainTable(),signal=new AbortController().signal;
 for(const id of Object.keys(d.nodes))if(id!=='table'&&!id.startsWith('row'))delete d.nodes[id];
 d.nodes.row7c0t.children[0].text='หลายบรรทัด\n'.repeat(65)+'จบ';
 const reference=await documentFlow(d,fakeRuntime);
 let start;
 const ink=({pageNumbering,countedPageNumber,...rest})=>rest;
 for(let i=0;i<reference.pages.length;i++){
  const local=structuredClone(d);
  local.nodes.table.rowIds=local.nodes.table.rowIds.slice(start?.row??0);
  const part=await drawPageWindow(local,fakeRuntime,i,signal,{start,hasMore:false,last:i});
  expect(ink(part!.draw.pages[i])).toEqual(ink(reference.pages[i]));
  expect(part!.more).toBe(i+1<reference.pages.length);
  start=part!.cursors![0];
  if(part!.more)expect(start.page).toBe(i+1);
 }
 const tiny=structuredClone(d);
 tiny.nodes.table.rowIds.length=1;
 await expect(drawPageWindow(tiny,fakeRuntime,0,signal,{hasMore:true,last:0})).rejects.toBeDefined();
});


function openingDocument(){
 const d=plainTable();
 for(const id of Object.keys(d.nodes))if(id!=='table'&&!id.startsWith('row'))delete d.nodes[id];
 return d;
}

it.each([false,true])('continues the browser opening without revisiting measured rows (split=%s)',async split=>{
 const doc=openingDocument();
 if(split)doc.nodes.row7c0t.children[0].text='หลายบรรทัด\\n'.repeat(65)+'จบ';
 const full=await layoutBrowserPreview(doc,fakeRuntime);
 const signals=new AbortController();
 const waiting=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
 const steps:number[]=[],pages:unknown[]=[];
 const run=layoutBrowserOpening(doc,fakeRuntime,signals.signal,async(draw,step)=>{
  expect(draw.pages.length).toBe(step.closedPages);
  steps.push(step.measuredRows);
  pages.push(structuredClone(draw.pages.at(-1)));
  if(step.closedPages===1){waiting.resolve();await resume.promise;}
 });
 await Promise.race([waiting.promise,run]);
 expect(pages).toHaveLength(1);
 resume.resolve();
 expect(await run).toBe(2);
 const ink=({pageNumbering,countedPageNumber,...rest})=>rest;
 expect(pages.map(ink)).toEqual(full.pages.slice(0,2).map(ink));
 expect(steps[0]).toBeLessThan(180);
 expect(steps[1]).toBeGreaterThanOrEqual(steps[0]);
 expect(steps[1]).toBeLessThan(180);
});

it('does not guess an ending, resume after cancellation, or open an unsupported table',async()=>{
 const d=openingDocument(),controller=new AbortController();
 const never=()=>{throw Error('unexpected page');};
 d.nodes.table.props.repeatHeaderRows=true;
 expect(await layoutBrowserOpening(d,fakeRuntime,controller.signal,never)).toBeUndefined();
 d.nodes.table.props.repeatHeaderRows=false;
 const all=d.nodes.table.rowIds;
 d.nodes.table.rowIds=all.slice(0,1);
 expect(await layoutBrowserOpening(d,fakeRuntime,controller.signal,never)).toBe(0);
 d.nodes.table.rowIds=all;
 await expect(layoutBrowserOpening(d,fakeRuntime,controller.signal,(_,step)=>{
  expect(step.closedPages).toBe(1);
  controller.abort(new Error('closed during opening'));
 })).rejects.toThrow('closed during opening');
});
