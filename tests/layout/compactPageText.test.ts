import {it,expect} from 'vitest';
import {measurePageBand} from '../../src/layout/pageBands.js';
import {fillPageFields} from '../../src/layout/fillPageFields.js';
import {documentFlow} from '../../src/layout/documentFlow.js';
import {fakeRuntime} from '../helpers/document.js';
import {ownedTemplate,ownedRequest} from '../helpers/sectionOwnership.js';
import {validateTemplate} from '../../src/template/validateTemplate.js';
import {prepareGeneration} from '../../src/data/prepareGeneration.js';
import {composeDocument} from '../../src/composition/composeDocument.js';
const style:any={fontFamilyKey:'sarabun',fontWeight:'normal',fontSize:{value:12,unit:'pt'},lineHeightPt:20};
const node=():any=>({id:'a',type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body',textAlign:'center',pageFieldLayout:'compact'},children:[{id:'label',type:'text',text:'Page '},{id:'p',type:'system-page-field',field:'current',width:{value:24,unit:'pt'}},{id:'of',type:'text',text:' of '},{id:'t',type:'system-page-field',field:'total',width:{value:24,unit:'pt'}}]});
const band=(n=node()):any=>({baseTextStyleId:'body',rootIds:['a'],nodes:{a:n}});
const ok=(r:any)=>{expect(r.ok,JSON.stringify(r)).toBe(true);return r.value;};
async function draw(n=node(),width=200,current:number|null=100,visibility='show'){
 const m=await measurePageBand(band(n),{body:style},width,fakeRuntime,{});
 return {pages:[{commands:[],pageNumbering:{current,total:240,visibility}}],pageTexts:m.pageTexts.map(t=>({...t,pageIndex:0,sectionId:'s'}))} as any;
}
it('rejects final overflow and explicit multiline text without moving pagination',async()=>{
 await expect(fillPageFields(await draw(node(),30),fakeRuntime)).rejects.toThrow(/one reserved line/);
 const n=node();n.children[0].text='Page\n';await expect(fillPageFields(await draw(n),fakeRuntime)).rejects.toThrow(/one reserved line/);
 const narrow=node();narrow.children[1].width.value=1;await expect(fillPageFields(await draw(narrow),fakeRuntime)).rejects.toMatchObject({path:'children.p'});
});
it('hides number text and rejects current on excluded pages',async()=>{
 const d=await draw(node(),200,null,'hide');await fillPageFields(d,fakeRuntime);expect(d.pages[0].commands).toEqual([]);
 await expect(fillPageFields(await draw(node(),200,null),fakeRuntime)).rejects.toThrow(/excluded page/);
});
it('aligns to a column with ink overhang and retains links',async()=>{
 const n=node();delete n.props.pageFieldLayout;n.props.textAlign='right';n.children=[{id:'link',type:'link',text:'ABC',url:'https://example.com'}];
 const b=band(n);b.rootIds=['c'];b.nodes.c={id:'c',type:'columns',props:{gap:{value:10,unit:'pt'}},columns:[{weight:1,childIds:[]},{weight:1,childIds:['a']}]};
 const runtime={...fakeRuntime,async shape(t:string){const s=await fakeRuntime.shape(t);return {...s,inkLeftPt:-2,inkRightPt:20};}};
 const m=await measurePageBand(b,{body:style},210,runtime,{}),r=m.commands[0]!;
 expect(r.bounds.xPt).toBe(190);expect(r.links?.[0]?.link).toMatchObject({url:'https://example.com'});
});
it('round trips band options and keeps body geometry identical when numbers are hidden',async()=>{
 const t=ownedTemplate();t.nodeModelVersion=20;
 for(const s of t.sections){s.header.fragment={rootIds:['a'],nodes:{a:node()}};s.header.baseTextStyleId='body';}
 const make=()=>{const v=ok(validateTemplate(t));return ok(composeDocument(v,ok(prepareGeneration(v,ownedRequest(t)))));};
 const d=await documentFlow(make(),fakeRuntime);expect(d.pageTexts).toHaveLength(3);await fillPageFields(d,fakeRuntime);
 expect(d.pages.map(p=>p.commands.filter(r=>r.id.startsWith('system-page-text')).map(r=>r.text))).toEqual([['Page 1 of 3'],['Page 2 of 3'],['Page 3 of 3']]);
 t.sections[1].numbering={mode:'continue',visibility:'hide'};const hidden=await documentFlow(make(),fakeRuntime);await fillPageFields(hidden,fakeRuntime);
 expect(hidden.pages[1]!.commands.some(r=>r.id.startsWith('system-page-text'))).toBe(false);
 const body=(pages:any[])=>pages.map(p=>p.commands.filter((r:any)=>!r.id.startsWith('system-page')).map((r:any)=>r.bounds));expect(body(hidden.pages)).toEqual(body(d.pages));
});
it('rejects invalid options, ambiguous fixed alignment and use outside bands',()=>{
 for(const props of [{textAlign:'justify'},{pageFieldLayout:'auto'},{textAlign:'center',pageFieldLayout:undefined}]){
  const t=ownedTemplate();t.nodeModelVersion=20;const n=node();n.props={textStyleId:'body',...props};if(n.props.pageFieldLayout===undefined)delete n.props.pageFieldLayout;t.sections[0].header.fragment={rootIds:['a'],nodes:{a:n}};expect(validateTemplate(t).ok).toBe(false);
 }
 const t=ownedTemplate();t.nodeModelVersion=20;const n=node();delete n.props.pageFieldLayout;n.children=[{id:'label',type:'text',text:'text'}];const s=t.sections[0];s.source={kind:'authored',fragment:{rootIds:['a'],nodes:{a:n}}};expect(validateTemplate(t).ok).toBe(false);
});
it('counts pages by Section instance for compact and reserved-slot page fields',async()=>{
 const t=ownedTemplate();t.nodeModelVersion=20;
 const section=t.sections[0];
 section.numbering={mode:'restart',startAt:1};
 const compact=node(),slots=node();
 compact.children.at(-1).field='sectionTotal';
 slots.children=[{id:'slot-total',type:'system-page-field',field:'sectionTotal',width:{unit:'pt',value:24}}];
 slots.id='slot-block';slots.props={textStyleId:'body'};
 section.header.fragment={rootIds:['a','slot-block'],nodes:{a:compact,'slot-block':slots}};
 section.header.baseTextStyleId='body';
 t.sections=[section];
 const v=ok(validateTemplate(t)),q=ownedRequest(t);
 const original=q.sections[0];
 q.sections=[original,{...original,instanceKey:'new-bill'}];
 const resolved=ok(composeDocument(v,ok(prepareGeneration(v,q))));
 const flow=await documentFlow(resolved,fakeRuntime);
 expect(flow.pages).toHaveLength(2);
 await fillPageFields(flow,fakeRuntime);
 for(const page of flow.pages){
  expect(page.commands.filter(c=>c.id.startsWith('system-page-text')).map(c=>c.text)).toEqual(['Page 1 of 1']);
  expect(page.commands.filter(c=>/^system-page-\d+$/.test(c.id)).map(c=>c.text)).toEqual(['1']);
 }
});

it('keeps a compact page counter in a merged header cell when one Section overflows',async()=>{
 const t=ownedTemplate();
 const section=t.sections[0];
 t.sections=[section];
 section.numbering={mode:'restart',startAt:1};
 const pt=(value:number)=>({value,unit:'pt'});
 const counter=node();
 counter.props.textAlign='right';
 counter.children.at(-1).field='sectionTotal';
 const label=(id:string,text:string)=>({...node(),id,props:{textStyleId:'body'},children:[{id:id+'-text',type:'text',text}]});
 section.header.fragment={rootIds:['table'],nodes:{
  table:{id:'table',type:'table',props:{headerRowCount:0,repeatHeaderRows:false},columns:[{width:pt(150)},{width:pt(100)}],rowIds:['row1','row2']},
  row1:{id:'row1',type:'table-row',props:{allowBreak:false},cellIds:['port','pages']},
  row2:{id:'row2',type:'table-row',props:{allowBreak:false},cellIds:['delivery']},
  port:{id:'port',type:'table-cell',props:{columnIndex:0},childIds:['port-label']},
  delivery:{id:'delivery',type:'table-cell',props:{columnIndex:0},childIds:['delivery-label']},
  pages:{id:'pages',type:'table-cell',props:{columnIndex:1,rowSpan:2,padding:{top:pt(7),right:pt(9)}},childIds:['a']},
  'port-label':label('port-label','Port of Discharge'),
  'delivery-label':label('delivery-label','Place of delivery'),
  a:counter,
 }};
 const q=ownedRequest(t);
 q.sections=[{...q.sections[0],data:{title:Array.from({length:66},(_,i)=>'Cargo row '+(i+1)).join('\n')}},{...q.sections[0],instanceKey:'next-order'}];
 const v=ok(validateTemplate(t));
 const resolved=ok(composeDocument(v,ok(prepareGeneration(v,q))));
 const m=await measurePageBand(resolved.sections[0].header,resolved.styles,300,fakeRuntime,{});
 expect(m.pageTexts).toEqual([expect.objectContaining({xPt:154,yPt:7,widthPt:87})]);
 const flow=await documentFlow(resolved,fakeRuntime);
 await fillPageFields(flow,fakeRuntime);
 const runs=flow.pages.map(p=>p.commands.filter(c=>c.id.startsWith('system-page-text')));
 expect(runs.map(page=>page.map(c=>c.text))).toEqual([['Page 1 of 2'],['Page 2 of 2'],['Page 1 of 1']]);
 expect(runs[1]![0]!.bounds).toEqual(runs[0]![0]!.bounds);
 counter.props.textAlign='left';
 delete counter.props.pageFieldLayout;
 expect(validateTemplate(t)).toMatchObject({ok:false,issues:[expect.objectContaining({path:'sections[0].header.nodes.a.children'})]});
});
