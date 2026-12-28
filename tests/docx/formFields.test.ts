import {expect,it} from 'vitest';
import {pagePieces,packageFields,inlineTankTotal,tankTotal} from '../../src/docx/form-fields.js';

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

it('addresses the physical Word quantity column without summing identifiers or weight',()=>{
 const grid:any={rowIds:[]},d:any={nodes:{},sourceMap:{}};
 function row(id:string,values:string[],itemIndex?:number){
  grid.rowIds.push(id);d.sourceMap[id]={itemIndex};
  d.nodes[id]={type:'table-row',cellIds:values.map((text,j)=>{
   const key=id+j;
   d.nodes[key]={type:'table-cell',childIds:[key+'text']};
   d.nodes[key+'text']={type:'text-block',children:[{type:'text',text}]};
   return key;
  })};
 }
 row('head',['Name','Packages','KGM']);
 row('a',['PO 100','(','3','ISO TANK )\nUN 1993','21,940'],0);
 row('b',['PO 123','(','2','ISO TANK )\nSUNMIDE 305-70X','900'],1);
 const detached=tankTotal(d,grid,'FDGrid0Rows');
 expect(detached?.pieces[1]?.code).toContain('SUM(FDGrid0Rows C:C)');
 expect(detached?.text).toBe('( TOTAL : FIVE TANKS, CYLINDRICAL ONLY )');
 row('summary',['','( TOTAL : FIVE TANKS, CYLINDRICAL ONLY )','']);
 expect(tankTotal(d,grid,'FDGrid0Rows')).toBeUndefined();
 const total=inlineTankTotal(d,grid);
 expect(total?.pieces[1]?.code).toContain('SUM(C:C)');
 expect(total?.pieces.map(p=>p.text).join('')).toBe(total?.text);
 row('other',['','','UN 9876']);
 expect(inlineTankTotal(d,grid)).toBeUndefined();
});

it('sums one quantity per group only when the detail leaves its ordinal empty',()=>{
 const d:any={nodes:{}};
 const table:any={columns:[{},{},{},{},{}],props:{headerRowCount:1},rowIds:['heading'],rowGroups:[]};
 for(const [i,qty] of ['45','52'].entries()){
  const row='prefix'+i,detail='detail'+i;
  table.rowIds.push(row,detail);
  table.rowGroups.push({prefixRowIds:[row],rowIds:[row,detail],firstMemberRowId:detail});
  d.nodes[row]={id:row,type:'table-row',cellIds:['empty',row+'q',row+'u','empty','empty']};
  d.nodes[detail]={id:detail,type:'table-row',cellIds:['empty','empty','merged']};
  for(const [key,value] of [['q',qty],['u','COIL']]){
   d.nodes[row+key]={type:'table-cell',props:{},childIds:[row+key+'t']};
   d.nodes[row+key+'t']={type:'text-block',children:[{type:'text',text:value}]};
  }
 }
 d.nodes.empty={type:'table-cell',props:{},childIds:[]};
 d.nodes.merged={type:'table-cell',props:{colSpan:3},childIds:['detailText']};
 const fields=()=>packageFields(d,table,'FDGrid0Rows');
 const label='SAY : NINETY-SEVEN COIL ONLY.';
 expect(fields().get(label)?.map(p=>p.text).join('')).toBe(label);
 expect(fields().get(label)?.[1]?.code).toContain('SUM(FDGrid0Rows B:B)');
 d.nodes.detail1.cellIds[1]='prefix1q';
 expect(fields().size).toBe(0);
 d.nodes.detail1.cellIds[1]='empty';
 d.nodes.prefix1ut.children[0].text='BOX';
 expect(fields().size).toBe(0);
});
