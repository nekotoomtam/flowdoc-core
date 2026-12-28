import {assemblyKey,instanceSectionId,coverOrder} from './prepareAssembly.js';
import type {ValidatedTemplate,ObjectSchema,AreaField,ArrayField,StringField,NumberField,ImageField} from '../template/types.js';
import type {Result,Issue} from '../result.js';
import {ExactLookup, formulaSource, NumericSum, validNumber} from './numericValues.js';
import {calculateComputedText,PackageTotal} from './computedValues.js';
import {validateField} from './validateValues.js';
import {TemplateAccess} from '../template/taskAccess.js';
import {retainTaskRecord} from './taskRecord.js';
/** Storage-neutral handles. Containers are traversed; only bounded scalars are read. */
export interface TaskValue {byteLength():Promise<number>;kind():Promise<'object'|'array'|'scalar'>;scalar():Promise<unknown>;properties():AsyncIterable<readonly [string,TaskValue]>;elements():AsyncIterable<TaskValue>;retainRecord?():Promise<{value:TaskValue;release():void}>}
export interface TaskImageContext {sectionId:string|null;pointer:string;assetDefinition:boolean}
export type TaskImageResource={kind:'task-image';version:1;availability:'available';assetId:string}|{kind:'task-image';version:1;availability:'unavailable';reason:string;findingId:string};
export interface TaskInputLimits {recordBytes:number;maxRecords:number;maxImagePlacements:number}
export interface TaskInputOptions {templateAccess?:boolean;limits?:Partial<TaskInputLimits>;write:(chunk:string)=>Promise<void>;images:{collect:(value:TaskValue|undefined,context:TaskImageContext)=>Promise<void>;seal:()=>Promise<void>;resolve:(context:TaskImageContext)=>Promise<TaskImageResource>};onWarning?:(issue:Issue)=>Promise<void>;signal?:AbortSignal}
export interface TaskInputSummary {contract:'flowdoc-task-input/2';imagePlacements:number;omittedPlacements:number;warningCount:number}
class InputFailure extends Error {constructor(readonly code:string,readonly path:string,message='Invalid task input'){super(message);}}
const esc=(k:string)=>k.replaceAll('~','~0').replaceAll('/','~1');
const memory=(v:any):TaskValue=>({async byteLength(){return Buffer.byteLength(JSON.stringify(v));},async kind(){return Array.isArray(v)?'array':v!==null&&typeof v==='object'?'object':'scalar';},async scalar(){return v;},async *properties(){for(const [k,x] of Object.entries(v))yield [k,memory(x)] as const;},async *elements(){for(const x of v)yield memory(x);}});
const get=async(v:TaskValue,k:string)=>{for await(const [name,value] of v.properties())if(name===k)return value;return undefined;};
/** Model20 bounded task contract; no implicit legacy decoding. */
export function normalizeTaskInput(template:ValidatedTemplate,input:TaskValue,options:TaskInputOptions):Promise<Result<TaskInputSummary>>{return walkTaskInput(template,input,options,false);}
// Internal canonical validation for the composition bridge; not a new raw API mode.
export function validateNormalizedTaskInput(template:ValidatedTemplate,input:TaskValue,options:TaskInputOptions,access?:TemplateAccess):Promise<Result<TaskInputSummary>>{return walkTaskInput(template,input,options,true,access);}
async function walkTaskInput(template:ValidatedTemplate,input:TaskValue,options:TaskInputOptions,normalized:boolean,sharedAccess?:TemplateAccess):Promise<Result<TaskInputSummary>>{
 if(template.definition.nodeModelVersion!==20)return {ok:false,issues:[{code:'INVALID_DATA',path:'nodeModelVersion',message:'Only model20 documents are supported'}],warnings:[]};
 const access=sharedAccess??new TemplateAccess(template,options.templateAccess!==false);const t=template.definition,index=access.areaIndex,summary:TaskInputSummary={contract:'flowdoc-task-input/2',imagePlacements:0,omittedPlacements:0,warningCount:0};let collecting=true,records=0,collectedPlacements=0;const defaults:TaskInputLimits={recordBytes:256*1024,maxRecords:100000,maxImagePlacements:10000},limits={...defaults,...options.limits};
 for(const key of Object.keys(defaults) as (keyof TaskInputLimits)[])if(!Number.isSafeInteger(limits[key])||limits[key]<1||limits[key]>defaults[key])return {ok:false,issues:[{code:'LIMIT_EXCEEDED',path:'/limits',message:'Unsupported task bounds'}],warnings:[]};
 const fail=(code:string,path:string,message?:string):never=>{throw new InputFailure(code,path,message);};
 const check=()=>options.signal?.throwIfAborted();
 const write=async(s:string)=>{check();if(!collecting)await options.write(s);};
 const scalar=async(v:TaskValue|undefined,path:string)=>{if(!v||await v.kind()!=='scalar')return fail('TYPE_MISMATCH',path);const raw=await v.scalar();if(typeof raw==='string'&&Buffer.byteLength(raw)>65536)fail('LIMIT_EXCEEDED',path);return raw;};
 async function keys(v:TaskValue,path:string,allowed:string[],_warnUnknown=false){
  check();if(await v.kind()!=='object')fail('TYPE_MISMATCH',path);const seen=new Set<string>();let bytes=0;
  for await(const [k] of v.properties()){check();bytes+=Buffer.byteLength(k)+64;if(bytes>8*1048576||Buffer.byteLength(k)>256)fail('LIMIT_EXCEEDED',path);if(seen.has(k))fail('INVALID_DATA',path+'/'+esc(k));seen.add(k);
   if(!allowed.includes(k))fail('INVALID_DATA',path+'/'+esc(k));
  }
 }
 async function record(v:TaskValue,path:string,count=true){const bytes=await v.byteLength();if(!Number.isSafeInteger(bytes)||bytes<0)fail('INVALID_DATA',path);if(bytes>limits.recordBytes)fail('LIMIT_EXCEEDED',path);if(collecting&&count&&++records>limits.maxRecords)fail('LIMIT_EXCEEDED',path);}
 async function link(v:TaskValue,path:string){await record(v,path,false);await keys(v,path,['type','value','text','url','target']);const out:Record<string,unknown>=Object.create(null);for await(const [k,x] of v.properties())out[k]=await scalar(x,path+'/'+esc(k));return out;}
 async function data(schema:ObjectSchema,v:TaskValue|undefined,path:string,sectionId:string|null){
  const lease=v?await retainTaskRecord(v):undefined;
  try{return await dataBody(schema,lease?.value??v,path,sectionId);}finally{lease?.release();}
 }
 async function dataBody(schema:ObjectSchema,v:TaskValue|undefined,path:string,sectionId:string|null){
  const source=v??memory({}),plan=access.schema(schema);await keys(source,path,plan.keys,true);await write('{');let first=true;
  for(const [k,f] of plan.entries){check();if(!first)await write(',');first=false;await write(JSON.stringify(k)+':');const value=await get(source,k),p=path+'/'+esc(k);
   if(f.type==='number'&&f.formula){
    if(value&&!normalized)fail('INVALID_DATA',p);
    const result=await taskSum(f,schema,source,path);
    if(normalized&&(!value||await scalar(value,p)!==result))fail('INVALID_DATA',p);
    await write(JSON.stringify(result));
   }else if(f.type==='string'&&f.computed){
    if(value&&!normalized)fail('INVALID_DATA',p);
    const {quantity,unit}=f.computed.inputs;
    async function input(key:string){
     const raw=await get(source,key);
     return raw?scalar(raw,path+'/'+esc(key)):(schema.fields[key] as StringField).default??'';
    }
    let result:string|undefined;
    if(f.computed.calculation==='packageTotalInWords'){
     const key=f.computed.arrayField,array=schema.fields[key] as ArrayField,base=path+'/'+esc(key);
     const rows=await get(source,key)??memory(array.default??[]),total=new PackageTotal(f.computed.format);
     if(await rows.kind()!=='array')return fail('TYPE_MISMATCH',base);
     let i=0;
     for await(const row of rows.elements()){
      check();const at=base+'/'+i++;
      if(i>limits.maxRecords)return fail('LIMIT_EXCEEDED',base);
      await record(row,at,false);
      if(await row.kind()!=='object')return fail('TYPE_MISMATCH',at);
      const lease=await retainTaskRecord(row);
      try{
       const read=async(name:string)=>{
        const raw=await get(lease.value,name);
        return raw?scalar(raw,at+'/'+esc(name)):array.items.fields[name]?.default??'';
       };
       if(!total.add(await read(quantity),await read(unit)))return fail('INVALID_DATA',at);
      }finally{lease.release();}
     }
     result=total.text();
    }else result=calculateComputedText(await input(quantity),await input(unit));
    if(result===undefined)fail('INVALID_DATA',path+'/'+esc(quantity));
    if(normalized&&(!value||await scalar(value,p)!==result))fail('INVALID_DATA',p);
    await write(JSON.stringify(result));
   }else await field(f,value,p,sectionId);
  }await write('}');
 }
 async function taskSum(f:NumberField,schema:ObjectSchema,source:TaskValue,path:string){
  const config=formulaSource(f.formula,schema,index);
  if(!config)return fail('INVALID_TEMPLATE',path);
  const {area,formatKey,arrayField,valueField,field:input,array}=config;
  const sum=new NumericSum(), areaPath=path+'/'+esc(area.key);
  const entries=await get(source,area.key)??memory(area.field.default??[]);
  if(await entries.kind()!=='array')return fail('TYPE_MISMATCH',areaPath);
  const lookup=config.lookup&&new ExactLookup();
  if(config.lookup&&lookup){
   const {tableKey,nameKey,numberKey,table,key,number}=config.lookup;
   const tablePath=path+'/'+esc(tableKey),raw=await get(source,tableKey);
   if(!raw&&table.required)return fail('MISSING_REQUIRED',tablePath);
   const rows=raw??memory(table.default??[]);
   if(await rows.kind()!=='array')return fail('TYPE_MISMATCH',tablePath);
   let i=0;
   for await(const row of rows.elements()){
    check();const rowPath=tablePath+'/'+i++;
    if(i>limits.maxRecords)return fail('LIMIT_EXCEEDED',tablePath);
    await record(row,rowPath,false);
    if(await row.kind()!=='object')return fail('TYPE_MISMATCH',rowPath);
    const namePath=rowPath+'/'+esc(nameKey),numberPath=rowPath+'/'+esc(numberKey);
    const name=await get(row,nameKey),value=await get(row,numberKey);
    if(!name&&key.required)return fail('MISSING_REQUIRED',namePath);
    if(!value&&(number.required||number.default===undefined))return fail('MISSING_REQUIRED',numberPath);
    const amount=value?await scalar(value,numberPath):number.default??0;
    if(!validNumber(amount))return fail('TYPE_MISMATCH',numberPath);
    const message=lookup.add(name?await scalar(name,namePath):key.default??'',amount);
    if(message)return fail('INVALID_DATA',namePath,message);
   }
  }
  let i=0;
  for await(const entry of entries.elements()){
   check();const entryPath=areaPath+'/'+i++;
   if(await entry.kind()!=='object')return fail('TYPE_MISMATCH',entryPath);
   const lease=await retainTaskRecord(entry);
   try{
    if(formatKey!==undefined&&await scalar(await get(lease.value,'format'),entryPath+'/format')!==formatKey)continue;
    const data=formatKey===undefined?lease.value:await get(lease.value,'data');
    if(!data||await data.kind()!=='object')return fail('TYPE_MISMATCH',entryPath+'/data');
    const rowsPath=entryPath+(formatKey===undefined?'/':'/data/')+esc(arrayField);
    const raw=await get(data,arrayField);
    if(!raw&&array.required)return fail('MISSING_REQUIRED',rowsPath);
    const rows=raw??memory(array.default??[]);
    if(await rows.kind()!=='array')return fail('TYPE_MISMATCH',rowsPath);
    let j=0;
    for await(const row of rows.elements()){
     check();const rowPath=rowsPath+'/'+j++;
     if(await row.kind()!=='object')return fail('TYPE_MISMATCH',rowPath);
     const numberPath=rowPath+'/'+esc(valueField),v=await get(row,valueField);
     if(!v&&input.required)return fail('MISSING_REQUIRED',numberPath);
     const raw=v?await scalar(v,numberPath):input.default??(input.type==='number'?0:'');
     const value=lookup?lookup.get(raw):raw;
     if(!validNumber(value))return fail(lookup?'INVALID_DATA':'TYPE_MISMATCH',numberPath,lookup?'Lookup name not found':undefined);
     sum.add(value);
    }
   }finally{lease.release();}
  }
  const result=sum.value();
  if(!validNumber(result))return fail('INVALID_DATA',areaPath);
  return result;
 }
 type Field=ObjectSchema['fields'][string];
 async function field(f:Field,v:TaskValue|undefined,path:string,sectionId:string|null){
  check();if(f.type==='image'){
   const context={sectionId,pointer:path,assetDefinition:false};if(v&&await v.kind()!=='scalar')await record(v,path,false);if(collecting){if(++collectedPlacements>limits.maxImagePlacements)fail('LIMIT_EXCEEDED',path);await options.images.collect(v,context);return;}
   const r=await options.images.resolve(context),uuid=/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
   if(r.kind!=='task-image'||r.version!==1||(r.availability==='available'?!uuid.test(r.assetId):r.availability!=='unavailable'||!/^IMAGE_(SOURCE_MISSING|KEY_NOT_FOUND|UNUSABLE|LIMIT|SOURCE_CONFLICT)$/.test(r.reason)||!uuid.test(r.findingId)))throw Error('Invalid task image adapter result');
   summary.imagePlacements++;if(r.availability==='unavailable')summary.omittedPlacements++;await write(JSON.stringify(r));return;
  }
  if(!v){if(f.required)fail('MISSING_REQUIRED',path);if('default' in f)v=memory(f.default);else if(f.type==='array'||f.type==='area')v=memory([]);else if(f.type==='number')v=memory(0);else{await write('""');return;}}
  if(f.type==='array'){
   if(await v.kind()!=='array')fail('TYPE_MISMATCH',path);await write('[');let i=0;for await(const x of v.elements()){check();await record(x,path+'/'+i);if(i)await write(',');await data(f.items,x,path+'/'+i++,sectionId);}await write(']');return;
  }
  if(f.type==='area'){
   if(await v.kind()!=='array')fail('TYPE_MISMATCH',path);const a=index.byId.get(f.areaId);if(!a)fail('INVALID_DATA',path);await write('[');let i=0;
   for await(const e of v.elements()){const p=path+'/'+i;await record(e,p);await keys(e,p,['format','data']);const name=await scalar(await get(e,'format'),p+'/format');const format=typeof name==='string'?a!.formatsByKey.get(name):undefined;if(!format)fail('UNKNOWN_FORMAT',p+'/format');const d=await get(e,'data');if(!d)fail('MISSING_REQUIRED',p+'/data');if(i++)await write(',');await write('{"format":'+JSON.stringify(name)+',"data":');await data(format!.format.inputSchema,d,p+'/data',sectionId);await write('}');}await write(']');return;
  }
  const raw=f.type==='link'&&!(normalized&&await v.kind()==='scalar')?await link(v,path):await scalar(v,path),issues:Issue[]=[];const prepared=validateField(f,raw,path,issues,[],normalized?'prepared':'request');if(issues.length)fail(issues[0]!.code,path);await write(JSON.stringify(prepared));
 }
 async function section(s:typeof t.sections[number],entry:TaskValue,path:string,use:{sectionKey:string;instanceKey:string}){
  const owner=instanceSectionId(use.instanceKey);
  await keys(entry,path,['sectionKey','instanceKey','data','header','footer','assets']);
  const assets=await get(entry,'assets');if(assets){if(await assets.kind()!=='array')fail('TYPE_MISMATCH',path+'/assets');if(collecting){let n=0;for await(const a of assets.elements()){check();await record(a,path+'/assets/'+n,false);await options.images.collect(a,{sectionId:owner,pointer:path+'/assets/'+n++,assetDefinition:true});}}}
  await write('{');await write('"sectionKey":'+JSON.stringify(use.sectionKey)+',"instanceKey":'+JSON.stringify(use.instanceKey)+',');await write('"data":');await data(s.inputSchema,await get(entry,'data'),path+'/data',owner);
  for(const band of ['header','footer'] as const){const v=await get(entry,band);if(s[band]){await write(','+JSON.stringify(band)+':');await data(s[band]!.inputSchema,v,path+'/'+band,owner);}else if(v)fail('INVALID_DATA',path+'/'+band);}
  await write('}');
 }
 async function walk(){
  await keys(input,'',['data','sections','meta']);const raw=await get(input,'sections');
  const entries=new Map<string,{value:TaskValue;path:string}>();
   if(!raw||await raw.kind()!=='array')fail('SECTION_INPUT_SHAPE','/sections');let entryCount=0;const uses:{sectionKey:unknown}[]=[];
   for await(const e of raw!.elements()){const p='/sections/'+entryCount++;if(entryCount>2000)fail('LIMIT_EXCEEDED','/sections');if(await e.kind()!=='object')fail('SECTION_INPUT_SHAPE',p);
    const key=await scalar(await get(e,'sectionKey'),p+'/sectionKey'),instance=await scalar(await get(e,'instanceKey'),p+'/instanceKey');
    if(!t.sections.some(s=>s.sectionKey===key))fail('SECTION_KEY_UNKNOWN',p+'/sectionKey');uses.push({sectionKey:key});if(!assemblyKey(instance))fail('SECTION_INSTANCE_REQUIRED',p+'/instanceKey');
    if(entries.has(instance as string))fail('SECTION_INSTANCE_DUPLICATE',p+'/instanceKey');if(!await get(e,'data'))fail('MISSING_REQUIRED',p+'/data');entries.set(instance as string,{value:e,path:p});
   }if(!entryCount)fail('SECTION_ASSEMBLY_EMPTY','/sections');const cover=coverOrder(t,uses)[0];if(cover)fail(cover.code,'/sections');
  await write('{"contract":'+JSON.stringify(summary.contract)+',"template":'+JSON.stringify({templateId:t.templateId,docKey:t.docKey,version:t.version,fingerprint:template.fingerprint,nodeModelVersion:t.nodeModelVersion})+',"data":');await data(t.globalSchema,await get(input,'data'),'/data',null);await write(',"sections":'+'[');let i=0;
  for(const [instance,e]of entries){if(i++)await write(',');const key=await scalar(await get(e.value,'sectionKey'),e.path+'/sectionKey') as string;const s=t.sections.find(s=>s.sectionKey===key)!;await section(s,e.value,e.path,{sectionKey:key,instanceKey:instance});}await write(']}');
 }
 try{await walk();await options.images.seal();collecting=false;await walk();return {ok:true,value:summary,warnings:[]};}
 catch(e){if(e instanceof InputFailure)return {ok:false,issues:[{code:e.code,path:e.path,message:e.message}],warnings:[]};throw e;}finally{if(!sharedAccess)access.clear();}
}
