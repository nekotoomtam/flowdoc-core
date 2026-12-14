import type {ColumnsBlock,ResolvedDocument} from '../composition/resolvedDocument.js';
import {columnGeometry} from '../composition/columnGeometry.js';
import {measureCellContent,type MeasuredCellItem} from './measureCellContent.js';
import {LayoutError,type TextRuntime} from './textFlow.js';

interface BodyFlow {
 left:number; width:number; y:number; readonly bottom:number;
 readonly nextCapacity:number; nextPage():void;
 emit(item:MeasuredCellItem,x:number,y:number,width:number):void;
 signal?:AbortSignal|undefined;
}

// Advance the whole group page by page. A closed page may already have been
// streamed to the client, so no column can write to it again.
export async function flowBodyColumns(d:ResolvedDocument,block:ColumnsBlock,runtime:TextRuntime,flow:BodyFlow) {
 const geometry=columnGeometry(block,flow.width);
 if(!geometry)throw new LayoutError(block.id,'Invalid body column widths or gap');
 let x=flow.left;
 const stacks=block.columns.map(({childIds},i)=>{
  const width=geometry.widths[i]!;
  const stack={childIds,x,width,child:0,items:[] as MeasuredCellItem[],index:0};
  x+=width+geometry.gap;
  return stack;
 });
 for(;;){
  let end=flow.y,more=false;
  for(const s of stacks){
   let at=flow.y;
   for(;;){
    flow.signal?.throwIfAborted();
    if(s.index===s.items.length){
     if(s.child===s.childIds.length)break;
     const id=s.childIds[s.child++]!;
     // Reuse measurement and alignment without table grid, padding or row sizing.
     s.items=await measureCellContent(d,[id],s.width,runtime);
     s.index=0;
     continue;
    }
    const item=s.items[s.index]!;
    if(at+item.heightPt>flow.bottom+1e-6){
     if(item.heightPt>flow.nextCapacity+1e-6)throw new LayoutError(item.nodeId,'Column item exceeds page content height');
     more=true;
     break;
    }
    flow.emit(item,s.x,at,s.width);
    at+=item.heightPt;
    s.index++;
   }
   end=Math.max(end,at);
  }
  if(!more){flow.y=end;return;}
  flow.nextPage();
 }
}
