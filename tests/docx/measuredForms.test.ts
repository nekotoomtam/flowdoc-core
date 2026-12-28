import * as tables from '../../src/docx/tables.js';
import {expect,it,vi} from 'vitest';
import {Document,Packer,Paragraph,Table,TableRow,TableCell,TextRun} from 'docx';
import JSZip from 'jszip';
import {formSections,isMeasuredForm} from '../../src/docx/measured-forms.js';

function fixture():any {
  const header={sizing:{mode:'content',minHeight:{unit:'pt',value:50}},
    nodes:{h:{type:'table'},a:{type:'text-block'}},rootIds:['h']};
  return {sections:[{sectionId:'s',header,endingArea:{rootIds:['ending']},rootIds:['body']}],
    nodes:{body:{type:'table'}}};
}

it('keeps ordinary tables and unsupported anchors on the native path',()=>{
  const d=fixture();
  expect(isMeasuredForm(d)).toBe(true);
  d.sections[0].header.rootIds.push('a');
  expect(isMeasuredForm(d)).toBe(true);
  delete d.sections[0].header.sizing.minHeight;
  expect(isMeasuredForm(d)).toBe(false);
  const linked=fixture();
  linked.nodes.a={type:'text-block',props:{anchorId:'a'},children:[]};
  expect(isMeasuredForm(linked)).toBe(false);
});

it('separates editable header and body text at the measured page coordinates',async()=>{
  const intent={document:fixture(),styles:{s:{font:{id:'font',family:'Sarabun',weight:400}}}};
  const run={nodeId:'a',fontId:'font',text:'A & <B>',fontSizePt:10,baselineOffsetPt:9,
    lineHeightPt:13,color:'000000',bounds:{xPt:40,yPt:12,widthPt:40}};
  const page={sectionId:'s',heightPt:792,widthPt:612,commands:[run,
    {...run,nodeId:'body',text:'Body',bounds:{...run.bounds,yPt:60}}]};
  const form=formSections(intent as any,{images:[],draw:{pages:[page]}} as any);
  const zip=await JSZip.loadAsync(await Packer.toBuffer(new Document({sections:form.built.sections})));
  await form.apply(zip);
  const head=await zip.file('word/header1.xml')!.async('string');
  const body=await zip.file('word/document.xml')!.async('string');
  expect(head).toContain('A &amp; &lt;B&gt;');
  expect(head).toContain('margin-top:6.6pt');
  expect(head).not.toContain('Body');
  expect(body).toContain('margin-top:54.6pt');
  expect(body).toContain('Body');
  expect(body).not.toContain('&lt;B&gt;');
  expect(head+body).not.toContain('FDFormPart');
});

