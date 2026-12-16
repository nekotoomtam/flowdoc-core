import {paperSizePt} from '../composition/paperSize.js';
import {measureText} from './measureText.js';
import { toPt } from '../composition/resolvedDocument.js';
import type { ResolvedDocument } from '../composition/resolvedDocument.js';
import type { DrawDocument, DrawPage, Glyph } from '../pdf/drawContract.js';

export interface ShapedText {glyphs:Glyph[];ascentPt:number;descentPt:number;inkLeftPt?:number;inkRightPt?:number;glyphInkBoundsPt?:({left:number;right:number}|null)[]}
export interface TextRuntime {
 /** Opt in only for runtimes supporting eight concurrent short cell measurements. */
 nativeCellBatch?:true;
 browserCache?:import('./browserLayoutCache.js').BrowserLayoutCache;
 checkpoint?():Promise<void>;
 /** Internal, opt-in measurement experiment. Not a document contract or a Word compatibility guarantee. */
 spacingProbe?:{
  lineBox?(nodeId:string,style:import('../composition/resolvedDocument.js').TextStyle):{heightPt:number;baselineOffsetPt:number}|undefined;
  baselineOffsetPt?(nodeId:string,style:import('../composition/resolvedDocument.js').TextStyle,heightPt:number,shape:ShapedText):number|undefined;
  shapedText?(nodeId:string,text:string,fontId:string,sizePt:number,shape:ShapedText):ShapedText;
  rowStrokePt?(tableId:string):number|undefined;
  bodyTopPt?(sectionId:string|undefined):number|undefined;
  bodyBottomPt?(sectionId:string|undefined):number|undefined;
  tableBoundaryPt?(previousTableId:string,nextTableId:string):number|undefined;
  keepTableStart?(headingNodeId:string):boolean;
  paragraphWidowOrphan?(nodeId:string):boolean;
  nativeTableBox?(tableId:string):{borderPt:number;quantizeTextToTwips?:boolean}|undefined;
 };
 fontId?(style:import('../composition/resolvedDocument.js').TextStyle):string;
 breaks(text:string):Promise<number[]>;
 shape(text:string,fontId:string,sizePt:number):Promise<ShapedText>;
}
export class LayoutError extends Error {
 warnings?:import('../result.js').Issue[];
 reason?:string;
 constructor(public readonly nodeId:string,message:string,public readonly sectionId?:string,public readonly path?:string){super(message);}
}
export async function textFlow(document:ResolvedDocument,runtime:TextRuntime):Promise<DrawDocument>{
 const page=document.book.page;
 const [widthPt,heightPt]=paperSizePt(page);
 const left=toPt(page.margin.left),right=widthPt-toPt(page.margin.right),top=toPt(page.margin.top),bottom=heightPt-toPt(page.margin.bottom);
 const available=right-left, epsilon=1e-6;
 const pages:DrawPage[]=[];
 const addPage=()=>{const p={widthPt,heightPt,backgroundColor:'FFFFFF',commands:[]} as DrawPage;pages.push(p);return p;};
 let current=addPage(),y=top,serial=0;
 for(const id of document.rootIds){
  const node=document.nodes[id]!;
  if(node.type!=='text-block')throw new LayoutError(id,'Unsupported node type');
  const style=document.styles[node.props.textStyleId]!;
  for(const line of await measureText(node,style,available,runtime)){
   if(line.heightPt>bottom-top+epsilon)throw new LayoutError(id,'Line height exceeds page content area');
   if(y+line.heightPt>bottom+epsilon){current=addPage();y=top;}
   if(line.run)current.commands.push({id:`run-${serial++}`,...line.run,bounds:{...line.run.bounds,xPt:left+line.run.bounds.xPt,yPt:y}});
   y+=line.heightPt;
  }

 }
 return {pages};
}
