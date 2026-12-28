import {PackageTotal,englishInteger} from '../data/computedValues.js';
import type {ResolvedDocument,Table,TextBlock} from '../composition/resolvedDocument.js';

export type Piece={text:string;code?:string};
export function pagePieces(node:TextBlock,text:string):Piece[]|undefined{
 const pieces:Piece[]=[];
 let rest=text;
 for(const c of node.children){
  if(c.type==='text'){
   if(!rest.startsWith(c.text))return;
   pieces.push({text:c.text});rest=rest.slice(c.text.length);
  }else if(c.type==='system-page-field'){
   const digits=/^\d+/.exec(rest)?.[0];
   if(!digits)return;
   pieces.push({text:digits,code:{current:'PAGE',total:'NUMPAGES',sectionTotal:'SECTIONPAGES'}[c.field]});
   rest=rest.slice(digits.length);
  }else return;
 }
 return rest?undefined:pieces;
}

// Require a complete repeated numeric column, a separate uniform unit,
// and an exact match to the Core total. Never sum free-form descriptions.
function groupedPackageFields(d:ResolvedDocument,table:Table,bookmark:string){
 const candidates=new Map<string,Piece[]|null>();
 const groups=table.rowGroups??[],ids=table.rowIds.slice(table.props.headerRowCount);
 const grouped=groups.flatMap(g=>g.rowIds);
 if(!groups.length||grouped.length!==ids.length||ids.some((id,i)=>id!==grouped[i])||
    groups.some(g=>g.empty||g.prefixRowIds.length!==1||g.prefixRowIds[0]!==g.rowIds[0]||g.summaryRowId))return candidates;
 const rows=ids.map(id=>d.nodes[id]);
 const prefixes=new Set(groups.map(g=>g.prefixRowIds[0]));
 for(let i=0;i<Math.min(26,table.columns.length-1);i++){
  const total=new PackageTotal();
  let sum=0,suffix='';
  const valid=rows.every(row=>{
   if(row?.type!=='table-row')return false;
   // Word addresses merged rows by cell ordinal. Never include a detail
   // that might add a second number to the quantity column.
   const cell=d.nodes[row.cellIds[i]??''];
   if(cell?.type!=='table-cell'||(cell.props.columnIndex??i)!==i||(cell.props.colSpan??1)!==1)return false;
   if(!prefixes.has(row.id))return cell.childIds.length===0;
   const unit=d.nodes[row.cellIds[i+1]??''];
   if(unit?.type!=='table-cell'||unit.childIds.length!==1||cell.childIds.length!==1)return false;
   const amount=d.nodes[cell.childIds[0]!],label=d.nodes[unit.childIds[0]!];
   if(amount?.type!=='text-block'||label?.type!=='text-block'||amount.children.length!==1||label.children.length!==1)return false;
   const q=amount.children[0],u=label.children[0];
   if(q?.type!=='text'||u?.type!=='text'||!/^[A-Za-z ]+$/.test(u.text)||!total.add(q.text,u.text))return false;
   suffix=' '+u.text.trim().replace(/ +/g,' ').toUpperCase()+' ONLY.';
   sum+=Number(q.text.replaceAll(',',''));
   return sum<=999999;
  });
  if(!valid)continue;
  const label=total.text(),col=String.fromCharCode(65+i);
  candidates.set(label,candidates.has(label)?null:[{text:'SAY : '},{text:label.slice('SAY : '.length,-suffix.length),code:'=SUM('+bookmark+' '+col+':'+col+') \\* CardText \\* Upper'},{text:suffix}]);
 }
 return candidates;
}

