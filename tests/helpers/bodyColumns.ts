import {sectionTemplate} from './sections.js';
import {composeDocument,prepareGeneration,validateTemplate} from '../../src/index.js';
import {imageId} from '../docx/imageFixtures.js';

export const pt=(value:number)=>({unit:'pt' as const,value});
export const paragraph=(id:string,text:string)=>({id,type:'text-block',role:{role:'paragraph'},props:{textStyleId:'body'},children:[{id:id+'-inline',type:'text',text}]});
export function columnTemplate(lines=1){
 const t=sectionTemplate(),section=t.sections[0];
 t.areaFormats={};t.sections=[section];
 section.inputSchema.fields.recipient={type:'string',required:true};
 t.globalSchema.fields.logo={type:'image',required:true};
 const {nodes,rootIds}=section.source.fragment;
 rootIds.push('pair','after','items');
 nodes.pair={id:'pair',type:'columns',props:{gap:pt(15)},columns:[
  {weight:60,childIds:[]},{weight:40,childIds:['recipient','mark','divider']},
 ]};
 for(let i=0;i<lines;i++){
  const id='line-'+i;
  nodes.pair.columns[0].childIds.push(id);
  nodes[id]=paragraph(id,'Item '+i);
 }
 nodes.recipient={...paragraph('recipient',''),children:[{id:'who',type:'field-ref',scope:'section',key:'recipient'}]};
 nodes.mark={id:'mark',type:'image',props:{width:pt(50),height:pt(25),source:{scope:'global',key:'logo'}}};
 nodes.divider={id:'divider',type:'line',props:{thickness:pt(1)}};
 nodes.after=paragraph('after','After columns');
 nodes.items={id:'items',type:'table',props:{headerRowCount:0,repeatHeaderRows:false},columns:[{width:pt(180)}],rowIds:['row']};
 nodes.row={id:'row',type:'table-row',props:{allowBreak:true},cellIds:['cell']};
 nodes.cell={id:'cell',type:'table-cell',props:{},childIds:['amount']};
 nodes.amount=paragraph('amount','Total');
 return t;
}
export function columnRequest(t:any){
 return {docKey:t.docKey,data:{projectName:'Quotation',logo:imageId},
  sections:[{sectionKey:'intro',instanceKey:'one',data:{recipient:'Customer'}}]};
}
export function result<T>(r:{ok:true;value:T}|{ok:false}):T {
 if(!r.ok)throw new Error(JSON.stringify(r));
 return r.value;
}
export function columnDocument(t=columnTemplate()){
 const v=result(validateTemplate(JSON.parse(JSON.stringify(t))));
 const snapshot=result(prepareGeneration(v,columnRequest(t)));
 return result(composeDocument(v,snapshot));
}

export function laneTable(count=1){
 const t=columnTemplate(),f=t.sections[0].source.fragment;
 f.rootIds=f.rootIds.filter((id:string)=>id!=='items');
 f.nodes.pair.columns[1].childIds.push('items');
 f.nodes.items.columns=[{width:pt(80)},{width:pt(60)}];
 for(let i=0;i<count;i++){
  const row=i?'row-'+i:'row',cell=i?'cell-'+i:'cell',amount=i?'amount-'+i:'amount';
  if(i)f.nodes.items.rowIds.push(row);
  f.nodes[row]={...f.nodes.row,id:row,cellIds:[cell,'price-'+i]};
  f.nodes[cell]={...f.nodes.cell,id:cell,childIds:[amount]};
  f.nodes[amount]=paragraph(amount,'Total '+i);
  f.nodes['price-'+i]={...f.nodes.cell,id:'price-'+i,childIds:['value-'+i]};
  f.nodes['value-'+i]=paragraph('value-'+i,'100');
 }
 return t;
}
