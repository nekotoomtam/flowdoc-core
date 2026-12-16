import {it,expect} from 'vitest';
import {readFileSync} from 'node:fs';
import {validateTemplate,prepareGeneration,composeDocument} from '../../src/index.js';
function setup(){const t=JSON.parse(readFileSync('fixtures/srs-basic/template.json','utf8')),q=structuredClone(t.examples[0].request),r=validateTemplate(t);if(!r.ok)throw Error('fixture');return {t:r.value,q};}
it.each(['content','items'])('rejects sparse %s arrays with compensating named properties',kind=>{
 const {t,q}=setup();const arr=kind==='content'?q.sections[0].data.details:q.sections[0].data.details[1].data.items;
 if(kind==='content')delete arr[1];else arr.length=2;arr.extra='not a JSON array member';
 expect(prepareGeneration(t,q).ok).toBe(false);
});
it('does not throw on deep unknown JSON; persisted unknown fields still fail',()=>{
 const {t,q}=setup();let deep:any={};for(let i=0;i<6000;i++)deep={child:deep};
 const p=prepareGeneration(t,q);if(!p.ok)throw Error('fixture');
 q.data.unknown=deep;expect(()=>prepareGeneration(t,q)).not.toThrow();const r=prepareGeneration(t,q);expect(r.ok).toBe(false);if(!r.ok)expect(r.issues).toContainEqual(expect.objectContaining({code:'INVALID_DATA',path:'data.unknown'}));expect(r.warnings).toEqual([]);
 (p.value.data as any).unknown=deep;expect(()=>composeDocument(t,p.value)).not.toThrow();expect(composeDocument(t,p.value).ok).toBe(false);
});
it('rejects cycles and accessors without executing getters',()=>{
 const {t,q}=setup();q.data.cycle=q;expect(prepareGeneration(t,q).ok).toBe(false);delete q.data.cycle;
 let read=false;Object.defineProperty(q.data,'secret',{enumerable:true,get(){read=true;return 'secret';}});expect(prepareGeneration(t,q).ok).toBe(false);expect(read).toBe(false);
});

it('checks template properties before reading them and preserves the model error',()=>{
 let reads=0;
 const input=Object.defineProperty({},'nodeModelVersion',{enumerable:true,get(){reads++;return 20;}});
 const result=validateTemplate(input);
 expect(result.ok).toBe(false);
 if(!result.ok)expect(result.issues[0]?.path).toBe('nodeModelVersion');
 expect(reads).toBe(0);
});
it('rejects hidden, symbolic, sparse and accessor properties in template data',()=>{
 const t=JSON.parse(readFileSync('fixtures/srs-basic/template.json','utf8'));
 let reads=0;
 for(const bad of [Object.defineProperty({},'x',{value:1}),{[Symbol('x')]:1},
    Object.defineProperty({},'field',{enumerable:true,get(){reads++;return 1;}}),
    Object.assign(Array(1),{'00':1}),Object.assign(Array(1),{extra:1}),[NaN],[] as unknown[]]){
  if(Array.isArray(bad)&&bad.length===0)bad.push(bad);
  const out=validateTemplate({...t,examples:bad});
  expect(out.ok).toBe(false);
  if(!out.ok)expect(out.issues[0]?.path).toBe('nodeModelVersion');
 }
 expect(reads).toBe(0);
});
it('accepts null-prototype JSON values and preserves detached frozen results',()=>{
 const t=JSON.parse(readFileSync('fixtures/srs-basic/template.json','utf8'));
 const empty=Object.create(null);
 t.globalSchema={...t.globalSchema,fields:Object.assign(empty,t.globalSchema.fields)};
 const v=validateTemplate(t),raw=validateTemplate(JSON.stringify(t));
 expect(v.ok&&raw.ok).toBe(true);
 if(v.ok&&raw.ok){
  expect(v.value.fingerprint).toBe(raw.value.fingerprint);
  expect(Object.isFrozen(v.value.definition.sections)).toBe(true);
  expect(v.value.definition.sections).not.toBe(t.sections);
 }
});
