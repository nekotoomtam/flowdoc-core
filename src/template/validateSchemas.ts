import type {Issue} from '../result.js';
import type {ObjectSchema} from './types.js';
import {object,keys,own,name,issue} from './checks.js';
import {validateField} from '../data/validateValues.js';
import {isComputedText} from '../data/computedValues.js';
import {validReportTimeZone} from '../data/dateValues.js';
export function validateSchemas(input:unknown,path:string,issues:Issue[],item=false,images=false,links=false,itemImages=false,areas=false,maxArrayDepth=1,arrayDepth=item?1:0,sectionComputed=false):input is ObjectSchema {
 const start=issues.length,fail=(p:string)=>issues.push(issue('INVALID_TEMPLATE',p));
 if(!object(input)||!keys(input,['type','fields'])||input.type!=='object'||!object(input.fields)){fail(path);return false;}
 if(item&&itemImages&&!Object.keys(input.fields).length)fail(path+'.fields');
 for(const [key,f] of Object.entries(input.fields)){
  const p=path+'.fields.'+key,before=issues.length;
  if(!name(key)||key.includes('.')||!object(f)){fail(p);continue;}
  const common=['type','required','default','label','description'];
  const properties=f.type==='area'?['areaId']:f.type==='number'&&sectionComputed?['formula']:
   f.type==='string'?['allowEmpty',...(sectionComputed?['computed']:[])]:f.type==='date'?['timeZone']:f.type==='array'?['items']:[];
  if(!keys(f,[...common,...properties]))fail(p);
  for(const k of ['required','allowEmpty'])if(own(f,k)&&typeof f[k]!=='boolean')fail(p+'.'+k);
  for(const k of ['label','description'])if(own(f,k)&&typeof f[k]!=='string')fail(p+'.'+k);
  if(own(f,'formula')&&(!sectionComputed||f.type!=='number'||own(f,'required')||own(f,'default')))fail(p+'.formula');
  if(own(f,'computed')&&(!sectionComputed||f.type!=='string'||!isComputedText(f.computed,input as unknown as ObjectSchema)
   ||['required','default','allowEmpty'].some(key=>own(f,key))))fail(p+'.computed');
  if(f.type==='date'&&own(f,'timeZone')&&!validReportTimeZone(f.timeZone))fail(p+'.timeZone');
  if(f.type==='area'&&areas&&!item){if(!name(f.areaId)||f.areaId.includes('~'))fail(p+'.areaId');}
  else if(f.type==='array'&&arrayDepth<maxArrayDepth)validateSchemas(f.items,p+'.items',issues,true,images,links,itemImages,false,maxArrayDepth,arrayDepth+1);
  else if(f.type!=='number'&&f.type!=='string'&&f.type!=='date'&&!(f.type==='image'&&images&&(!item||itemImages))&&!(f.type==='link'&&links))fail(p+'.type');
  if(f.type!=='area'&&issues.length===before&&own(f,'default')){
   const errors:Issue[]=[],warnings:Issue[]=[];validateField(f as ObjectSchema['fields'][string],f.default,p+'.default',errors,warnings);
   issues.push(...[...errors,...warnings].map(e=>({...e,code:'INVALID_TEMPLATE'})));
  }
 }
 return issues.length===start;
}
