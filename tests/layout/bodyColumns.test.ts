import {it,expect} from 'vitest';
import {laneTable,columnTemplate,columnDocument,pt} from '../helpers/bodyColumns.js';
import {imageId} from '../docx/imageFixtures.js';
import {documentFlow} from '../../src/layout/documentFlow.js';
import {layoutBrowserPreview} from '../../src/browser/preview.js';
import {fakeRuntime} from '../helpers/document.js';
import type {DrawPage} from '../../src/pdf/drawContract.js';
import {toPt} from '../../src/composition/resolvedDocument.js';
// Page counts are filled after pagination. Painted content must already be final.
const paint=({commands,images,borders,fills}:DrawPage)=>JSON.stringify({commands,images,borders,fills});
const images={[imageId]:{width:32,height:16}};

it.each([false,true])('paginates a long stack independently and rejoins full width (reversed %s)',async reverse=>{
 const t=columnTemplate(95);
 if(reverse)t.sections[0].source.fragment.nodes.pair.columns.reverse();
 const d=columnDocument(t),closed:string[]=[];
 const draw=await layoutBrowserPreview(d,fakeRuntime,p=>{
  closed.push(paint(p.pages.at(-1)!));
 },undefined,undefined,images);
 expect(draw.pages.length).toBeGreaterThan(1);
 expect(closed).toEqual(draw.pages.slice(0,-1).map(paint));
 const first=draw.pages[0]!,last=draw.pages.at(-1)!;
 const left=toPt(d.book.page.margin.left),available=first.widthPt-left-toPt(d.book.page.margin.right);
 const commands=draw.pages.flatMap(p=>p.commands);
 const find=(sourceId:string)=>commands.filter(c=>d.sourceMap[c.nodeId]?.sourceId===sourceId);
 const rows=commands.filter(c=>d.sourceMap[c.nodeId]?.sourceId.startsWith('line-'));
 expect(rows.map(c=>d.sourceMap[c.nodeId]?.sourceId)).toEqual(Array.from({length:95},(_,i)=>'line-'+i));
 expect(find('recipient')).toHaveLength(1);
 const short=find('recipient')[0]!,long=rows[0]!;
 expect(long.bounds.yPt).toBe(short.bounds.yPt);
 expect(long.bounds.yPt).toBeGreaterThan(find('title')[0]!.bounds.yPt);
 const right=left+(available-15)*(reverse ? .4 : .6)+15;
 expect(short.bounds.xPt).toBeCloseTo(reverse?left:right);
 for(const c of rows)expect(c.bounds.xPt).toBeCloseTo(reverse?right:left);
 expect(draw.pages.flatMap(p=>p.images??[])).toHaveLength(1);
 expect(first.images![0]!.xPt).toBeCloseTo(short.bounds.xPt);
 const rule=first.borders!.find(b=>d.sourceMap[b.nodeId]?.sourceId==='divider')!;
 expect(rule.x2Pt-rule.x1Pt).toBeCloseTo((available-15)*.4);
 expect(rule.y1Pt).toBeGreaterThan(first.images![0]!.yPt);
 const after=find('after')[0]!;
 expect(last.commands).toContain(after);
 expect(after.bounds.xPt).toBeCloseTo(left);
 expect(after.bounds.yPt).toBeGreaterThan(rows.at(-1)!.bounds.yPt);
 expect(find('amount')).toHaveLength(1);
 expect(find('amount')[0]!.bounds.yPt).toBeGreaterThan(after.bounds.yPt);
});