it('anchors the closing-only page after the item table but preserves a real continuation',async()=>{
 const d=fixture(),s=d.sections[0];
 s.headerMode='first';s.endingArea.rootStartIndex=1;
 const pt=(value:number)=>({unit:'pt',value});
 s.page={margin:{left:pt(24),right:pt(24),bottom:pt(180)}};
 const summary='( TOTAL : THREE TANKS, CYLINDRICAL ONLY )';
 const rows=[['(','3','ISO TANK )'],[summary]];
 d.nodes.body={type:'table',id:'body',rowIds:['r0','r1'],columns:[{}, {}, {}],
  props:{borders:{top:{}},headerRowCount:0}};
 d.nodes.ending={type:'text-block',children:[{type:'text',text:'Signature'}]};
 d.sourceMap={r0:{itemIndex:0}};
 const grid=new Table({rows:rows.map((values,i)=>{
  const cellIds=values.map((text,j)=>{
   const key='c'+i+j;
   d.nodes[key]={type:'table-cell',childIds:[key+'t']};
   d.nodes[key+'t']={type:'text-block',children:[{type:'text',text}]};
   return key;
  });
  d.nodes['r'+i]={type:'table-row',cellIds};
  return new TableRow({children:values.map(text=>new TableCell({children:[
   new Paragraph({children:[new TextRun({text,size:20})]})
  ]}))});
 })});
 const spy=vi.spyOn(tables,'buildTable').mockReturnValue({ok:true,value:{table:grid,receipt:{spacePolicy:{}}}} as any);
 try{
  const intent={document:d,styles:{s:{font:{id:'font',family:'Sarabun',weight:400}}}} as any;
  const run={nodeId:'ending',fontId:'font',text:'Signature',fontSizePt:10,baselineOffsetPt:9,
   lineHeightPt:13,color:'000000',bounds:{xPt:40,yPt:495,widthPt:40,heightPt:13}};
  const sheet={sectionId:'s',widthPt:612,heightPt:792};
  const pages=[{...sheet,commands:[],borders:[{nodeId:'body',x1Pt:24,x2Pt:588,y1Pt:347,y2Pt:347,widthPt:1,color:'000000'}]},
   {...sheet,commands:[run]}];
  const render=()=>formSections(intent,{images:[],draw:{pages}} as any);
  const form=render();
  expect(form.built.sections).toHaveLength(1);
  const zip=await JSZip.loadAsync(await Packer.toBuffer(new Document({sections:form.built.sections})));
  await form.apply(zip);
  const xml=await zip.file('word/document.xml')!.async('string');
  expect(xml.match(/Signature/g)).toHaveLength(1);
  expect(xml.indexOf('Signature')).toBeGreaterThan(xml.indexOf('</w:tbl>'));
  expect(xml).toContain('w:line="2400"');
  expect(xml).toContain('<w:titlePg/>');
  pages[1]!.commands.push({...run,nodeId:'c00t'});
  expect(render().built.sections).toHaveLength(2);

  // A repeating grid with a first-page header and a continuation
  // footer must stay editable even when the last page has rows.
  s.footer={nodes:{foot:{type:'text-block'}}};
  s.footerMode='continuation';
  d.nodes.body.props.repeatHeaderRows=true;
  d.nodes.body.props.headerRowCount=1;
  const edge={...pages[0]!.borders![0]!,y1Pt:12,y2Pt:12};
  pages.splice(1,0,{...sheet,commands:[{...run,nodeId:'c00t'}],borders:[edge]});
  pages[2]!.commands.push({...run,nodeId:'foot',text:'Continuation'});
  const multi=render();
  expect(multi.built.sections).toHaveLength(1);
  const packed=await JSZip.loadAsync(await Packer.toBuffer(new Document({sections:multi.built.sections})));
  await multi.apply(packed);
  const body=await packed.file('word/document.xml')!.async('string');
  expect(body.match(/<w:tbl>/g)).toHaveLength(1);
  expect(body.match(/Signature/g)).toHaveLength(1);
  expect(body).toContain('<w:titlePg/>');
  expect(body).not.toContain('Continuation');
  expect((await Promise.all(packed.file(/^word\/footer\d+\.xml$/).map(f=>f.async('string')))).join('')).toContain('Continuation');
  // Full-height grid strokes follow the repeating heading cells. The
  // table remains a single editable Word table through the closing region.
  s.headerMode='all';s.footerMode='all';
  d.nodes.body.props.extendVerticalBordersToBodyEnd=true;
  pages[1]!.borders![0]={...edge,y1Pt:347,y2Pt:347};
  for(const x of [138,248])pages[0]!.borders!.push({...edge,x1Pt:x,x2Pt:x,y1Pt:347,y2Pt:495});
  pages[1]!.commands.push({...run,nodeId:'c01t',text:'3',fontSizePt:9.8});
  pages[0]!.borders![0]!.widthPt=2;
  // The last sheet contains one body row (r1); r0 is the heading.
  s.endingArea.minPreviousRows=2;
  pages[2]!.commands.push({...run,nodeId:'c10t',text:summary});
  render();
  expect(spy.mock.calls.at(-1)?.[10]).toBe(1);
  pages[2]!.commands.pop();
  delete s.endingArea.minPreviousRows;
  const repeated=render();
  expect(spy.mock.calls.at(-1)?.slice(7,9)).toEqual([false,true]);
  const archive=await JSZip.loadAsync(await Packer.toBuffer(new Document({sections:repeated.built.sections})));
  await repeated.apply(archive);
  const headers=await Promise.all(archive.file(/^word\/header\d+\.xml$/).map(f=>f.async('string')));
  expect(headers.join('')).not.toContain('height:148pt');
  const content=await archive.file('word/document.xml')!.async('string');
  expect(content.match(/<w:tbl>/g)).toHaveLength(1);
  const [grid,afterGrid]=content.split('</w:tbl>');
  expect(grid).toContain('<w:tblStyle w:val="FlowDocEnding"/>');
  expect(grid).not.toContain('<w:keepNext w:val="false"/>');
  expect(await archive.file('word/styles.xml')!.async('string')).toContain('<w:tblStylePr w:type="lastRow"><w:pPr><w:keepNext/>');
  expect(grid).not.toContain('w:line="40"');
  expect(afterGrid).toContain('w:line="60"');
  expect(content).toMatch(/<w:pgMar [^>]*w:top="6940"/);
  expect(content).toContain('margin-top:0pt');
  expect(headers.join('')).toContain('margin-top:346pt;width:564pt;height:2pt');
  expect(spy.mock.calls.at(-1)?.[11]).toBe(2);
  const cells=content.split('</w:tr>')[0]!.split('<w:tc>');
  expect(cells[1]).not.toContain('height:148pt');
  for(const cell of cells.slice(2)){
   expect(cell).toContain('height:148pt');
   expect(cell).toContain('anchorx="text"');
  }
  expect(content).toContain('<w:w w:val="98"/>');
  const single=formSections(intent,{images:[],draw:{pages:[{...pages[0],commands:pages[1]!.commands}]}} as any);
  const singleZip=await JSZip.loadAsync(await Packer.toBuffer(new Document({sections:single.built.sections})));
  await single.apply(singleZip);
  expect((await singleZip.file('word/document.xml')!.async('string')).match(/height:148pt/g)).toHaveLength(2);
  pages[1]!.commands.push(run);
  expect(render().built.sections).toHaveLength(3);

  // A grouped table should have the same closing space after a Word
  // insertion as a multi-page export with the same items.
  const savedProps=d.nodes.body.props;
  d.nodes.body.props={...savedProps,extendVerticalBordersToBodyEnd:false,borderStyle:'none',borders:{top:{width:1},headerBottom:{width:1}}};
  d.nodes.body.rowGroups=[{prefixRowIds:['r1']}];
  const short=formSections(intent,{images:[],draw:{pages:[{...pages[0],commands:pages[1]!.commands}]}} as any);
  const shortZip=await JSZip.loadAsync(await Packer.toBuffer(new Document({sections:short.built.sections})));
  await short.apply(shortZip);
  expect(await shortZip.file('word/document.xml')!.async('string')).toContain('FlowDocEnding');
  delete d.nodes.body.rowGroups;
  d.nodes.body.props=savedProps;

  // A signed form may have the closing text inside its table instead.
  delete s.endingArea;
  s.footer.finalImageIds=['signed'];
  s.footer.nodes.signed={type:'image'};
  d.nodes.body.props.extendVerticalBordersToBodyEnd=false;
  d.nodes.head={type:'table-row',cellIds:[]};
  d.nodes.body.rowIds.unshift('head');
  pages[1]!.commands.pop();
  pages[2]!.commands[0]={...run,nodeId:'c10t',text:summary};
  expect(render().built.sections).toHaveLength(1);
  expect(spy.mock.calls.at(-1)?.[9]).toBe(2);
  Object.assign(d.nodes.body.props,{borderStyle:'none',borders:{top:{width:1},headerBottom:{width:1}}});
  pages[0]!.borders!.push({...edge,y1Pt:365,y2Pt:365});
  render();
  expect(spy.mock.calls.at(-1)?.slice(11)).toEqual([2,true,false]);
  d.nodes.body.props.repeatHeaderRows=false;
  expect(render().built.sections).toHaveLength(3);
  d.nodes.body.props.repeatHeaderRows=true;
  d.nodes.c10t.children[0].text='unverified';
  expect(render().built.sections).toHaveLength(3);
 }finally{spy.mockRestore();}
});