export function packageFields(d:ResolvedDocument,table:Table,bookmark:string){
 if(table.rowGroups?.length)return groupedPackageFields(d,table,bookmark);
 const candidates=new Map<string,Piece[]|null>();
 for(let i=0;i<table.columns.length&&i<26;i++){
  const ordinary=new PackageTotal(),tank=new PackageTotal('rectangularTank');
  let total=0,count=0,rectangular=true,unit='',valid=true;
  for(const id of table.rowIds.slice(table.props.headerRowCount)){
   const row=d.nodes[id];
   if(row?.type!=='table-row'||row.cellIds.length!==table.columns.length){valid=false;break;}
   const cell=d.nodes[row.cellIds[i]!];
   if(cell?.type!=='table-cell'){valid=false;break;}
   if(!cell.childIds.length)continue;
   // Empty paragraphs can be vertical spacers between amount and unit.
   const values=cell.childIds.filter(key=>{
    const node=d.nodes[key];
    return node?.type!=='text-block'||node.children.length>0;
   }).map(key=>{
    const block=d.nodes[key];
    return block?.type==='text-block'&&block.children.length===1&&block.children[0]?.type==='text'?block.children[0].text.trim():'';
   });
   const [qty,label]=values;
   if(d.sourceMap[id]?.itemIndex===undefined||d.sourceMap[id]?.groupId!==undefined||values.length!==2||!qty||!label||!(/^[A-Za-z ]+$/.test(label))||!ordinary.add(qty,label)){valid=false;break;}
   rectangular=rectangular&&tank.add(qty,label);
   total+=Number(qty.replaceAll(',',''));unit=label.toUpperCase();count++;
  }
  if(!valid||!count||total>999999)continue;
  const column=String.fromCharCode(65+i);
  const sum='SUM('+bookmark+' '+column+':'+column+')';
  const words={text:englishInteger(String(total)),code:'='+sum+' \\* CardText \\* Upper'};
  const add=(label:string,pieces:Piece[])=>candidates.set(label,candidates.has(label)?null:pieces);
  const label=ordinary.text(),suffix=' '+unit+' ONLY.';
  add(label,[{text:'SAY : '},{...words,text:label.slice('SAY : '.length,-suffix.length)},{text:suffix}]);
  if(rectangular)add(tank.text(),[{text:'SAY '},{text:String(total),code:'='+sum+' \\# "0"'},{text:' : '},words,
   {text:' TANK'},{text:total===1?'':'S',code:'=ABS('+sum+'-1) \\# "\'S\';\'S\';\'\'"'},{text:', RECTANGULAR ONLY.'}]);
 }
 return candidates;
}

// Word addresses cells by their ordinal within a row, even with gridSpan.
// Accept a sum only when all other rows leave that ordinal nonnumeric.
export function inlineTankTotal(d:ResolvedDocument,table:Table){
 return tankTotal(d,table);
}

// A separate closing Area is outside the table in Word. Address its
// quantity column through the native grid bookmark instead of the host.
export function tankTotal(d:ResolvedDocument,table:Table,bookmark?:string){
 const total=new PackageTotal('cylindricalTank');
 let ordinal=-1,count=0;
 const rows=table.rowIds.map(id=>{
  const row=d.nodes[id];
  if(row?.type!=='table-row')return [];
  return row.cellIds.map(key=>{
   const cell=d.nodes[key];
   if(cell?.type!=='table-cell')return '';
   return cell.childIds.map(child=>{
    const b=d.nodes[child];
    return b?.type==='text-block'?b.children.map(v=>v.type==='text'?v.text:'').join('').trim():'';
   }).join('\n');
  });
 });
 const repeat=(i:number)=>d.sourceMap[table.rowIds[i]!]?.itemIndex!==undefined;
 for(const [i,row] of rows.entries()){
  if(!repeat(i))continue;
  const j=row.findIndex((value,k)=>value==='('&&/^ISO TANK \)(?:\n|$)/i.test(row[k+2]??''))+1;
  if(j<1||j>=26||ordinal!==-1&&ordinal!==j||!total.add(row[j],'ISO TANK'))return;
  ordinal=j;count+=Number(row[j]!.replaceAll(',',''));
 }
 if(ordinal<0||count>999999||rows.some((row,i)=>!repeat(i)&&/\d/.test(row[ordinal]??'')))return;
 const text=total.text(),r=rows.findIndex(row=>row.includes(text));
 if(bookmark?r>=0:r<0||rows[r]![ordinal]===text)return;
 const column=String.fromCharCode(65+ordinal),sum='SUM('+(bookmark?bookmark+' ':'')+column+':'+column+')';
 const words=text.slice(10,text.indexOf(' TANK'));
 return {text,row:r,cell:rows[r]?.indexOf(text)??-1,pieces:[
  {text:'( TOTAL : '},{text:words,code:'='+sum+' \\* CardText \\* Upper'},
  {text:' TANK'},{text:count===1?'':'S',code:'=ABS('+sum+'-1) \\# "\'S\';\'S\';\'\'"'},
  {text:', CYLINDRICAL ONLY )'}
 ]};
}
