import {toPt} from '../composition/resolvedDocument.js';
import type {ResolvedDocument,CellPadding} from '../composition/resolvedDocument.js';
import {measureStyledCell} from './measureStyledCell.js';
import {fontIdForStyle} from '../fonts/selection.js';
import {measureText} from './measureText.js';
import type {MeasuredLine} from './measureText.js';
import {LayoutError} from './textFlow.js';
import type {TextRuntime} from './textFlow.js';
import {measureRule} from './line.js';
import {frameBox} from '../composition/frame.js';
export type MeasuredCellItem=
 | {kind:'rule';nodeId:string;heightPt:number;rule:ReturnType<typeof measureRule>}
 | {kind:'text-line';nodeId:string;heightPt:number;line:MeasuredLine}
 | {kind:'image-frame';nodeId:string;heightPt:number;frameWidth:number;align:'left'|'center'|'right';resourceId:string}
 | {kind:'frame';nodeId:string;heightPt:number;box:ReturnType<typeof frameBox>;items:MeasuredCellItem[]};
export interface PaddingPt {top:number;right:number;bottom:number;left:number}
export function resolveCellPadding(padding?:CellPadding):PaddingPt {
 const side=(key:keyof PaddingPt)=>padding?.[key]===undefined?4:toPt(padding[key]);
 return {top:side('top'),right:side('right'),bottom:side('bottom'),left:side('left')};
}
export async function measureCellContent(d:ResolvedDocument,childIds:string[],contentWidth:number,runtime:TextRuntime,rowId?:string):Promise<MeasuredCellItem[]> {
 const items:MeasuredCellItem[]=[];
 for(const id of childIds){const n=d.nodes[id];
  if(n?.type==='text-block'){
   const inset=n.props.outline?2:0,width=contentWidth-2*inset;
   if(inset&&width<=0)throw new LayoutError(id,'Text outline exceeds cell content width');
   const style=d.styles[n.props.textStyleId]!;
   // A compact band counter occupies one line. Its ink is shaped after pagination.
   if(n.props.pageFieldLayout==='compact'){
    items.push({kind:'text-line',nodeId:id,heightPt:style.lineHeightPt,line:{heightPt:style.lineHeightPt}});
    continue;
   }
   const plain=()=>measureText(n,style,width,runtime);
   const styled=n.children.some(c=>c.type==='text'&&(c.textStyleId||c.styleOverride));
   const cache=runtime.browserCache;
   const lines=styled?await measureStyledCell(n,d.styles,width,runtime):
    cache&&n.children.every(c=>c.type==='text'||c.type==='line-break')
     ?await cache.measure(n,style,width,fontIdForStyle(style,runtime),plain,rowId):await plain();
   for(const measured of lines){
    // Align within the padded cell, using ink bounds rather than character count.
    const remaining=width-(measured.occupiedWidthPt??0),offset=inset+(n.props.textAlign==='center'?remaining/2:n.props.textAlign==='right'?remaining:0);
    if(offset && measured.runs)for(const run of measured.runs)run.bounds.xPt+=offset;
    const line=offset&&measured.run?{...measured,run:{...measured.run,bounds:{...measured.run.bounds,xPt:measured.run.bounds.xPt+offset}}}:measured;
    items.push({kind:'text-line',nodeId:id,heightPt:line.heightPt,line});
   }
  }
  else if(n?.type==='line'){
   const rule=measureRule(n,contentWidth);
   items.push({kind:'rule',nodeId:id,heightPt:rule.height,rule});
  }else if(n?.type==='image'){
   const frameWidth=toPt(n.props.width),heightPt=toPt(n.props.height);
   if(frameWidth>contentWidth+1e-6)throw new LayoutError(id,'Image frame exceeds cell content width');
   items.push({kind:'image-frame',nodeId:id,heightPt,frameWidth,align:n.props.align??'left',resourceId:n.props.resourceId});
  }else if(n?.type==='frame'){
   const box=frameBox(n,contentWidth);
   if(!box.fits)throw new LayoutError(id,'Frame exceeds available width or fixed height');
   const children=await measureCellContent(d,n.childIds,box.innerWidth,runtime,rowId);
   const heightPt=box.fixedHeight??Math.max(box.minHeight,box.top+box.bottom+children.reduce((sum,line)=>sum+line.heightPt,0));
   items.push({kind:'frame',nodeId:id,heightPt,box,items:children});
  }else throw new LayoutError(id,'Unsupported cell content');
 }
 return items;
}