it('exports one live amount field when the closing text wraps across lines',async()=>{
 const d=fixture(),s=d.sections[0],pt=(value:number)=>({unit:'pt',value});
 s.endingArea.rootStartIndex=1;
 s.page={margin:{left:pt(24),right:pt(24),bottom:pt(80)}};
 d.nodes.body={type:'table',id:'body',rowIds:['item'],columns:[{}],props:{borders:{top:{}},headerRowCount:0}};
 d.nodes.item={type:'table-row',cellIds:['cell']};
 d.nodes.cell={type:'table-cell',childIds:['amount','unit']};
 d.sourceMap={item:{itemIndex:0}};
 const lines=['SAY : FOUR THOUSAND SIX HUNDRED ','THIRTY-ONE CARTON ONLY.'];
 for(const [id,text] of Object.entries({amount:'4,631',unit:'Carton',ending:lines.join('')}))
  d.nodes[id]={type:'text-block',props:{},children:[{type:'text',text}]};
 const intent={document:d,styles:{s:{font:{id:'font',family:'Sarabun',weight:400}}}} as any;
 const page={sectionId:'s',widthPt:612,heightPt:792,
  borders:[{nodeId:'body',x1Pt:24,x2Pt:588,y1Pt:347,y2Pt:347,widthPt:1,color:'000000'}],
  commands:lines.map((text,i)=>({nodeId:'ending',fontId:'font',text,fontSizePt:10,baselineOffsetPt:9,
   lineHeightPt:13,color:'000000',bounds:{xPt:40,yPt:495+13*i,widthPt:190,heightPt:13}}))};
 const table=new Table({rows:[new TableRow({children:[new TableCell({children:[new Paragraph('4,631')]})]})]});
 const spy=vi.spyOn(tables,'buildTable').mockReturnValue({ok:true,value:{table,receipt:{spacePolicy:{}}}} as any);
 try{
  const form=formSections(intent,{images:[],draw:{pages:[page]}} as any);
  const zip=await JSZip.loadAsync(await Packer.toBuffer(new Document({sections:form.built.sections})));
  await form.apply(zip);
  const xml=await zip.file('word/document.xml')!.async('string');
  expect(xml.match(/SUM\(FDGrid0Rows A:A\)/g)).toHaveLength(1);
  expect(xml.match(/CARTON ONLY/g)).toHaveLength(1);
  expect(xml).toContain('FOUR THOUSAND SIX HUNDRED THIRTY-ONE');
 }finally{spy.mockRestore();}
});
