import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { writePdf } from '../../src/pdf/writePdf.js';
const font = readFileSync(new URL('../../assets/fonts/Sarabun-Regular.ttf', import.meta.url));
const resource = {fontId:'font-regular',subsetBytes:font,subsetPrefix:'FDTEST',postScriptName:'FlowDocTest'};
const run = {id:'run',nodeId:'text',kind:'glyph-run' as const,text:'ก',fontId:'font-regular',fontSizePt:14,lineHeightPt:24,baselineOffsetPt:18,color:'000000',bounds:{xPt:40,yPt:40,widthPt:100,heightPt:24},glyphs:[{glyphId:1,advancePt:8,offsetXPt:0,offsetYPt:0,clusterStartOffset:0,clusterEndOffset:1}]};
const draw = {pages:[{widthPt:595.28,heightPt:841.89,backgroundColor:'FFFFFF',commands:[run]}]};
describe('private PDF writer',()=>{
  it('ends ActualText at a decomposed sara am without repeating the suffix',()=>{
    const glyph=run.glyphs[0]!;
    const command={...run,text:'ำกา',glyphs:[{...glyph,advancePt:0},glyph,
      {...glyph,clusterStartOffset:1,clusterEndOffset:2},{...glyph,clusterStartOffset:2,clusterEndOffset:3}]};
    const pdf=Buffer.from(writePdf({pages:[{...draw.pages[0]!,commands:[command]}]},[resource])).toString('latin1');
    expect(pdf).toContain('/ActualText <FEFF0E33>');
    expect(pdf).toContain('/ActualText <FEFF0E010E32>');
    expect(pdf.match(/ BDC/g)?.length).toBe(pdf.match(/EMC/g)?.length);
  });
  it('keeps the legacy document ID without serializing the whole document or page list',()=>{
    const pages=Array.from({length:3},(_,i)=>({...draw.pages[0]!,commands:[{...run,id:`page-${i}`}]}));
    const input={warnings:[{code:'test',message:'ไทย 🚀 "quote"\\slash\n\ud800'}],pages,anchors:{},pageTexts:undefined,contentsSlots:[]};
    const expected=createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0,32).toUpperCase();
    const stringify=JSON.stringify;
    const spy=vi.spyOn(JSON,'stringify').mockImplementation(((value:unknown,...args:unknown[])=>{
      if(value===input||value===pages)throw Error('Whole document JSON allocation');
      return (stringify as Function)(value,...args);
    }) as typeof JSON.stringify);
    try{
      const pdf=Buffer.from(writePdf(input,[resource])).toString('latin1');
      expect(pdf).toContain(`/ID [<${expected}> <${expected}>]`);
    }finally{spy.mockRestore();}
  });
  it('preserves JSON property order and optional metadata in the document ID',()=>{
    for(const input of [draw,{anchors:{},pages:draw.pages,warnings:[],pageTexts:[],pageFieldSlots:[],contentsSlots:[]},{warnings:undefined,pages:[],anchors:{} }]){
      const expected=createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0,32).toUpperCase();
      const pdf=Buffer.from(writePdf(input,[resource])).toString('latin1');
      expect(pdf).toContain(`/ID [<${expected}> <${expected}>]`);
    }
  });
  it('exports more than 65535 repeated glyph occurrences across pages',()=>{
    const line={...run,text:'ก'.repeat(100),glyphs:Array.from({length:100},(_,i)=>({...run.glyphs[0]!,advancePt:4,clusterStartOffset:i,clusterEndOffset:i+1}))};
    const pages=Array.from({length:700},(_,i)=>({...draw.pages[0]!,commands:[{...line,id:`repeat-${i}`}]}));
    const pdf=Buffer.from(writePdf({pages},[resource])).toString('latin1');
    expect(pdf).toContain('/Count 700');
    expect((pdf.match(/<0001> <0E01>/g)??[]).length).toBe(1);
    expect(pdf).not.toContain('<0002> <0E01>');
  });
  it('keeps distinct Unicode assignments and advances while reusing identical CIDs',()=>{
    const commands=[run,{...run,id:'different-unicode',text:'ข'},{...run,id:'different-width',glyphs:[{...run.glyphs[0]!,advancePt:7}]},{...run,id:'repeat'}];
    const pdf=Buffer.from(writePdf({pages:[{...draw.pages[0]!,commands}]},[resource])).toString('latin1');
    expect(pdf).toContain('<0001> <0E01>');expect(pdf).toContain('<0002> <0E02>');expect(pdf).toContain('<0003> <0E01>');
    expect(pdf).not.toContain('<0004> <0E01>');
  });
  it('preserves per-occurrence horizontal offsets when a CID is reused',()=>{
    const shifted={...run,id:'shifted',glyphs:[{...run.glyphs[0]!,offsetXPt:2}]};
    const pdf=Buffer.from(writePdf({pages:[{...draw.pages[0]!,commands:[run,shifted]}]},[resource])).toString('latin1');
    expect(pdf).toContain('[-142.857143 <0001>] TJ');
    expect(pdf).not.toContain('<0002> <0E01>');
  });
  it('writes PDF objects, Unicode and valid byte xref offsets',()=>{
    const bytes=Buffer.from(writePdf(draw,[resource])); const text=bytes.toString('latin1');
    expect(text.startsWith('%PDF-1.7')).toBe(true);expect(text).toContain('/ToUnicode');expect(text).toContain('FEFF0E01');
    const offset=Number(/startxref\n(\d+)/.exec(text)![1]);expect(bytes.subarray(offset,offset+4).toString()).toBe('xref');
  });
  it('requires a resource for every font',()=>{expect(()=>writePdf(draw,[])).toThrow(/font/i);});
  it('writes mixed fonts and vertical glyph positioning',()=>{
    const second={...run,id:'second',fontId:'font-bold',glyphs:[run.glyphs[0]!,{...run.glyphs[0]!,offsetYPt:2,advancePt:0}]};
    const bytes=writePdf({pages:[{...draw.pages[0]!,commands:[run,second]}]},[resource,{...resource,fontId:'font-bold'}]);
    expect(Buffer.from(bytes).toString('latin1')).toContain('/F2');
    expect(Buffer.from(bytes).toString('latin1')).toContain('1 0 0 1 48 785.89 Tm');
  });
  it('rejects a glyph absent from the embedded subset',()=>{
    expect(()=>writePdf({pages:[{...draw.pages[0]!,commands:[{...run,glyphs:[{...run.glyphs[0]!,glyphId:65535}]}]}]},[resource])).toThrow(/glyph/i);
  });
});

