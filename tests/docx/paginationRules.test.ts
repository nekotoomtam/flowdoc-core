import {sectionUse,defaultUses} from '../helpers/sectionUses.js';
import {describe,it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import JSZip from 'jszip';
import * as api from '../../src/index.js';
import {fonts,staged,noImages} from './helpers.js';
import {bandTemplate} from '../helpers/bands.js';
import {document} from '../helpers/document.js';
const fixture=(name:string,kind:string)=>JSON.parse(readFileSync(`tests/fixtures/docx-pagination-rules/${name}-${kind}.json`,'utf8'));
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const bytes=deflateSync(Buffer.from([45,90,180])),ref={key:'rgb',byteLength:bytes.length,sha256:sha(bytes)};
const provider:api.PdfImageProvider={contract:api.PDF_STREAM_CONTRACT,images:{'20000000-0000-4000-8000-000000000001':{kind:'rgb-deflate',width:1,height:1,content:ref}},async *open(){yield bytes;}};
function compose(t:any,q:any){const v=api.validateTemplate(t);if(!v.ok)throw Error(JSON.stringify(v));const p=api.prepareGeneration(v.value,q);if(!p.ok)throw Error(JSON.stringify(p));const d=api.composeDocument(v.value,p.value);if(!d.ok)throw Error(JSON.stringify(d));return d.value;}
const freeze=(x:any):any=>{if(x&&typeof x==='object'){for(const v of Object.values(x))freeze(v);Object.freeze(x);}return x;};
async function exported(d:api.ResolvedDocument){freeze(d);const before=JSON.stringify(d),e=await api.createDocxEngine(fonts());if(!e.ok)throw Error(JSON.stringify(e));const s=staged(),r=await e.value.generateDocxTo(d,provider,s.output);if(!r.ok)throw Error(JSON.stringify(r));expect(JSON.stringify(d)).toBe(before);const zip=await JSZip.loadAsync(Buffer.concat(s.chunks));return {zip,xml:await zip.file('word/document.xml')!.async('string')};}
function paragraphs(xml:string){return [...xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map(m=>({xml:m[0],text:[...m[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map(x=>x[1]).join('')}));}
const flag=(p:{xml:string})=>p.xml.includes('<w:widowControl w:val="false"/>');
const count=(xml:string)=>(xml.match(/<w:widowControl w:val="false"\/>/g)??[]).length;
describe('ordinary text before images remains pageable',()=>{
 it.each([['body',17],['body',180],['cell',17],['cell',180]] as const)('does not keep a %s list of %i lines with its following image',async(location,lines)=>{
  const t=fixture(location==='body'?'W':'R','template'),q=fixture(location==='body'?'W':'R','request');
  const text=Array.from({length:lines},(_,i)=>`ITEM${i} เนื้อหารายการ`).join('\n');
  if(location==='body')t.sections.at(-1).source.fragment.nodes['w-tail'].children[0].text=text;
  else {
   t.globalSchema.fields.photo={type:'image',required:true};q.data.photo='20000000-0000-4000-8000-000000000001';
   const f=t.sections[1].source.fragment,c=f.nodes.rc;f.nodes[c.childIds[0]].children[0].text=text;
   f.nodes.pic={id:'pic',type:'image',props:{source:{scope:'global',key:'photo'},width:{unit:'pt',value:10},height:{unit:'pt',value:10}}};c.childIds.push('pic');
  }
  const {xml}=await exported(compose(t,q)),p=paragraphs(xml).filter(p=>p.text.includes('ITEM'));
  expect(p).toHaveLength(1);expect((p[0]!.xml.match(/<w:br\/>/g)??[])).toHaveLength(lines-1);
  expect(p[0]!.xml).toContain('<w:keepLines w:val="false"/>');expect(p[0]!.xml).toContain('<w:keepNext w:val="false"/>');
  expect(xml).toContain('w:drawing');if(location==='cell')expect(xml).toContain('<w:cantSplit w:val="off"/>');
 });
 it('does not reject a multi-page paragraph before an image merely because no authored final tail exists',async()=>{
  const t=fixture('W','template');t.sections.at(-1).source.fragment.nodes['w-tail'].children[0].text='LONG '.repeat(1200);
  const {xml}=await exported(compose(t,fixture('W','request')));expect(paragraphs(xml).find(p=>p.text.startsWith('LONG'))!.xml).toContain('<w:keepLines w:val="false"/>');
 });
});
describe('C ordinary-paragraph widow policy independent of break emission',()=>{
 it.each([['W',10],['R',3]] as const)('marks only whole ordinary %s fragments',async(name,expected)=>{const {xml}=await exported(compose(fixture(name,'template'),fixture(name,'request')));expect(count(xml)).toBe(expected);expect(xml).not.toContain('w:pageBreakBefore');});
 it('preserves heading/table, generated image paragraphs and fixed spacers while the preceding text flows',async()=>{const {xml}=await exported(compose(fixture('W','template'),fixture('W','request')));const ps=paragraphs(xml);for(const text of ['HEAD','w-protected HEADER','W PROTECTED','w-protected CELL']){const p=ps.find(p=>p.text===text);expect(p,text).toBeDefined();expect(flag(p!)).toBe(false);}for(const p of ps.filter(p=>p.xml.includes('w:drawing')||p.xml.includes('w:lineRule="exact"')))expect(flag(p)).toBe(false);expect(flag(ps.find(p=>p.text==='TAIL')!)).toBe(true);expect(xml).toContain('<w:keepNext/>');expect(xml).toContain('<w:keepLines/>');});
 it('keeps a long ordinary paragraph intact in source order without inventing a protected final tail',async()=>{const t=fixture('W','template'),f=t.sections.at(-1).source.fragment;f.nodes['w-tail'].children[0].text='PREFIX '.repeat(80)+'\nTAIL';const {xml}=await exported(compose(t,fixture('W','request')));const ps=paragraphs(xml).filter(p=>p.text.startsWith('PREFIX')||p.text==='TAIL');expect(ps).toHaveLength(1);expect(ps[0]!.text.endsWith('TAIL')).toBe(true);expect(flag(ps[0]!)).toBe(true);});
 it.each(['header','nonbreaking','merged'])('leaves %s cells untouched',async mode=>{const t=fixture('R','template'),f=t.sections[1].source.fragment;if(mode==='header'){f.nodes['r-table'].props.headerRowCount=1;f.nodes['r-table'].props.repeatHeaderRows=true;}if(mode==='nonbreaking')f.nodes.rr.props.allowBreak=false;if(mode==='merged'){f.nodes.rr.cellIds=['rc'];f.nodes.rc.props.colSpan=2;delete f.nodes.rd;delete f.nodes.rdtext;}const {xml}=await exported(compose(t,fixture('R','request')));expect(count(xml)).toBe(1);});
 it('does not change header/footer or compact native page fields',async()=>{const t=bandTemplate();t.sections=[t.sections[0]];t.areaFormats={};const foot=t.sections[0].footer.fragment.nodes.title;foot.props.pageFieldLayout='compact';foot.children.push({id:'current',type:'system-page-field',field:'current',width:{value:36,unit:'pt'}});const d=compose(t,{docKey:t.docKey,data:{projectName:'BODY'},sections:defaultUses(t).map((u:any)=>u.sectionKey==='intro'?{...u,header:{projectName:'HEAD'},footer:{projectName:'PAGE'}}:u)}),{zip,xml}=await exported(d);expect(count(xml)).toBe(1);for(const name of Object.keys(zip.files).filter(n=>/^word\/(?:header|footer)\d+\.xml$/.test(n)))expect(await zip.file(name)!.async('string')).not.toContain('w:widowControl');});
 it('coalesces Section-edge breaks while ordinary widow policy is active',async()=>{const d:any=document('BODY');for(const id of ['b1','b2','b3','b4']){d.nodes[id]={id,type:'page-break'};d.sourceMap[id]={origin:'authored',sectionId:'instance-main',sourceId:id};}d.rootIds=['b1','b2','t','b3','b4'];d.sections[0].rootIds=d.rootIds;const {xml}=await exported(d);expect((xml.match(/<w:br w:type="page"\/>/g)??[]).length).toBe(0);expect(count(xml)).toBe(1);expect(xml).not.toContain('w:pageBreakBefore');});
 it.each([false,true])('protects a required group start with an explicit member (empty %s)',async empty=>{const d:any=compose(fixture('R','template'),fixture('R','request')),table:any=Object.values(d.nodes).find((n:any)=>n.type==='table'),rid=table.rowIds[0],row=d.nodes[rid],sid=d.sourceMap[table.id].sectionId;for(const [i,cid] of row.cellIds.entries())d.nodes[d.nodes[cid].childIds[0]].children[0].text=i?'END':'ROW';d.nodes.gp={id:'gp',type:'table-row',props:{allowBreak:true},cellIds:['gc']};d.nodes.gc={id:'gc',type:'table-cell',props:{columnIndex:0,colSpan:2},childIds:['gt']};d.nodes.gt={id:'gt',type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:'gl',type:'text',text:'GROUP'}]};for(const id of ['gp','gc','gt','gl'])d.sourceMap[id]={origin:'authored',sectionId:sid,sourceId:id};for(const [ri,root] of ['gp',rid].entries()){const pending=[root];while(pending.length){const id=pending.pop()!,n=d.nodes[id];delete d.sourceMap[id].repeatId;Object.assign(d.sourceMap[id],{groupId:'required',groupIndex:0,...(ri?{itemIndex:0}:{})});if(n?.type==='table-row')pending.push(...n.cellIds);else if(n?.type==='table-cell')pending.push(...n.childIds);else if(n?.type==='text-block')pending.push(...n.children.map((c:any)=>c.id));}}table.rowIds=['gp',rid];table.rowGroups=[{groupId:'required',groupIndex:0,rowIds:['gp',rid],prefixRowIds:['gp'],firstMemberRowId:rid,empty,keepStart:true}];
  if(empty){
   delete d.sourceMap[rid].itemIndex;
   for(const cid of row.cellIds){
    const cell=d.nodes[cid];
    delete d.sourceMap[cid].itemIndex;
    for(const id of cell.childIds){
     for(const part of d.nodes[id].children)delete d.sourceMap[part.id];
     delete d.sourceMap[id];delete d.nodes[id];
    }
    cell.childIds=[];
   }
  }
  const {xml}=await exported(d);
  if(empty)expect(xml).toContain('<w:keepNext');
  else expect(count(xml)).toBe(1);
 });
});


const pt=(value:number)=>({value,unit:'pt'});
function breaktemplate():any{return {schemaVersion:1,nodeModelVersion:20,templateId:'pagination',docKey:'pagination',version:1,name:'Pagination',book:{contentSlot:'body',defaultPageLayoutId:'normal'},pageLayouts:{normal:{page:{size:'A4',orientation:'portrait',margin:{top:pt(36),right:pt(36),bottom:pt(36),left:pt(36)}}}},styles:{body:{fontFamilyKey:'sarabun',fontWeight:'normal',fontSize:pt(12),lineHeightPt:18}},globalSchema:{type:'object',fields:{}},areaFormats:{},examples:[],sections:[]};}
function breaksection(t:any,k:number,roots:string[],blank=false){const nodes:any={};for(const id of roots){if(id.startsWith('br'))nodes[id]={id,type:'page-break'};else nodes[id]={id,type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:id+'-leaf',type:'text',text:id}]};}const s={id:'40000000-0000-4000-8000-'+String(k).padStart(12,'0'),sectionKey:'section'+k,label:'Section'+k,nameBase:'Section'+k,inputSchema:{type:'object',fields:{}},source:blank?{kind:'blank'}:{kind:'authored',repeats:[],fragment:{rootIds:roots,nodes}}};t.sections.push(s);return s;}
function breakcompose(t:any){const v=api.validateTemplate(t);if(!v.ok)throw Error(JSON.stringify(v));const p=api.prepareGeneration(v.value,{docKey:t.docKey,data:{},sections:defaultUses(t)});if(!p.ok)throw Error(JSON.stringify(p));const d=api.composeDocument(v.value,p.value);if(!d.ok)throw Error(JSON.stringify(d));return d.value;}
function breakfreeze(x:any):any{if(x&&typeof x==='object'){for(const v of Object.values(x))breakfreeze(v);Object.freeze(x);}return x;}
async function breakexported(t:any){const d=breakfreeze(breakcompose(t)),before=JSON.stringify(d),engine=await api.createDocxEngine(fonts());if(!engine.ok)throw Error(JSON.stringify(engine));const sink=staged(),result=await engine.value.generateDocxTo(d,noImages,sink.output);if(!result.ok)throw Error(JSON.stringify(result));expect(JSON.stringify(d)).toBe(before);const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks)),xml=await zip.file('word/document.xml')!.async('string');expect(xml).not.toContain('w:pageBreakBefore');return {xml,result:result.value};}
const breaks=(xml:string)=>(xml.match(/<w:br w:type="page"\/>/g)??[]).length;

