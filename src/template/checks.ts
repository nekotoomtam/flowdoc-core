import type {Issue} from '../result.js';
export const object=(v:unknown):v is Record<string,any>=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);
export const keys=(v:object,allowed:string[])=>Object.keys(v).every(k=>allowed.includes(k));
export const name=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0;
export const text=(v:unknown):v is string=>typeof v==='string'&&v.isWellFormed()&&!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(v);
export const own=(v:object,k:PropertyKey)=>Object.hasOwn(v,k);
export const issue=(code:string,path:string,message='Invalid or unsupported value'):Issue=>({code,path,message});
export function freeze<T>(v:T):T {if(v&&typeof v==='object'){for(const x of Object.values(v))freeze(x);Object.freeze(v);}return v;}
/** Input has passed isJson. Flush between complete JSON tokens so UTF-8 encoding
 * never sees half of a surrogate pair. A single long string may exceed the target. */
export function writeCanonicalJson(input:unknown,write:(chunk:string)=>void):void{
 let chunk='';
 function emit(token:string){
  chunk+=token;
  if(chunk.length>=16384){write(chunk);chunk='';}
 }
 function visit(value:unknown):void{
  if(Array.isArray(value)){
   emit('[');
   for(let i=0;i<value.length;i++){if(i)emit(',');visit(value[i]);}
   emit(']');
  }else if(object(value)){
   emit('{');
   let first=true;
   for(const k of Object.keys(value).sort()){
    if(!first)emit(',');
    first=false;
    emit(JSON.stringify(k));emit(':');visit(value[k]);
   }
   emit('}');
  }else emit(JSON.stringify(value));
 }
 visit(input);
 if(chunk)write(chunk);
}
// Parsed-object callers still have to supply JSON values, not getters, sparse arrays,
// cycles or class instances. Read descriptors before reading property values.
export function isJson(input:unknown):boolean {
 const ancestors=new Set<object>();
 const pending:{value:unknown;leave?:boolean}[]=[{value:input}];
 while(pending.length){
  const {value:v,leave}=pending.pop()!;
  if(leave){ancestors.delete(v as object);continue;}
  if(v===null||typeof v==='boolean'||typeof v==='string')continue;
  if(typeof v==='number'){if(!Number.isFinite(v))return false;continue;}
  if(typeof v!=='object'||(!Array.isArray(v)&&!object(v))||ancestors.has(v))return false;
  // A large node map should not need a second map of property descriptors.
  // A dense array owns its indices and length, with no extra keys.
  const array=Array.isArray(v),names=Reflect.ownKeys(v);
  if(array&&names.length!==v.length+1)return false;
  ancestors.add(v);pending.push({value:v,leave:true});
  for(const k of names){
   if(typeof k!=='string')return false;
   if(array){
    if(k==='length')continue;
    const index=Number(k);
    if(!Number.isSafeInteger(index)||index<0||index>=v.length||String(index)!==k)return false;
   }
   const d=Object.getOwnPropertyDescriptor(v,k);
   if(!d?.enumerable||!('value' in d))return false;
   pending.push({value:d.value});
  }
 }
 return true;
}
