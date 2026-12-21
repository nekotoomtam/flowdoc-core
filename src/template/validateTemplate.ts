import {validateOwnedTemplate} from './sectionOwnership.js';
import type {Result} from '../result.js';
import type {ValidatedTemplate} from './types.js';
import {readTemplateJson} from './readTemplateJson.js';
import {issue} from './checks.js';
export function validateTemplate(input:unknown):Result<ValidatedTemplate>{
 try {
  if(typeof input==='string'){const parsed=readTemplateJson(input);if(!parsed.ok)return parsed;input=parsed.value;}
  return validateOwnedTemplate(input);
 }catch{return {ok:false,issues:[issue('INVALID_TEMPLATE','template')],warnings:[]};}
}