describe('DOCX B1 source-only Section break requests',()=>{
 it('keeps no-break paragraphs and one retained interior native break',async()=>{const t=breaktemplate();breaksection(t,1,['A','br1','B']);const {xml}=await breakexported(t);expect(breaks(xml)).toBe(1);expect(xml).toContain('>A</w:t>');expect(xml).toContain('>B</w:t>');expect(xml).toContain('w:line="20"');});
 it('drops leading/trailing requests and coalesces interior repeated requests',async()=>{const t=breaktemplate();breaksection(t,1,['br0','br1','A','br2','br3','B','br4','br5']);const {xml}=await breakexported(t);expect(breaks(xml)).toBe(1);expect(count(xml)).toBe(2);});
 it('does not move break state across Sections or remove intentional blank Sections',async()=>{const t=breaktemplate();breaksection(t,1,['A','br1']);breaksection(t,2,[],true);breaksection(t,3,[],true);breaksection(t,4,['br2','B']);const {xml}=await breakexported(t);expect(breaks(xml)).toBe(0);expect((xml.match(/<w:sectPr>/g)??[]).length).toBe(4);});
 it.each(['empty','lf','fixed'])('keeps %s text roots layout-bearing before a retained break',async mode=>{const t=breaktemplate(),s=breaksection(t,1,['br0','space','br1','B']),n=s.source.fragment.nodes.space;n.children=mode==='lf'?[{id:'lf',type:'text',text:'\n'}]:[];if(mode==='fixed')Object.assign(n.props,{heightMode:'fixed',height:pt(40),verticalAlign:'top'});const {xml}=await breakexported(t);expect(breaks(xml)).toBe(1);expect(count(xml)).toBe(mode==='fixed'?1:2);});
 it('retains the table and ends it with a compact Word paragraph',async()=>{
  const t=breaktemplate(),s=breaksection(t,1,['A','br1','br2','table','br3']),n=s.source.fragment.nodes;
  n.table={id:'table',type:'table',props:{headerRowCount:0,repeatHeaderRows:false},columns:[{width:pt(200)}],rowIds:['row']};
  n.row={id:'row',type:'table-row',props:{allowBreak:false},cellIds:['cell']};
  n.cell={id:'cell',type:'table-cell',props:{columnIndex:0},childIds:['cell-text']};
  n['cell-text']={id:'cell-text',type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:'leaf',type:'text',text:'CELL'}]};
  const {xml}=await breakexported(t);
  expect(breaks(xml)).toBe(1);
  expect((xml.match(/<w:tbl>/g)??[]).length).toBe(1);
  expect(xml).toContain('<w:cantSplit/>');
  expect(xml).toContain('>CELL</w:t>');
  const tail=xml.slice(xml.lastIndexOf('</w:tbl>')+'</w:tbl>'.length,xml.lastIndexOf('<w:sectPr>'));
  expect(tail).toMatch(/^<w:p><w:pPr>.*<\/w:p>$/);
  expect(tail).toContain('<w:spacing w:after="0" w:before="0" w:line="20" w:lineRule="exact"/>');
  expect(tail).toContain('<w:sz w:val="2"/>');
  expect(tail).not.toContain('<w:t>');
 });
 it('omits an empty scoped TOC and the now-trailing source break',async()=>{const t=breaktemplate(),s=breaksection(t,1,['A','br1','br2','toc','br3']);s.source.fragment.nodes.toc={id:'toc',type:'table-of-contents',props:{textStyleId:'body',scope:{kind:'section'}}};breaksection(t,2,['B']);const {xml}=await breakexported(t);expect(breaks(xml)).toBe(0);expect(xml).not.toContain('TOC');expect(xml).not.toContain('w:bookmarkStart');expect((xml.match(/<w:sectPr>/g)??[]).length).toBe(2);});
});


