import {it,expect} from 'vitest';
import {columnTemplate,columnRequest,columnDocument,result} from '../helpers/bodyColumns.js';
import {composeDocument,validateTemplate,prepareGeneration} from '../../src/index.js';
import {validateResolvedDocument} from '../../src/composition/validateResolvedDocument.js';
import {imageId} from '../docx/imageFixtures.js';

it('round-trips authored column stacks and keeps adjacent tables and per-instance references distinct',()=>{
 const t=columnTemplate(),q=columnRequest(t),before=JSON.stringify(t);
 q.sections.push({sectionKey:'intro',instanceKey:'two',data:{recipient:'Second'}});
 const v=result(validateTemplate(JSON.parse(before)));
 const d=JSON.parse(JSON.stringify(result(composeDocument(v,result(prepareGeneration(v,q))))));
 expect(validateResolvedDocument(d)).toEqual([]);
 for(const [i,section] of d.sections.entries()){
  const [title,pair,,items]=section.rootIds.map((id:string)=>d.nodes[id]);
  expect(title.children[0].text).toBe('Quotation');
  expect(pair.type).toBe('columns');
  expect(pair.columns.map((c:any)=>c.weight)).toEqual([60,40]);
  expect(pair.props.gap.value).toBe(15);
  const [recipient,image,line]=pair.columns[1].childIds.map((id:string)=>d.nodes[id]);
  expect(recipient.children[0].text).toBe(i?'Second':'Customer');
  expect(image.props.resourceId).toBe(imageId);
  expect(line.type).toBe('line');
  expect(items.type).toBe('table');
  expect(d.sourceMap[recipient.children[0].id].sectionId).toBe(section.sectionId);
 }
 expect(JSON.stringify(v.definition)).toEqual(before);
});

it.each([
 ['empty group',(p:any)=>p.columns=[]],
 ['malformed column',(p:any)=>p.columns[0]=null],
 ['unknown key',(p:any)=>p.columns[0].width=5],
 ['zero weight',(p:any)=>p.columns[0].weight=0],
 ['negative weight',(p:any)=>p.columns[1].weight=-1],
 ['overflow',(p:any)=>p.columns.forEach((c:any)=>c.weight=Number.MAX_VALUE)],
 ['invalid gap',(p:any)=>p.props.gap.value=-1],
 ['invalid unit',(p:any)=>p.props.gap.unit='px'],
 ['shared child',(p:any)=>p.columns[0].childIds.push('recipient')],
 ['missing child',(p:any)=>p.columns[1].childIds.push('missing')],
 ['nested group',(p:any)=>p.columns[0].childIds.push('pair')],
 ['illegal table',(_:any,f:any)=>{f.rootIds.pop();f.nodes.pair.columns[0].childIds.push('items');}],
 ['wrong scope',(_:any,f:any)=>f.nodes.recipient.children[0].scope='item'],
 ['cover',(_:any,f:any,s:any)=>s.role='cover'],
])('rejects invalid columns (%s)',(_,mutate)=>{
 const t=columnTemplate(),s=t.sections[0],f=s.source.fragment;
 mutate(f.nodes.pair,f,s);
 expect(validateTemplate(t).ok).toBe(false);
});
it('permits empty stacks and checks resolved ownership including malformed references',()=>{
 const t=columnTemplate(0),d:any=structuredClone(columnDocument(t));
 expect(validateResolvedDocument(d)).toEqual([]);
 const p=d.nodes[d.rootIds[1]],id=p.columns[1].childIds[0];
 d.sourceMap[id].sectionId='other';
 expect(validateResolvedDocument(d).length).toBeGreaterThan(0);
 d.sourceMap[id].sectionId=d.sections[0].sectionId;
 p.columns[1]=null;
 expect(validateResolvedDocument(d).length).toBeGreaterThan(0);
});
