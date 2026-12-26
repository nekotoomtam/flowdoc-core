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
export function packageFields(d:ResolvedDocument,table:Table,bookmark:string){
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
  add(ordinary.text(),[{text:'SAY : '},words,{text:' '+unit+' ONLY.'}]);
  if(rectangular)add(tank.text(),[{text:'SAY '},{text:String(total),code:'='+sum+' \\# "0"'},{text:' : '},words,
   {text:' TANK'},{text:total===1?'':'S',code:'=ABS('+sum+'-1) \\# "\'S\';\'S\';\'\'"'},{text:', RECTANGULAR ONLY.'}]);
 }
 return candidates;
}
