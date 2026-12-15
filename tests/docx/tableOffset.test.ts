import {it,expect} from 'vitest';
import JSZip from 'jszip';
import {validateTemplate,createDocxEngine} from '../../src/index.js';
import {columnTemplate,columnDocument,result} from '../helpers/bodyColumns.js';
import {mergedTemplate} from '../helpers/merged.js';
import {validateResolvedDocument} from '../../src/composition/validateResolvedDocument.js';
import {toPt} from '../../src/composition/resolvedDocument.js';
import {layoutBrowserPreview} from '../../src/browser/preview.js';
import {fakeRuntime} from '../helpers/document.js';
import {imageId,imageProvider} from './imageFixtures.js';
import {fonts,staged} from './helpers.js';

it.each([undefined,0,.275,.5,1])('positions authored tables on the same body grid in preview and native Word (%s)',async ratio=>{
 const template=columnTemplate(),n=template.sections[0].source.fragment.nodes;
 if(ratio!==undefined)n.items.props.tableOffsetRatio=ratio;
 n.cell.props.fillColor='EEEEEE';
 const d=columnDocument(template);
 const draw=await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,undefined,{[imageId]:{width:32,height:16}});
 const page=draw.pages[0]!,left=toPt(d.book.page.margin.left);
 const free=page.widthPt-left-toPt(d.book.page.margin.right)-180;
 const start=left+free*(ratio??0);
 const command=(name:string)=>page.commands.find(c=>d.sourceMap[c.nodeId]?.sourceId===name)!;
 expect(command('amount').bounds.xPt).toBeCloseTo(start+4);
 expect(command('after').bounds.xPt).toBeCloseTo(left);
 expect(page.fills!.at(-1)!.xPt).toBeCloseTo(start);
 expect(page.borders!.some(b=>Math.abs(b.x1Pt-start)<.001&&Math.abs(b.x2Pt-start-180)<.001)).toBe(true);
 const engine=result(await createDocxEngine(fonts())),sink=staged();
 result(await engine.generateDocxTo(d,imageProvider().provider,sink.output,{textLayout:'native'}));
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks)),xml=await zip.file('word/document.xml')!.async('string');
 const table=xml.match(/<w:tbl>.*?<\/w:tbl>/gs)!.at(-1)!.split('</w:tblPr>')[0]!;
 if(ratio===1||ratio===.5)expect(table).toContain('w:jc w:val="'+(ratio===1?'right':'center')+'"');
 else{
  const indent=Number(table.match(/<w:tblInd[^>]*w:w="(\d+)"/)?.[1]??0);
  expect(Math.abs(indent-(ratio??0)*free*20)).toBeLessThanOrEqual(1);
 }
});

it('rejects invalid offsets in templates and snapshots and forbids placing linked or area grids',()=>{
 for(const ratio of [-1,1.01,null,'0.5',false,Infinity,NaN]){
  const t=columnTemplate();
  t.sections[0].source.fragment.nodes.items.props.tableOffsetRatio=ratio;
  expect(validateTemplate(t).ok).toBe(false);
 }
 const linked=columnTemplate();
 Object.assign(linked.sections[0].source.fragment.nodes.items.props,{tableOffsetRatio:.5,extendVerticalBordersToBodyEnd:true});
 expect(validateTemplate(linked).ok).toBe(false);
 const area=mergedTemplate();
 area.areaFormats.merged.fragment.nodes.table.props.tableOffsetRatio=.5;
 expect(validateTemplate(area).ok).toBe(false);
 const d=JSON.parse(JSON.stringify(columnDocument())),id=d.sections[0].rootIds.at(-1);
 d.nodes[id].props.tableOffsetRatio=3;
 expect(validateResolvedDocument(d).length).toBeGreaterThan(0);
 d.nodes[id].props.tableOffsetRatio=.5;d.sourceMap[id].areaId='unexpected';
 expect(validateResolvedDocument(d).length).toBeGreaterThan(0);
});
