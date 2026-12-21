import {createHash} from 'node:crypto';
import {expect,it} from 'vitest';
import {writeCanonicalJson} from '../../src/template/checks.js';

// The byte stream used before incremental hashing, including lexical index order.
function original(v:any):string{
 if(Array.isArray(v))return '['+v.map(original).join(',')+']';
 if(v&&typeof v==='object')return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+original(v[k])).join(',')+'}';
 return JSON.stringify(v);
}

it('preserves canonical UTF-8 across chunks, escaped keys, shared children and long text',()=>{
 const child=JSON.parse('{"2":null,"10":"เลข","__proto__":false}');
 const input={'😀':child,'a"\\\n':[-0,1e-8,'\ud800',true,[],{},'x'.repeat(16381)+'😀','ไทย'.repeat(12000)],z:child};
 const hash=createHash('sha256'),parts:string[]=[];
 writeCanonicalJson(input,part=>{hash.update(part);parts.push(part);});
 expect(parts.length).toBeGreaterThan(1);
 expect(parts.join('')).toBe(original(input));
 expect(hash.digest('hex')).toBe(createHash('sha256').update(original(input)).digest('hex'));
});

it('does not buffer the entire wide node map before the first write',()=>{
 const input=Object.fromEntries(Array.from({length:5000},(_,i)=>['node'+i,{text:'ก😀',value:i}]));
 const lengths:number[]=[];
 writeCanonicalJson(input,part=>lengths.push(part.length));
 expect(lengths.length).toBeGreaterThan(5);
 expect(Math.max(...lengths)).toBeLessThan(16400);
});
