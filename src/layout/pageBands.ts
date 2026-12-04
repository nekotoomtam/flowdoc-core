import {measureRule,ruleBorder} from './line.js';
import {strokePaintProps} from '../composition/strokeStyle.js';
import {measurePageFieldText,type RelativePageField} from './measurePageFieldText.js';
import type {ResolvedBand,TextBlock,TextStyle} from '../composition/resolvedDocument.js';
import {toPt} from '../composition/resolvedDocument.js';
import type {BandMode} from '../template/types.js';
import type {GlyphRun,DrawImage} from '../pdf/drawContract.js';
import type {PdfImageMetadata} from '../pdf/streamResources.js';
import {LayoutError,type TextRuntime} from './textFlow.js';
import {measureText} from './measureText.js';
import {cellTableFlow} from './cellTableFlow.js';
import {measureCellContent,type MeasuredCellItem} from './measureCellContent.js';
import type {ResolvedDocument} from '../composition/resolvedDocument.js';
export interface MeasuredBand {fills:NonNullable<import('../pdf/drawContract.js').DrawPage['fills']>;borders:import("../pdf/drawContract.js").Border[];heightPt:number;commands:GlyphRun[];images:DrawImage[];pageFields:RelativePageField[];numberBlocks:Set<string>;pageTexts:Omit<import('../pdf/drawContract.js').PageText,'pageIndex'|'sectionId'>[]}
export function selectPageBands(modes:{headerMode?:BandMode;footerMode?:BandMode},role:string,index:number):{header:boolean;footer:boolean}{
 const show=(mode:BandMode='all')=>role==='body'&&(mode==='all'||mode==='first'&&index===0||mode==='continuation'&&index>0);
 return {header:show(modes.headerMode),footer:show(modes.footerMode)};
}
export async function measurePageBand(b:ResolvedBand,styles:Record<string,TextStyle>,widthPt:number,runtime:TextRuntime,images:PdfImageMetadata,pageHeightPt=842):Promise<MeasuredBand>{
 const out:MeasuredBand={fills:[],borders:[],heightPt:0,commands:[],images:[],pageFields:[],pageTexts:[],numberBlocks:new Set()};let serial=0;
 const contentDocument={nodes:b.nodes,styles,sourceMap:b.sourceMap} as ResolvedDocument;
 function emitCompactPageText(node:TextBlock,xPt:number,yPt:number,widthPt:number):number{
  const style=styles[node.props.textStyleId]!;
  out.numberBlocks.add(node.id);
  out.pageTexts.push({node,style,xPt,yPt,widthPt});
  return style.lineHeightPt;
 }
 function emitImage(nodeId:string,resourceId:string,align:string|undefined,fw:number,fh:number,x:number,y:number,width:number){
  const image=Object.hasOwn(images,resourceId)?images[resourceId]:undefined;
  if(!image)return;
  const scale=Math.min(fw/image.width,fh/image.height),w=image.width*scale,h=image.height*scale;
  const dx=align==='right'?width-fw:align==='center'?(width-fw)/2:0;
  out.images.push({nodeId,resourceId,xPt:x+dx+(fw-w)/2,yPt:y+(fh-h)/2,widthPt:w,heightPt:h});
 }
 type Outlines=Map<string,{left:number;right:number;top:number;bottom:number}>;
 function emitItem(item:MeasuredCellItem,left:number,y:number,available:number,outlines:Outlines){
  if(item.kind==='frame'){
   const {box}=item,half=box.stroke.widthPt/2;
   const x1=left+half,x2=left+box.width-half,y1=y+half,y2=y+item.heightPt-half;
   for(const [x1Pt,y1Pt,x2Pt,y2Pt] of [[x1,y1,x2,y1],[x2,y1,x2,y2],[x1,y2,x2,y2],[x1,y1,x1,y2]] as const)
    out.borders.push({nodeId:item.nodeId,x1Pt,y1Pt,x2Pt,y2Pt,...strokePaintProps(box.stroke)});
   let childY=y+box.top;
   for(const child of item.items){
    emitItem(child,left+box.left,childY,box.innerWidth,outlines);
    childY+=child.heightPt;
   }
   return;
  }
  if(item.kind==='text-line'){
   const node=b.nodes[item.nodeId];
   if(node?.type==='text-block'&&node.props.outline){
    const box=outlines.get(node.id),bottom=y+item.heightPt-.25;
    if(box)box.bottom=bottom;
    else outlines.set(node.id,{left:left+.25,right:left+available-.25,top:y+.25,bottom});
   }
   if(node?.type==='text-block'&&node.props.pageFieldLayout==='compact'){
    const inset=node.props.outline?2:0;
    emitCompactPageText(node,left+inset,y,available-2*inset);
    return;
   }
   const run=item.line.run;
   if(run)out.commands.push({...run,id:`band-run-${serial++}`,bounds:{...run.bounds,xPt:left+run.bounds.xPt,yPt:y}});
  }else if(item.kind==='rule'){
   const border=ruleBorder(item.nodeId,item.rule,left,y);if(border)out.borders.push(border);
  }else emitImage(item.nodeId,item.resourceId,item.align,item.frameWidth,item.heightPt,left,y,available);
 }
 function emitOutlines(outlines:Outlines){
  for(const [nodeId,{left,right,top,bottom}] of outlines){
   for(const [x1Pt,y1Pt,x2Pt,y2Pt] of [[left,top,right,top],[right,top,right,bottom],[left,bottom,right,bottom],[left,top,left,bottom]] as const)
    out.borders.push({nodeId,x1Pt,y1Pt,x2Pt,y2Pt,...strokePaintProps({style:'single',widthPt:.5,color:'000000'})});
  }
 }
 const stack=async(ids:string[],x:number,y:number,width:number):Promise<number>=>{let at=y;for(const id of ids){const n=b.nodes[id]!;
  if(n.type==='columns'){const gap=n.props.gap?toPt(n.props.gap):0,remaining=width-gap*(n.columns.length-1),weight=n.columns.reduce((s,c)=>s+c.weight,0);if(remaining<=0||!Number.isFinite(weight))throw new LayoutError(id,'Columns exceed page band width');let cx=x,high=0;for(const c of n.columns){const cw=remaining*c.weight/weight;high=Math.max(high,await stack(c.childIds,cx,at,cw));cx+=cw+gap;}at+=high;}
  else if(n.type==='line'){const m=measureRule(n,width);if(m.stroke.style!=='none'){
   const inset=m.stroke.style==='dotted'?m.stroke.widthPt/2:0;if(inset&&m.width<=inset*2)throw new LayoutError(id,'Stroke exceeds page band line width');
   out.borders.push({nodeId:id,x1Pt:x+m.offset+inset,x2Pt:x+m.offset+m.width-inset,y1Pt:at+m.before+m.thickness/2,y2Pt:at+m.before+m.thickness/2,...strokePaintProps(m.stroke)});
  }at+=m.height;}
  else if(n.type==='text-block'&&n.props.pageFieldLayout==='compact'){at+=emitCompactPageText(n,x,at,width);}
  else if(n.type==='text-block'&&n.children.some(c=>c.type==='system-page-field')){out.numberBlocks.add(n.id);const m=await measurePageFieldText(n,styles[n.props.textStyleId]!,width,runtime);for(const run of m.commands)out.commands.push({...run,id:`band-run-${serial++}`,bounds:{...run.bounds,xPt:x+run.bounds.xPt,yPt:at+run.bounds.yPt}});for(const slot of m.slots)out.pageFields.push({...slot,xPt:x+slot.xPt,yPt:at+slot.yPt});at+=m.heightPt;}
  else if(n.type==='text-block'){for(const line of await measureText(n,styles[n.props.textStyleId]!,width,runtime)){if(line.run)out.commands.push({...line.run,id:`band-run-${serial++}`,bounds:{...line.run.bounds,xPt:x+line.run.bounds.xPt+(n.props.textAlign==='center'?(width-(line.occupiedWidthPt??0))/2:n.props.textAlign==='right'?width-(line.occupiedWidthPt??0):0),yPt:at}});at+=line.heightPt;}}
  else if(n.type==='frame'){
   const [item]=await measureCellContent(contentDocument,[id],width,runtime),outlines:Outlines=new Map();
   emitItem(item!,x,at,width,outlines);
   emitOutlines(outlines);
   at+=item!.heightPt;
  }
  else if(n.type==='table'){
   // Reuse the body grid with a single physical-page budget.
   const start=at;
   const outlines:Outlines=new Map();
   await cellTableFlow(contentDocument,n,runtime,{
    top:start,bottom:pageHeightPt,left:x,availableWidth:width,get y(){return at;},set y(value){at=value;},
    nextPage(){throw new LayoutError(id,'Table exceeds available page band height');},
    fill(xPt,yPt,widthPt,heightPt,color,nodeId){out.fills.push({xPt,yPt,widthPt,heightPt,color,nodeId});},
    border(x1Pt,y1Pt,x2Pt,y2Pt,nodeId,stroke){if(stroke)out.borders.push({x1Pt,y1Pt,x2Pt,y2Pt,nodeId,...strokePaintProps(stroke)});},
    emitItem(item,left,y,width){emitItem(item,left,y,width,outlines);}
   });
   emitOutlines(outlines);
  }
  else if(n.type==='image'){const fw=toPt(n.props.width),fh=toPt(n.props.height);if(fw>width+1e-6)throw new LayoutError(id,'Image frame exceeds page band width');emitImage(id,n.props.resourceId,n.props.align,fw,fh,x,at,width);at+=fh;}
  else throw new LayoutError(id,'Unsupported page band root');
 }return at-y;};
 const measured=await stack(b.rootIds,0,0,widthPt),minimum=styles[b.baseTextStyleId]!.lineHeightPt,s=b.sizing;
 out.heightPt=Math.max(measured,minimum,s?.mode==='content'&&s.minHeight?toPt(s.minHeight):0);
 const ceiling=s?.mode==='fixed'?toPt(s.height):s?.mode==='content'&&s.maxHeight?toPt(s.maxHeight):Infinity;
 if(out.heightPt>ceiling+1e-6)throw new LayoutError(b.rootIds[0]??'page-band','Page band exceeds configured height');
 if(s?.mode==='fixed')out.heightPt=ceiling;
 return out;
}
