import {it,expect} from 'vitest';
import JSZip from 'jszip';
import {createDocxEngine} from '../../src/index.js';
import {laneTable,columnTemplate,columnDocument,result} from '../helpers/bodyColumns.js';
import {imageProvider} from './imageFixtures.js';
import {fonts,staged} from './helpers.js';

it('exports editable side-by-side content with a gap, allows splitting and retains the following real table',async()=>{
 const t=columnTemplate(75),f=t.sections[0].source.fragment;
 f.rootIds=['title','pair','items','after'];
 const d=columnDocument(t),sink=staged(),engine=result(await createDocxEngine(fonts()));
 result(await engine.generateDocxTo(d,imageProvider().provider,sink.output,{textLayout:'native'}));
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks)),xml=await zip.file('word/document.xml')!.async('string');
 const tables=xml.match(/<w:tbl>.*?<\/w:tbl>/gs)!;
 expect(tables).toHaveLength(2);
 expect(tables[0]).not.toContain('w:cantSplit');
 expect(tables[0]).toContain('w:drawing');
 expect(tables[0]).toContain('w:pBdr');
 expect(tables[0]).toContain('Customer');
 expect(tables[0]).toContain('Item 74');
 expect(tables[1]).toContain('Total');
 expect(xml.split('Customer')).toHaveLength(2);
 expect(xml.indexOf('After columns')).toBeGreaterThan(xml.indexOf('Total'));
 const separator=xml.slice(xml.indexOf('</w:tbl>')+8,xml.lastIndexOf('<w:tbl>'));
 expect(separator.match(/<w:p>/g)).toHaveLength(1);
 expect(separator).toContain('w:line="1" w:lineRule="exact"');
 const widths=[...tables[0]!.matchAll(/<w:gridCol w:w="(\d+)"/g)].map(m=>Number(m[1]));
 expect(widths).toHaveLength(3);
 expect(widths[1]).toBe(300);
 expect(widths[0]!/widths[2]!).toBeCloseTo(1.5,2);
 expect(d.nodes[d.rootIds[1]!]!.type).toBe('columns');
});

it('keeps the normal separator for two data tables next to a column layout',async()=>{
 const t=columnTemplate(),f=t.sections[0].source.fragment;
 f.nodes.second={...f.nodes.items,id:'second',rowIds:['row2']};
 f.nodes.row2={...f.nodes.row,id:'row2',cellIds:['cell2']};
 f.nodes.cell2={...f.nodes.cell,id:'cell2',childIds:['amount2']};
 f.nodes.amount2={...f.nodes.amount,id:'amount2',children:[{id:'total2',type:'text',text:'Balance'}]};
 f.rootIds=['title','items','second','pair','after'];
 const sink=staged(),engine=result(await createDocxEngine(fonts()));
 result(await engine.generateDocxTo(columnDocument(t),imageProvider().provider,sink.output,{textLayout:'native'}));
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks)),xml=await zip.file('word/document.xml')!.async('string');
 const gaps=[...xml.matchAll(/<\/w:tbl>(.*?)<w:tbl>/gs)].map(m=>m[1]);
 expect(gaps).toHaveLength(2);
 expect(gaps[0]).toContain('w:line="20" w:lineRule="exact"');
 expect(gaps[1]).toContain('w:line="1" w:lineRule="exact"');
});

it('puts the editable table inside the second lane with a trailing paragraph',async()=>{
 const d=columnDocument(laneTable(2)),sink=staged(),engine=result(await createDocxEngine(fonts()));
 result(await engine.generateDocxTo(d,imageProvider().provider,sink.output,{textLayout:'native'}));
 const zip=await JSZip.loadAsync(Buffer.concat(sink.chunks)),xml=await zip.file('word/document.xml')!.async('string');
 expect(xml.match(/<w:tbl>/g)).toHaveLength(2);
 const start=xml.lastIndexOf('<w:tbl>'),end=xml.indexOf('</w:tbl>');
 expect(start).toBeGreaterThan(xml.indexOf('Customer'));
 expect(xml.slice(start,end)).toContain('Total 1');
 expect(xml.slice(end,xml.lastIndexOf('</w:tc>'))).toContain('<w:p>');
 expect(xml.indexOf('After columns')).toBeGreaterThan(xml.lastIndexOf('</w:tbl>'));
});
