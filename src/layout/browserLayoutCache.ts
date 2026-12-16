import type {MeasuredLine} from './measureText.js';
import type {TextBlock,TextStyle} from '../composition/resolvedDocument.js';

export interface RowShift {cell:number;line:number;delta:number}
export interface TableCut {
 from:number; capacity:number; header:number; cut:number; paintTo:number;
 requiredRows:number; shifts:RowShift[]; restartRow?:number;
}
type Plan={rows:string[];cuts:TableCut[]};

// Scoped to one editor Worker. Store serialized values so later layout or
// preview consumers cannot mutate another revision's measurements.
export class BrowserLayoutCache {
 private lines=new Map<string,string>();
 private bytes=0;
 private textWidths=new Map<string,number>();
 private widthBytes=0;
 private plans=new Map<string,Plan>();
 private planBytes=new Map<string,number>();
 private totalPlanBytes=0;
 readonly stats={measuredBlocks:0,reusedBlocks:0,replayedCuts:0};

 textWidth(font:string,size:number,text:string){
  if(text.length>1024)return;
  const key=JSON.stringify([font,size,text]);
  const width=this.textWidths.get(key);
  if(width!==undefined){this.textWidths.delete(key);this.textWidths.set(key,width);}
  return width;
 }

 rememberTextWidth(font:string,size:number,text:string,width:number){
  if(text.length>1024)return;
  const key=JSON.stringify([font,size,text]);
  if(this.textWidths.delete(key))this.widthBytes-=2*key.length+64;
  while(this.widthBytes+2*key.length+64>2*1024*1024||this.textWidths.size>=8192){
   const oldest=this.textWidths.keys().next().value!;
   this.widthBytes-=2*oldest.length+64;this.textWidths.delete(oldest);
  }
  this.textWidths.set(key,width);this.widthBytes+=2*key.length+64;
 }

 async measure(node:TextBlock,style:TextStyle,width:number,fontId:string,compute:()=>Promise<MeasuredLine[]>):Promise<MeasuredLine[]>{
  const key=JSON.stringify([node,style,width,fontId]);
  const cached=this.lines.get(key);
  if(cached!==undefined){
   this.lines.delete(key);this.lines.set(key,cached);
   this.stats.reusedBlocks++;
   return JSON.parse(cached);
  }
  this.stats.measuredBlocks++;
  const result=await compute(),serialized=JSON.stringify(result);
  const cost=2*(key.length+serialized.length)+128,limit=32*1024*1024;
  if(cost>limit)return result;
  while(this.lines.size&&(this.bytes+cost>limit||this.lines.size>=8192)){
   const oldest=this.lines.keys().next().value!;
   this.bytes-=2*(oldest.length+this.lines.get(oldest)!.length)+128;
   this.lines.delete(oldest);
  }
  const existing=this.lines.get(key);
  if(existing!==undefined)this.bytes-=2*(key.length+existing.length)+128;
  this.lines.set(key,serialized);this.bytes+=cost;
  return result;
 }

 previous(tableId:string){return this.plans.get(tableId);}
 save(tableId:string,rows:string[],cuts:TableCut[]){
  const cost=256+rows.reduce((n,row)=>n+64+row.length*2,0)+
   cuts.reduce((n,cut)=>n+208+cut.shifts.length*96,0);
  const limit=4*1024*1024;
  if(cost>limit)return;
  const evict=(id:string)=>{
   this.totalPlanBytes-=this.planBytes.get(id)??0;this.planBytes.delete(id);this.plans.delete(id);
  };
  evict(tableId);
  while(this.plans.size&&this.totalPlanBytes+cost>limit)evict(this.plans.keys().next().value!);
  this.plans.set(tableId,{rows,cuts});this.planBytes.set(tableId,cost);this.totalPlanBytes+=cost;
 }
}
