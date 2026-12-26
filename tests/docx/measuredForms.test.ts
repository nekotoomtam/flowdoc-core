import {expect,it} from 'vitest';
import {Document,Packer} from 'docx';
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
