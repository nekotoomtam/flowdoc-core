import {it,expect} from 'vitest';
import {assemblyTemplate} from '../helpers/assembly.js';
import {fakeRuntime} from '../helpers/document.js';
import {documentFlow} from '../../src/layout/documentFlow.js';
import {validateTemplate,prepareGeneration,composeDocument,createDocxEngine} from '../../src/index.js';
import {fonts,noImages,staged} from '../docx/helpers.js';
import JSZip from 'jszip';

function fixture(){
 const t=assemblyTemplate();t.sections=t.sections.slice(0,1);
 const s=t.sections[0];
 const pt=(value:number)=>({value,unit:'pt'});
 s.source.fragment.nodes.text.children=[{id:'body-run',type:'text',text:Array(60).fill('BODY').join('\n')}];
 for(const kind of ['header','footer']){
  s[kind]={baseTextStyleId:'body',inputSchema:{type:'object',fields:{}},fragment:{rootIds:['table'],nodes:{
   table:{id:'table',type:'table',props:{headerRowCount:0,repeatHeaderRows:false},columns:[{width:pt(240)},{width:pt(70)}],rowIds:['first','last']},
   first:{id:'first',type:'table-row',props:{allowBreak:false},cellIds:['merged','right']},
   last:{id:'last',type:'table-row',props:{allowBreak:false},cellIds:['other']},
   merged:{id:'merged',type:'table-cell',props:{columnIndex:0,rowSpan:2,fillColor:'E3F2FD'},childIds:['label']},
   right:{id:'right',type:'table-cell',props:{columnIndex:1},childIds:[]},
   other:{id:'other',type:'table-cell',props:{columnIndex:1},childIds:[]},
   label:{id:'label',type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:'prefix',type:'text',text:kind+' '},{id:'name',type:'field-ref',scope:'section',key:'name'}]}
  }}};
 }
 return t;
}

