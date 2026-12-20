import {composeDocument,prepareGeneration} from '../../dist/index.js';
import {layoutBrowserOpening} from '../../dist/browser/preview.js';

// Synthetic, fixed 64-row window. The Worker clips both document sizes here.
export function sample(){
 const pt=value=>({unit:'pt',value});
 const table={id:'table',type:'table',props:{headerRowCount:0,repeatHeaderRows:false},
  columns:Array.from({length:3},()=>({width:pt(174.42519685039372)})),rowIds:[]};
 const nodes={table},rootIds=['table'];
 const paragraph=(id,text)=>{
  nodes[id]={id,role:{role:'paragraph'},type:'text-block',props:{textStyleId:'body'},
   children:[text===null?{type:'field-ref',id:id+'i',scope:'section',key:'detail'}:{id:id+'i',type:'text',text}]};
  return id;
 };
 for(let i=0;i<64;i++){
  const id='r'+i,values=i===0?['รายการ','จำนวน','รวม (บาท)']:[i===1?null:'สินค้า '+i,String(i*2),String(i*75)];
  table.rowIds.push(id);
  nodes[id]={id,type:'table-row',props:{allowBreak:true},cellIds:values.map((text,columnIndex)=>{
   const cell=id+'c'+columnIndex;
   nodes[cell]={id:cell,type:'table-cell',props:{columnIndex},childIds:[paragraph(cell+'p',text)]};
   return cell;
  })};
 }
 for(let i=0;i<6;i++)rootIds.push(paragraph('after'+i,'ท้ายตาราง'));
 const page={size:'A4',orientation:'portrait',margin:{top:pt(36),right:pt(36),bottom:pt(36),left:pt(36)}};
 const definition={schemaVersion:2,nodeModelVersion:20,templateId:'trial',version:1,name:'Synthetic table',docKey:'trial',
  book:{contentSlot:'body',defaultPageLayoutId:'paper'},pageLayouts:{paper:{page}},
  styles:{body:{font:{kind:'library',weight:400,style:'normal',releaseId:'11111111-1111-4111-8111-111111111111'},fontSize:pt(12),lineHeightPt:18}},
  examples:[],globalSchema:{type:'object',fields:{}},
  sections:[{id:'section',sectionKey:'S0001',pageLayoutId:'paper',nameBase:'Body',label:'Body',
   source:{kind:'authored',repeats:[],fragment:{nodes,rootIds}},
   inputSchema:{type:'object',fields:{detail:{type:'string',required:true}}}}]};
 const input={docKey:definition.docKey,sections:[{sectionKey:'S0001',instanceKey:'S1',data:{detail:'ตัวอย่าง'}}]};
 const compose=()=>{
  const t={definition,fingerprint:''},p=prepareGeneration(t,input);
  if(!p.ok)throw Error(JSON.stringify(p.issues));
  const r=composeDocument(t,p.value);
  if(!r.ok)throw Error(JSON.stringify(r.issues));
  return r.value;
 };
 return {definition,src:nodes.r0c0p,compose};
}

export const font={fontId:()=> 'regular',shape:async t=>({glyphs:[{advancePt:t.length*5}],inkLeftPt:0,inkRightPt:t.length*5,ascentPt:12,descentPt:4}),breaks:async t=>Array.from({length:t.length},(_,i)=>i+1)};
export const reference=async(doc,runtime=font)=>{
const results=[];
const count=await layoutBrowserOpening(doc,runtime,new AbortController().signal,async (draw,step)=>results.push({p:draw.pages.at(-1),step}));
if(count!==2)throw Error('unavailable '+count);
return results;
};