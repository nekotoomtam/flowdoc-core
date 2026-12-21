import {tablePages,type CellTablePageSink} from './cellTableFlow.js';
import {toPt,type ColumnsBlock,type ResolvedDocument,type Table} from '../composition/resolvedDocument.js';
import {columnGeometry} from '../composition/columnGeometry.js';
import {measureCellContent,type MeasuredCellItem} from './measureCellContent.js';
import {LayoutError,type TextRuntime} from './textFlow.js';

interface BodyFlow {
 left:number; width:number; y:number; readonly bottom:number;
 readonly top:number; readonly nextCapacity:number; nextPage():void;
 tablePaint(t:Table):Pick<CellTablePageSink,'fill'|'emitItem'|'border'>;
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
  const stack={childIds,x,width,child:0,items:[] as MeasuredCellItem[],index:0,y:flow.y,grid:undefined as AsyncGenerator<void>|undefined};
  x+=width+geometry.gap;
  return stack;
 });
 for(;;){
  let end=flow.y,more=false;
  for(const s of stacks){
   s.y=flow.y;
   for(;;){
    flow.signal?.throwIfAborted();
    if(s.grid){
     if(!(await s.grid.next()).done){more=true;break;}
     s.grid=undefined;
     continue;
    }
    if(s.index===s.items.length){
     if(s.child===s.childIds.length)break;
     const id=s.childIds[s.child++]!;
     const node=d.nodes[id];
     if(node?.type==='table'){
      if(!node.rowIds.length)continue;
      const width=node.columns.reduce((n,c)=>n+toPt(c.width),0);
      const offset=Math.max(0,s.width-width)*(node.props.tableOffsetRatio??0);
      s.grid=tablePages(d,node,runtime,{
       ...flow.tablePaint(node),left:s.x+offset,availableWidth:s.width,
       get y(){return s.y;},set y(value){s.y=value;},
       get top(){return flow.top;},get bottom(){return flow.bottom;},
       get nextCapacity(){return flow.nextCapacity;},
      });
      continue;
     }
     s.items=await measureCellContent(d,[id],s.width,runtime);
     s.index=0;
     continue;
    }
    const item=s.items[s.index]!;
    if(s.y+item.heightPt>flow.bottom+1e-6){
     if(item.heightPt>flow.nextCapacity+1e-6)throw new LayoutError(item.nodeId,'Column item exceeds page content height');
     more=true;
     break;
    }
    flow.emit(item,s.x,s.y,s.width);
    s.y+=item.heightPt;
    s.index++;
   }
   end=Math.max(end,s.y);
  }
  if(!more){flow.y=end;return;}
  flow.nextPage();
 }
}