function take<T>(result:{ok:true;value:T}|{ok:false;issues:unknown}):T{
 if(!result.ok)throw Error(JSON.stringify(result.issues));return result.value;
}
it('places fixed and content-sizing Frames in page band cells from one definition',async()=>{
 const t=fixture(),n=t.sections[0].header.fragment.nodes;
 const pt=(value:number)=>({value,unit:'pt'});
 n.right.childIds=['checkbox'];
 n.checkbox={id:'checkbox',type:'frame',props:{width:pt(21),height:pt(15)},childIds:[]};
 n.merged.childIds=['recipient'];
 n.recipient={id:'recipient',type:'frame',props:{minHeight:pt(36),padding:{left:pt(4)}},childIds:['label']};
 const validated=take(validateTemplate(t));
 function bound(name:string){
  return take(composeDocument(validated,take(prepareGeneration(validated,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill',data:{name}}]}))));
 }
 const extent=(borders:NonNullable<Awaited<ReturnType<typeof documentFlow>>['pages'][number]['borders']>,id:string)=>{
  const edges=borders.filter(edge=>edge.nodeId.endsWith('~'+id));
  expect(edges).toHaveLength(4);
  return [
   Math.max(...edges.map(edge=>edge.x2Pt))-Math.min(...edges.map(edge=>edge.x1Pt))+edges[0]!.widthPt,
   Math.max(...edges.map(edge=>edge.y2Pt))-Math.min(...edges.map(edge=>edge.y1Pt))+edges[0]!.widthPt,
  ].map(value=>Number(value.toFixed(6)));
 };
 const short=bound('A');
 const [small]=(await documentFlow(short,fakeRuntime)).pages;
 const [large]=(await documentFlow(bound('RECIPIENT '.repeat(31)),fakeRuntime)).pages;
 expect(extent(small!.borders!,'checkbox')).toEqual([21,15]);
 expect(extent(large!.borders!,'checkbox')).toEqual([21,15]);
 expect(extent(small!.borders!,'recipient')[1]).toBe(36);
 expect(extent(large!.borders!,'recipient')[1]).toBeGreaterThan(36);
 const engine=take(await createDocxEngine(fonts())),sink=staged();
 take(await engine.generateDocxTo(short,noImages,sink.output,{textLayout:'native'}));
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks));
 const header=await zip.file('word/header1.xml')!.async('string');
 expect(header.match(/<w:tbl>/g)).toHaveLength(3);
 expect(header).toContain('<w:trHeight w:val="280" w:hRule="exact"/>');
 expect(header).toContain('<w:trHeight w:val="700" w:hRule="atLeast"/>');
 expect([...header.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map(match=>match[1]).join('')).toBe('header A');
 n.checkbox.props.height=undefined;
 expect(validateTemplate(t).ok).toBe(false);
});
it('places Frames directly in band Columns and advances past the tallest column',async()=>{
 const t=fixture(),s=t.sections[0],f=s.header.fragment;
 const pt=(value:number)=>({value,unit:'pt'});
 delete s.footer;
 f.rootIds=['columns','after'];
 f.nodes={
  columns:{id:'columns',type:'columns',props:{gap:pt(10)},columns:[
   {weight:2,childIds:['recipient']},{weight:1,childIds:['checkbox','conditions']},
  ]},
  recipient:{id:'recipient',type:'frame',props:{minHeight:pt(36)},childIds:['label']},
  checkbox:{id:'checkbox',type:'frame',props:{width:pt(21),height:pt(15)},childIds:[]},
  label:f.nodes.label,
  conditions:{id:'conditions',type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:'conditions-text',type:'text',text:'Terms'}]},
  after:{id:'after',type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:'after-text',type:'text',text:'After columns'}]},
 };
 const v=take(validateTemplate(t));
 const compose=(name:string)=>take(composeDocument(v,take(prepareGeneration(v,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill',data:{name}}]}))));
 const short=compose('A');
 const small=(await documentFlow(short,fakeRuntime)).pages[0]!;
 const large=(await documentFlow(compose('RECIPIENT '.repeat(26)),fakeRuntime)).pages[0]!;
 const edges=(page:typeof small,id:string)=>page.borders!.filter(line=>line.nodeId.endsWith('~'+id));
 const ink=(page:typeof small,text:string)=>page.commands.find(run=>run.text===text)!.bounds;
 expect(edges(small,'checkbox')).toHaveLength(4);
 expect(edges(large,'checkbox')).toEqual(edges(small,'checkbox'));
 expect(edges(small,'recipient')).toHaveLength(4);
 const bottom=(page:typeof small)=>Math.max(...edges(page,'recipient').map(edge=>edge.y2Pt));
 expect(bottom(large)).toBeGreaterThan(bottom(small));
 expect(ink(large,'Terms')).toEqual(ink(small,'Terms'));
 expect(ink(large,'After columns').yPt).toBeGreaterThan(ink(small,'After columns').yPt);
 expect(ink(large,'After columns').yPt).toBeGreaterThan(bottom(large));
 const engine=take(await createDocxEngine(fonts())),sink=staged();
 take(await engine.generateDocxTo(short,noImages,sink.output,{textLayout:'native'}));
 const header=await (await JSZip.loadAsync(Buffer.concat(sink.chunks))).file('word/header1.xml')!.async('string');
 expect(header.match(/<w:tbl>/g)).toHaveLength(3);
 expect(header).toContain('<w:trHeight w:val="280" w:hRule="exact"/>');
 expect(header).toContain('<w:trHeight w:val="700" w:hRule="atLeast"/>');
 expect(header).toContain('Terms');
 f.rootIds=['recipient','columns','after'];
 f.nodes.columns.columns[0].childIds=[];
 expect(validateTemplate(t).ok).toBe(false);
});
it('extends the first body table column rules to the repeated footer without adding flow content',async()=>{
 const t=fixture(),s=t.sections[0],f=s.source.fragment;
 const width={unit:'pt',value:150};
 f.rootIds=['cargo'];
 f.nodes={cargo:{id:'cargo',type:'table',props:{headerRowCount:0,repeatHeaderRows:false,extendVerticalBordersToBodyEnd:true},
  columns:[{width},{width}],rowIds:['row']},row:{id:'row',type:'table-row',props:{allowBreak:false},cellIds:['a','b']},
  a:{id:'a',type:'table-cell',props:{},childIds:[]},b:{id:'b',type:'table-cell',props:{},childIds:[]}};
 const v=take(validateTemplate(t));
 const d=take(composeDocument(v,take(prepareGeneration(v,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill',data:{name:'A'}}]}))));
 const [page]= (await documentFlow(d,fakeRuntime)).pages;
 const line=page!.borders!.find(b=>b.nodeId.endsWith('cargo')&&b.x1Pt===b.x2Pt&&b.y2Pt-b.y1Pt>400)!;
 expect(line).toBeDefined();
 const engine=take(await createDocxEngine(fonts())),sink=staged();
 take(await engine.generateDocxTo(d,noImages,sink.output,{textLayout:'native'}));
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks));
 const footer=await zip.file('word/footer1.xml')!.async('string');
 expect(footer).toMatch(/<wp:anchor[^>]*behindDoc="1"[^>]*layoutInCell="0"/);
 expect(footer).toContain('<wp:wrapNone/>');
 expect(footer).toContain('FlowDoc column continuation');
 const body=await zip.file('word/document.xml')!.async('string');
 expect(body.match(/<w:tr>/g)).toHaveLength(1);
 const withoutFooter=structuredClone(t);
 delete withoutFooter.sections[0].footer;
 const unsupported=take(validateTemplate(withoutFooter));
 const input=take(prepareGeneration(unsupported,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill',data:{name:'A'}}]}));
 const rejected=composeDocument(unsupported,input);
 expect(rejected.ok).toBe(false);
 if(!rejected.ok)expect(rejected.issues[0]?.message).toContain('repeating table footer');
});
it('repeats merged header and footer tables with each Section use and reserves their body space',async()=>{
 const template=fixture(),v=take(validateTemplate(template));
 const sections=['Alpha','Beta'].map((name,i)=>({sectionKey:'A',instanceKey:'bill-'+i,data:{name}}));
 const d=take(composeDocument(v,take(prepareGeneration(v,{docKey:template.docKey,sections}))));
 const {pages}=await documentFlow(d,fakeRuntime);
 expect(pages.length).toBeGreaterThan(2);
 for(const p of pages){
  const name=p.sectionId==='instance-bill-0'?'Alpha':'Beta';
  const header=p.commands.find(c=>c.text==='header '+name)!;
  const footer=p.commands.find(c=>c.text==='footer '+name)!;
  expect(header.bounds.yPt).toBeLessThan(footer.bounds.yPt);
  expect(p.commands.filter(c=>c.text==='BODY').every(c=>c.bounds.yPt>header.bounds.yPt&&c.bounds.yPt+c.bounds.heightPt<footer.bounds.yPt)).toBe(true);
  expect(p.fills?.length).toBe(2);
 }
});
it('still rejects Area and page-break anywhere inside a page band',()=>{
 for(const type of ['area','page-break']){
  const t=fixture(),f=t.sections[0].header.fragment;
  f.rootIds.push('extra');f.nodes.extra={id:'extra',type,props:{areaId:'x'}};
  expect(validateTemplate(t).ok).toBe(false);
 }
});

it('emits editable native tables including merged cells in both DOCX page bands',async()=>{
 const t=fixture();
 t.sections[0].bodySideBorders=true;
 for(const kind of ['header','footer'])t.sections[0][kind].fragment.nodes.label.children.shift();
 const v=take(validateTemplate(t));
 const d=take(composeDocument(v,take(prepareGeneration(v,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill-0',data:{name:'A'}}]}))));
 const e=take(await createDocxEngine(fonts())),sink=staged();
 const receipt=take(await e.generateDocxTo(d,noImages,sink.output,{textLayout:'native'}));
 const [footerSpace]=receipt.adaptations.filter((item:any)=>item.kind==='native-visible-footer-space') as any[];
 expect(footerSpace).toBeDefined();
 expect(footerSpace.capacityByPageType.first.bottomTwips).toBe(footerSpace.capacityByPageType.continuation.bottomTwips);
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks));
 const document=await zip.file('word/document.xml')!.async('string');
 expect(document).toMatch(/<w:pgBorders[^>]*w:offsetFrom="text"[^>]*>.*<w:left [^>]*w:val="single"/);
 for(const band of ['header','footer']){
  const files=Object.keys(zip.files).filter(name=>name.startsWith('word/'+band)&&name.endsWith('.xml'));
  expect(files).toHaveLength(2);
  for(const file of files){
   const xml=await zip.file(file)!.async('string');
   expect(xml).toContain('<w:tbl>');
   expect(xml).toContain('<w:vMerge w:val="restart"');
   expect(xml).toContain('>A</w:t>');
  }
 }
});
it('rejects bands that consume the available body instead of clipping or repeating empty pages',async()=>{
 const t=fixture(),s=t.sections[0],v1={unit:'pt',value:390};
 s.header.sizing={mode:'fixed',height:v1};s.footer.sizing={mode:'fixed',height:v1};
 const v=take(validateTemplate(t)),d=take(composeDocument(v,take(prepareGeneration(v,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill-0',data:{name:'Alpha'}}]}))));
 await expect(documentFlow(d,fakeRuntime)).rejects.toThrow('Page bands leave no body space');
});
it('draws opt-in body sides through the reserved space between the bands on every page',async()=>{
 const t=fixture();
 t.sections[0].bodySideBorders=true;
 const v=take(validateTemplate(t)),d=take(composeDocument(v,take(prepareGeneration(v,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill-0',data:{name:'Alpha'}}]}))));
 const draw=await documentFlow(d,fakeRuntime);
 expect(draw.pages.length).toBeGreaterThan(1);
 for(const page of draw.pages){
  const sides=page.borders!.filter(b=>b.nodeId===page.sectionId);
  expect(sides).toHaveLength(2);
  expect(sides.every(b=>b.x1Pt===b.x2Pt&&b.y1Pt<b.y2Pt)).toBe(true);
  expect(sides[0]!.y1Pt).toBeLessThan(sides[0]!.y2Pt-300);
 }
});
it.each([['portrait',612,792],['landscape',792,612]])('uses Letter dimensions in layout and native DOCX for %s',async(orientation,width,height)=>{
 const t=fixture(),s=t.sections[0],page=t.pageLayouts[s.pageLayoutId??t.book.defaultPageLayoutId].page;
 page.size='Letter';page.orientation=orientation;
 for(const band of ['header','footer'])s[band].fragment.nodes.label.children.shift();
 const v=take(validateTemplate(t)),d=take(composeDocument(v,take(prepareGeneration(v,{docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill-0',data:{name:'A'}}]}))));
 const draw=await documentFlow(d,fakeRuntime);
 expect(draw.pages.every(p=>p.widthPt===width&&p.heightPt===height)).toBe(true);
 const e=take(await createDocxEngine(fonts())),sink=staged();
 take(await e.generateDocxTo(d,noImages,sink.output,{textLayout:'native'}));
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks)),xml=await zip.file('word/document.xml')!.async('string');
 expect(xml).toContain(`<w:pgSz w:w="${width*20}" w:h="${height*20}" w:orient="${orientation}"/>`);
});

it('outlines band-cell text and places selected footer roots on each Section first page',async()=>{
 const t=fixture(),s=t.sections[0];
 s.header.fragment.nodes.label.props.outline=true;
 s.header.fragment.nodes.merged.props.padding={top:{unit:'pt',value:13},bottom:{unit:'pt',value:4}};
 s.header.fragment.nodes.label.children[0].text='H ';
 const footer=s.footer;
 footer.fragment.nodes.label.children[0].text='F ';
 footer.fragment.rootIds.unshift('say');
 footer.fragment.nodes.say={id:'say',type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:'say-prefix',type:'text',text:'SAY '},{id:'say-name',type:'field-ref',scope:'section',key:'name'}]};
 footer.firstPageOnly=['missing'];
 expect(validateTemplate(t).ok).toBe(false);
 footer.firstPageOnly=['say'];
 const v=take(validateTemplate(t));
 const sections=['A','B'].map((name,i)=>({sectionKey:'A',instanceKey:'bill-'+i,data:{name}}));
 const d=take(composeDocument(v,take(prepareGeneration(v,{docKey:t.docKey,sections}))));
 const {pages}=await documentFlow(d,fakeRuntime);
 for(const [i,name] of ['A','B'].entries()){
  const bill=pages.filter(p=>p.sectionId==='instance-bill-'+i);
  expect(bill.length).toBeGreaterThan(1);
  expect(bill[0]!.commands.find(c=>c.text==='SAY '+name)!.bounds.yPt).toBeLessThan(bill[0]!.commands.find(c=>c.text==='F '+name)!.bounds.yPt);
  expect(bill.slice(1).every(p=>!p.commands.some(c=>c.text.startsWith('SAY ')))).toBe(true);
  expect(bill.every(p=>p.borders!.filter(b=>b.nodeId.endsWith('band-header~label')).length===4)).toBe(true);
 }
 const engine=take(await createDocxEngine(fonts())),sink=staged();
 const receipt=take(await engine.generateDocxTo(d,noImages,sink.output,{textLayout:'native'}));
 const headersPolicy=receipt.adaptations.filter((item:any)=>item.kind==='native-visible-header-space');
 const footersPolicy=receipt.adaptations.filter((item:any)=>item.kind==='native-visible-footer-space') as any[];
 expect(headersPolicy).toHaveLength(2);
 expect(footersPolicy).toHaveLength(2);
 for(const item of footersPolicy)
  expect(item.capacityByPageType.first.bottomTwips).toBeGreaterThan(item.capacityByPageType.continuation.bottomTwips);
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks));
 const readBands=async (kind:string)=>Promise.all(Object.keys(zip.files).filter(file=>file.startsWith('word/'+kind)&&file.endsWith('.xml')).map(file=>zip.file(file)!.async('string')));
 const headers=await readBands('header'),footers=await readBands('footer');
 expect(headers).toHaveLength(4);
 expect(headers.every(xml=>xml.includes('<w:pBdr>'))).toBe(true);
 expect(headers.every(xml=>xml.includes('w:before="260"')&&xml.includes('w:after="80"'))).toBe(true);
 expect(footers).toHaveLength(4);
 expect(footers.filter(xml=>xml.includes('>SAY </w:t>'))).toHaveLength(2);
});

it('reserves footer cells but only paints the signed image on the final page of each section',async()=>{
 const t=fixture(),s=t.sections[0],f=s.footer;
 t.globalSchema.fields.photo={type:'image',default:'11111111-1111-4111-8111-111111111111'};
 const nodes=f.fragment.nodes,dim={unit:'pt',value:20};
 nodes.right.childIds=['signed'];
 nodes.signed={id:'signed',type:'image',props:{source:{scope:'global',key:'photo'},width:dim,height:dim,align:'center'}};
 for(const invalid of [['label'],['missing'],['signed','signed']]){
  f.finalImageIds=invalid;
  expect(validateTemplate(t).ok).toBe(false);
 }
 f.finalImageIds=['signed'];
 const v=take(validateTemplate(t));
 const request={docKey:t.docKey,sections:['one','two'].map(instanceKey=>({instanceKey,sectionKey:'A',data:{name:'sample'}}))};
 const d=take(composeDocument(v,take(prepareGeneration(v,request))));
 const {pages}=await documentFlow(d,fakeRuntime,{'11111111-1111-4111-8111-111111111111':{width:100,height:100}});
 expect(pages.length).toBeGreaterThan(2);
 expect(pages.flatMap(p=>p.images??[])).toHaveLength(2);
 pages.forEach((p,i)=>expect(p.images?.length??0).toBe(pages[i+1]?.sectionId===p.sectionId?0:1));
});

it('keeps the band grid but shows nested text only on the selected page',async()=>{
 const t=fixture(),s=t.sections[0];
 Object.assign(s.footer,{lastNodeIds:['label']});
 Object.assign(s.header,{firstNodeIds:['label']});
 const validated=take(validateTemplate(t));
 const doc=take(composeDocument(validated,take(prepareGeneration(validated,{
  docKey:t.docKey,sections:[{sectionKey:'A',instanceKey:'bill',data:{name:'TEST'}}]}))));
 const {pages}=await documentFlow(doc,fakeRuntime);
 expect(pages.length).toBeGreaterThan(1);
 for(const [i,p] of pages.entries()){
  for(const [part,visible] of [['header',i===0],['footer',i===pages.length-1]] as const)
   expect(p.commands.some(run=>run.nodeId.endsWith('band-'+part+'~label'))).toBe(visible);
 }
 Object.assign(s.footer,{firstNodeIds:['label']});
 expect(validateTemplate(t).ok).toBe(false);
});