it('writes escaped external URI actions and actual internal page references',()=>{
 const d:any=structuredClone(draw);d.pages.push({...structuredClone(d.pages[0]),commands:[]});d.anchors={'บทที่สอง':{pageIndex:1,xPt:50,yPt:70}};
 const rect={xPt:40,yPt:40,widthPt:100,heightPt:24};d.pages[0].annotations=[{nodeId:'text',linkId:'a',rect,destination:{type:'external',url:'https://example.com/a(b)?x=<test>'}},{nodeId:'text',linkId:'b',rect,destination:{type:'internal',target:'บทที่สอง'}}];
 const text=Buffer.from(writePdf(d,[resource])).toString('latin1');expect(text).toContain('/Subtype /Link');expect(text).toContain('/Rect [40 777.89 140 801.89]');expect(text).toContain('/Dest [5 0 R /XYZ 50 771.89 null]');expect(text).toContain('/URI <'+Buffer.from(new URL('https://example.com/a(b)?x=<test>').href).toString('hex').toUpperCase()+'>');
});
it('rejects unsafe actions, missing destinations and nonfinite link geometry',()=>{
 for(const change of ['url','rect','target','page']){const d:any=structuredClone(draw);d.anchors={dest:{pageIndex:0,xPt:20,yPt:30}};const a:any={nodeId:'text',linkId:'a',rect:{xPt:40,yPt:40,widthPt:10,heightPt:10},destination:{type:'internal',target:'dest'}};d.pages[0].annotations=[a];if(change==='url')a.destination={type:'external',url:'javascript:alert(1)'};if(change==='rect')a.rect.widthPt=NaN;if(change==='target')a.destination.target='missing';if(change==='page')d.anchors.dest.pageIndex=10;expect(()=>writePdf(d,[resource])).toThrow();}
});
