import {expect,it} from 'vitest';
import {pagePieces,packageFields} from '../../src/docx/form-fields.js';

it('keeps literal text around current and section page fields',()=>{
 const node:any={children:[{type:'text',text:'Page '},{type:'system-page-field',field:'current'},
  {type:'text',text:' of '},{type:'system-page-field',field:'sectionTotal'}]};
 expect(pagePieces(node,'Page 1 of 12')?.map(x=>x.code??x.text)).toEqual(['Page ','PAGE',' of ','SECTIONPAGES']);
 expect(pagePieces(node,'Page 1')).toBeUndefined();
});
function totals(lines:string[][]){
 const table:any={rowIds:[],columns:[{}],props:{headerRowCount:0}};
 const d:any={nodes:{},sourceMap:{}};
 for(const [i,cells] of lines.entries()){
  const id='r'+i;
  table.rowIds.push(id);
  d.sourceMap[id]={itemIndex:i};
  d.nodes[id]={type:'table-row',cellIds:[id+'c']};
  d.nodes[id+'c']={type:'table-cell',childIds:cells.map((text,j)=>{
   d.nodes[id+j]={type:'text-block',children:text?[{type:'text',text}]:[]};return id+j;
  })};
 }
 return packageFields(d,table,'FDGrid0Rows');
}
it('scopes quantity formulas to one table and preserves cached words',()=>{
 const map=totals([['4,630','','Carton'],['1','Carton']]);
 expect(map.get('SAY : FOUR THOUSAND SIX HUNDRED THIRTY-ONE CARTON ONLY.')?.[1]?.code).toContain('SUM(FDGrid0Rows A:A)');
 expect(totals([['1','TK']]).has('SAY 1 : ONE TANK, RECTANGULAR ONLY.')).toBe(true);
});
it('does not reinterpret product codes or mixed units as a quantity',()=>{
 expect(totals([['UN 1993'],['( 1 ISO TANK )']]).size).toBe(0);
 expect(totals([['2','Box'],['3','Carton']]).size).toBe(0);
});
