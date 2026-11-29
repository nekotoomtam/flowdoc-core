import {expect,it} from 'vitest';
import {createBrowserLayoutCache,layoutBrowserPreview} from '../../src/browser/preview.js';
import {mergedDoc} from '../helpers/merged.js';
import {fakeRuntime} from '../helpers/document.js';

function thaiTable(){
 const d=mergedDoc(),t=d.nodes.table;
 t.rowIds=['header'];
 for(let row=0;row<180;row++){
  const id='row'+row,cellIds=[];
  for(let column=0;column<3;column++){
   const cell=id+'c'+column,block=cell+'t';
   cellIds.push(cell);
   d.nodes[cell]={id:cell,type:'table-cell',props:{columnIndex:column},childIds:[block]};
   d.nodes[block]={...d.nodes.bt,id:block,children:[{id:block+'leaf',type:'text',text:'แถว '+row+' รายละเอียดสินค้า'}]};
  }
  d.nodes[id]={id,type:'table-row',props:{allowBreak:row%3!==0},cellIds};
  t.rowIds.push(id);
 }
 return d;
}

it('replays certified cuts before a changed Thai row and keeps current run text on every page',async()=>{
 const d=thaiTable(),cache=createBrowserLayoutCache();
 const warm=()=>layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
 await warm();
 const before={...cache.stats};
 d.nodes.row90c1t.children[0].text+=' บรรทัดที่เปลี่ยนไปทำให้แถวนี้สูงขึ้น'.repeat(8);
 const edited=await warm();
 expect(edited.pages.length).toBeGreaterThan(5);
 expect(edited).toEqual(await layoutBrowserPreview(d,fakeRuntime));
 expect(cache.stats.measuredBlocks-before.measuredBlocks).toBe(1);
 expect(cache.stats.reusedBlocks-before.reusedBlocks).toBeGreaterThan(500);
 expect(cache.stats.replayedCuts-before.replayedCuts).toBeGreaterThan(1);
 const undo={...cache.stats};
 d.nodes.row90c1t.children[0].text='แถว 90 รายละเอียดสินค้า';
 expect(await warm()).toEqual(await layoutBrowserPreview(d,fakeRuntime));
 expect(cache.stats.measuredBlocks).toBe(undo.measuredBlocks);

 d.nodes.table.columns[1].width.value=110;
 d.styles.body={...d.styles.body,lineHeightPt:21};
 d.nodes.table.rowIds.splice(20,0,d.nodes.table.rowIds.splice(100,1)[0]);
 const otherFace={...fakeRuntime,fontId:()=> 'a-different-font'};
 expect(await layoutBrowserPreview(d,otherFace,undefined,undefined,cache)).toEqual(await layoutBrowserPreview(d,otherFace));
},30000);

it('uses ordinary pagination for spans while measuring unchanged cells from this session',async()=>{
 const d=mergedDoc(82),cache=createBrowserLayoutCache();
 await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
 d.nodes.bt.children[0].text='แก้ค่ากลางตาราง';
 const edited=await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,cache);
 expect(edited).toEqual(await layoutBrowserPreview(d,fakeRuntime));
 expect(cache.stats.replayedCuts).toBe(0);
 expect(cache.stats.reusedBlocks).toBeGreaterThan(0);
});
