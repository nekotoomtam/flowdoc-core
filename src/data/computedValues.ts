import type {ComputedText, ObjectSchema} from '../template/types.js';
import {keys, object, own} from '../template/checks.js';

export function isComputedText(value: unknown, schema: ObjectSchema): value is ComputedText {
 if(!object(value)||!object(value.inputs)||!keys(value.inputs,['quantity','unit']))return false;
 if(value.calculation==='packageTotalInWords'){
  if(!keys(value,['calculation','inputs','arrayField'])||typeof value.arrayField!=='string'||!own(schema.fields,value.arrayField))return false;
  const array=schema.fields[value.arrayField];
  if(array?.type!=='array'||!object(array.items)||!object(array.items.fields))return false;
  schema=array.items;
 }else if(value.calculation!=='packageQuantityInWords'||!keys(value,['calculation','inputs']))return false;
 const {quantity,unit}=value.inputs;
 if(quantity===unit)return false;
 return [quantity,unit].every(key=>typeof key==='string'&&own(schema.fields,key)
   &&schema.fields[key]?.type==='string'&&!schema.fields[key].computed);
}

const small=['ZERO','ONE','TWO','THREE','FOUR','FIVE','SIX','SEVEN','EIGHT','NINE','TEN','ELEVEN','TWELVE','THIRTEEN','FOURTEEN','FIFTEEN','SIXTEEN','SEVENTEEN','EIGHTEEN','NINETEEN'];
const tens=['','','TWENTY','THIRTY','FORTY','FIFTY','SIXTY','SEVENTY','EIGHTY','NINETY'];
const scales=['','THOUSAND','MILLION','BILLION','TRILLION','QUADRILLION'];

function groupWords(group:number):string {
 const parts:string[]=[];
 if(group>=100)parts.push(small[Math.floor(group/100)]!,'HUNDRED');
 const rest=group%100;
 if(rest>=20)parts.push(tens[Math.floor(rest/10)]!);
 if(rest&&rest<20)parts.push(small[rest]!);
 else if(rest%10)parts.push(small[rest%10]!);
 return parts.join(' ');
}

/** Empty input has no result. Undefined means the quantity is invalid. */
export function calculateComputedText(quantity:unknown,unit:unknown):string|undefined {
 if(typeof quantity!=='string'||typeof unit!=='string')return undefined;
 const digits=quantity.trim().replaceAll(',','').replace(/^0+(?=\d)/,'');
 if(!digits)return quantity.trim()===''?'':undefined;
 if(!/^\d{1,15}$/.test(digits))return undefined;
 const label=unit.trim().replace(/\s+/g,' ').toUpperCase();
 return 'SAY 1 : '+englishInteger(digits)+(label?' '+label:'')+' ONLY.';
}

export function englishInteger(digits:string):string {
 const parts:string[]=[];
 for(let end=digits.length,scale=0;end>0;end-=3,scale++){
  const group=Number(digits.slice(Math.max(0,end-3),end));
  if(group)parts.unshift([groupWords(group),scales[scale]].filter(Boolean).join(' '));
 }
 return parts.join(' ')||small[0]!;
}

/** A section total must never silently combine different units or round a quantity. */
export class PackageTotal {
 private total=0;
 private unit='';
 add(quantity:unknown,unit:unknown):boolean {
  if(typeof quantity!=='string'||typeof unit!=='string')return false;
  const q=quantity.trim(),label=unit.trim().replace(/\s+/g,' ').toUpperCase();
  if(!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(q)||!label||this.unit&&this.unit!==label)return false;
  const sum=this.total+Number(q.replaceAll(',',''));
  if(!Number.isSafeInteger(sum)||sum>=1e15)return false;
  this.total=sum;this.unit=label;
  return true;
 }
 text():string {
  const words=englishInteger(String(this.total)).replace(/\b(TWENTY|THIRTY|FORTY|FIFTY|SIXTY|SEVENTY|EIGHTY|NINETY) (ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE)\b/g,'$1-$2');
  return this.unit?'SAY : '+words+' '+this.unit+' ONLY.':'';
 }
}
