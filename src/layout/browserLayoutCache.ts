import type {MeasuredLine} from './measureText.js';
import type {TextBlock,TextStyle} from '../composition/resolvedDocument.js';

export interface RowShift {cell:number;line:number;delta:number}
export interface TableCut {
 from:number; capacity:number; header:number; cut:number; paintTo:number;
 requiredRows:number; shifts:RowShift[]; restartRow?:number;
}
type Plan={rows:string[];cuts:TableCut[]};

// Plain measurement produces one run per nonempty line. Pack only glyph
// fields, which otherwise repeat six property names for every character.
// Never retain the caller's mutable lines or hand them to another preview.
type PackedGlyph=[number,number,number,number,number,number];
function pack(lines:MeasuredLine[]){
 return JSON.stringify(lines.map(line=>line.run?{...line,run:{...line.run,
  glyphs:line.run.glyphs.map((g):PackedGlyph=>[g.glyphId,g.advancePt,g.offsetXPt,g.offsetYPt,g.clusterStartOffset,g.clusterEndOffset])
 }}:line));
}
function unpack(value:string):MeasuredLine[]{
 // JSON.parse owns every object in this copy. Expand only the packed
 // glyphs, without rebuilding the lines, bounds or runs a second time.
 const lines:MeasuredLine[]=JSON.parse(value);
 for(const line of lines){
  if(!line.run)continue;
  const glyphs=line.run.glyphs;
  for(let i=0;i<glyphs.length;i++){
   const g=glyphs[i] as unknown as PackedGlyph;
   glyphs[i]={glyphId:g[0],advancePt:g[1],offsetXPt:g[2],offsetYPt:g[3],clusterStartOffset:g[4],clusterEndOffset:g[5]};
  }
 }
 return lines;
}

type Scan={blocked:boolean};
type Group={values:Map<string,string>;cost:number;scan:Scan|undefined};
const maxGroups=8192,maxBytes=32*1024*1024;

// Scoped to one editor Worker. Store serialized values so later layout or
// preview consumers cannot mutate another revision's measurements.
export class BrowserLayoutCache {
 constructor(readonly reusePages=false){}
 lastTableEdit:{pages:number;reused:number;patched:boolean;measured:number}|undefined;
 private lines=new Map<string,Group>();
 private scan:Scan|undefined;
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

 // Do not let new misses at the start of a scan evict the entire unread
 // tail. After a completed scan under pressure, release untouched groups.
 // Aborted and superseded previews must not prune a newer scan's cache.
 beginScan(){
  const scan=this.scan={blocked:false};
  return (completed:boolean)=>{
   if(this.scan!==scan)return;
   this.scan=undefined;
   if(completed&&scan.blocked){
    for(const [id,group] of this.lines){
     if(group.scan===scan)break;
     this.lines.delete(id);this.bytes-=group.cost;
    }
   }
  };
 }

 private touch(id:string,group:Group){
  group.scan=this.scan;
  this.lines.delete(id);
  this.lines.set(id,group);
 }

 async measure(node:TextBlock,style:TextStyle,width:number,fontId:string,compute:()=>Promise<MeasuredLine[]>,groupId=node.id):Promise<MeasuredLine[]>{
  // Only plain text and explicit breaks reach this path. Preserve owner
  // identity, exact text, font and width. Alignment happens after measuring.
  const key=JSON.stringify([node.id,node.children.map(c=>c.type==='text'?c.text:null),style,width,fontId]);
  const scan=this.scan,prior=this.lines.get(groupId);
  const cached=prior?.values.get(key);
  if(prior&&cached!==undefined){
   this.touch(groupId,prior);
   this.stats.reusedBlocks++;
   return unpack(cached);
  }
  this.stats.measuredBlocks++;
  const result=await compute();
  if(this.scan!==scan)return result;
  let group=this.lines.get(groupId);
  if(group?.values.has(key))return result;
  const serialized=pack(result),cost=2*(key.length+serialized.length)+128,overhead=2*groupId.length+256;
  if(cost+overhead>maxBytes)return result;
  // A row shares one eviction slot. Each cell / prior edit is still
  // charged separately and can only hit with an exact measurement key.
  while(this.bytes+cost+(group?0:overhead)>maxBytes||(!group&&this.lines.size>=maxGroups)){
   const [id,oldest]=this.lines.entries().next().value!;
   if(scan&&oldest.scan!==scan){scan.blocked=true;return result;}
   this.lines.delete(id);this.bytes-=oldest.cost;
   if(group===oldest)group=undefined;
  }
  if(!group){
   group={values:new Map(),cost:overhead,scan};
   this.bytes+=overhead;
  }
  group.values.set(key,serialized);
  group.cost+=cost;this.bytes+=cost;
  this.touch(groupId,group);
  return result;
 }

 previous(tableId:string){return this.plans.get(tableId);}
 save(tableId:string,rows:string[],cuts:TableCut[]){
  const cost=256+rows.reduce((n,row)=>n+64+row.length*2,0)+
   cuts.reduce((n,cut)=>n+208+cut.shifts.length*96,0);
  const limit=4*1024*1024;
  if(cost>limit)return false;
  const evict=(id:string)=>{
   this.totalPlanBytes-=this.planBytes.get(id)??0;this.planBytes.delete(id);this.plans.delete(id);
  };
  evict(tableId);
  while(this.plans.size&&this.totalPlanBytes+cost>limit)evict(this.plans.keys().next().value!);
  this.plans.set(tableId,{rows,cuts});this.planBytes.set(tableId,cost);this.totalPlanBytes+=cost;return true;
 }
}