describe('DOCX source content eligibility follows shared document semantics',()=>{
 it('omits an ordinary empty Section without adding a physical page',async()=>{const t=breaktemplate();breaksection(t,1,['A']);breaksection(t,2,[]);breaksection(t,3,['B']);const {xml}=await breakexported(t);expect((xml.match(/<w:sectPr>/g)??[]).length).toBe(2);});
 it('omits an empty scoped TOC and its otherwise empty Section',async()=>{const t=breaktemplate();breaksection(t,1,['A']);const s=breaksection(t,2,['toc']);s.source.fragment.nodes.toc={id:'toc',type:'table-of-contents',props:{textStyleId:'body',scope:{kind:'section'}}};const {xml}=await breakexported(t);expect((xml.match(/<w:sectPr>/g)??[]).length).toBe(1);expect(xml).not.toContain('TOC');expect(xml).not.toContain('w:bookmarkStart');});
 it('retains authored blank Sections while omitting a break-only ordinary Section',async()=>{const t=breaktemplate();breaksection(t,1,['A']);breaksection(t,2,['br1','br2']);breaksection(t,3,[],true);breaksection(t,4,['B']);const {xml}=await breakexported(t);expect((xml.match(/<w:sectPr>/g)??[]).length).toBe(3);});
});

it('omits an empty document-wide TOC',async()=>{const t=breaktemplate();breaksection(t,1,['A']);const s=breaksection(t,2,['toc']);s.source.fragment.nodes.toc={id:'toc',type:'table-of-contents',props:{textStyleId:'body',scope:{kind:'document'}}};const {xml}=await breakexported(t);expect((xml.match(/<w:sectPr>/g)??[]).length).toBe(1);expect(xml).not.toContain('TOC');});
it('retains a populated document TOC while omitting a separate empty scoped TOC',async()=>{const t=breaktemplate(),a=breaksection(t,1,['A','toc']);Object.assign(a.source.fragment.nodes.A.props,{anchorId:'heading-a',toc:{level:1}});a.source.fragment.nodes.toc={id:'toc',type:'table-of-contents',props:{textStyleId:'body',scope:{kind:'document'}}};const b=breaksection(t,2,['emptytoc']);b.source.fragment.nodes.emptytoc={id:'emptytoc',type:'table-of-contents',props:{textStyleId:'body',scope:{kind:'section'}}};const {xml}=await breakexported(t);expect((xml.match(/<w:sectPr>/g)??[]).length).toBe(1);expect(xml).toContain('TOC');expect(xml).toContain('w:bookmarkStart');});
it('records omitted section identities in the adaptation receipt',async()=>{const t=breaktemplate();breaksection(t,1,['A']);const s=breaksection(t,2,[]);const {result}=await breakexported(t);expect(result.adaptations).toContainEqual({kind:'empty-section-omission',sectionId:'instance-section2',reason:'no-layout-content'});});