it('aligns continuation lines and respects the body page budget',async()=>{
 const t=columnTemplate(),n=t.sections[0].source.fragment.nodes;
 n['line-0'].children[0].text='Text '.repeat(1200);
 n['line-0'].props.textAlign='right';
 const d=columnDocument(t);
 await expect(documentFlow(d,fakeRuntime,images,{maxPages:1})).rejects.toThrow(/page limit/i);
 const out=await documentFlow(d,fakeRuntime,images);
 expect(out.pages.length).toBeGreaterThan(1);
 expect(out.pages[1]!.commands[0]!.bounds.xPt).toBeGreaterThan(toPt(d.book.page.margin.left));
 expect(out.pages.slice(1).flatMap(p=>p.images??[])).toHaveLength(0);
});
it('keeps a tall image atomic and places following content after the right stack',async()=>{
 const t=columnTemplate(),n=t.sections[0].source.fragment.nodes;
 n.mark.props.height=pt(520);
 const d=columnDocument(t),draw=await documentFlow(d,fakeRuntime,images);
 const first=draw.pages[0]!,after=first.commands.find(c=>d.sourceMap[c.nodeId]?.sourceId==='after')!;
 expect(after.bounds.yPt).toBeGreaterThan(first.borders![0]!.y1Pt);
 n.mark.props.height=pt(1000);
 await expect(documentFlow(columnDocument(t),fakeRuntime,images)).rejects.toThrow(/height/i);
});
it('handles empty stacks and assigns only the remaining width to a third stack',async()=>{
 const t=columnTemplate(0),n=t.sections[0].source.fragment.nodes;
 n.pair.columns.unshift({weight:100,childIds:[]});
 const d=columnDocument(t),draw=await documentFlow(d,fakeRuntime,images),page=draw.pages[0]!;
 const left=toPt(d.book.page.margin.left),width=page.widthPt-left-toPt(d.book.page.margin.right);
 expect(page.images![0]!.xPt).toBeCloseTo(left+(width-30)*.8+30);
});
it('rejects a collapsed gap and oversized image before painting the next stack',async()=>{
 const t=columnTemplate(),n=t.sections[0].source.fragment.nodes;
 n.pair.props.gap=pt(800);
 await expect(documentFlow(columnDocument(t),fakeRuntime,images)).rejects.toThrow(/gap/i);
 n.pair.props.gap=pt(10);
 n.mark.props.width=pt(350);
 await expect(documentFlow(columnDocument(t),fakeRuntime,images)).rejects.toThrow(/width/i);
});

it('continues a right-hand grid across pages without repainting siblings or closing a page early',async()=>{
 const t=laneTable(90),d=columnDocument(t),closed:string[]=[];
 const draw=await layoutBrowserPreview(d,fakeRuntime,p=>{closed.push(paint(p.pages.at(-1)!));},undefined,undefined,images);
 expect(draw.pages.length).toBeGreaterThan(1);
 expect(closed).toEqual(draw.pages.slice(0,-1).map(paint));
 const all=draw.pages.flatMap(page=>page.commands);
 const find=(id:string)=>all.filter(c=>d.sourceMap[c.nodeId]?.sourceId===id);
 expect(find('line-0')).toHaveLength(1);
 const first=draw.pages[0]!,last=draw.pages.at(-1)!;
 const x=toPt(d.book.page.margin.left),w=first.widthPt-x-toPt(d.book.page.margin.right);
 const gridLeft=x+.6*(w-15)+15;
 for(let i=0;i<90;i++){
  const value=find('value-'+i);
  expect(value).toHaveLength(1);
  expect(value[0]!.bounds.xPt).toBeGreaterThan(gridLeft+79);
  expect(value[0]!.bounds.xPt).toBeLessThan(first.widthPt-toPt(d.book.page.margin.right));
 }
 expect(last.commands).toContain(find('after')[0]);
 expect(find('after')[0]!.bounds.yPt).toBeGreaterThan(find('value-89')[0]!.bounds.yPt);
});
it('rejects a grid wider than the lane even when it fits the page',async()=>{
 const t=laneTable();
 t.sections[0].source.fragment.nodes.items.columns[0].width=pt(350);
 await expect(documentFlow(columnDocument(t),fakeRuntime,images)).rejects.toThrow(/exceed available/);
});
