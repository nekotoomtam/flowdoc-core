import {LayoutError} from '../layout/textFlow.js';
import {bandVisibility} from '../template/pageBands.js';
import {prepareReadingMeasurements} from './reading-measurements.js';
import {tankTotal,inlineTankTotal,packageFields,pagePieces,type Piece} from './form-fields.js';
import {buildTable} from './tables.js';
import {toTwips} from './units.js';
import {Header,Footer,ImageRun,Paragraph,TextRun,LineRuleType,type ISectionOptions} from 'docx';
import {documentFlow} from '../layout/documentFlow.js';
import {fillPageFields} from '../layout/fillPageFields.js';
import {createTextRuntime} from '../runtime/textRuntime.js';
import {cacheTextRuntime} from '../runtime/cacheTextRuntime.js';
import {fail,type ExportIntent,type ResolvedDocument,type ResourceImage} from './types.js';
import type {DrawDocument} from '../pdf/drawContract.js';
import type {buildSections} from './sections.js';

type Measured={draw:DrawDocument;images:ResourceImage[]};
const forms=new WeakMap<ExportIntent,Measured>();

// Dense, positioned forms can exceed Word's native column limit and have
// sub-point rows. Measure them before Word font/column rounding, preserving
// the same band limits, first/continuation rules and final area as PDF.
export function hasNodeRules(s:NonNullable<ResolvedDocument['sections']>[number]){
 return [s.header,s.footer].some(b=>b?.firstNodeIds?.length||b?.lastNodeIds?.length);
}
export function isMeasuredForm(d:ResolvedDocument){
 return !!d.sections?.length&&d.sections.every(s=>{
  const b=s.header;
  if(hasNodeRules(s))return true;
  // A form can have free text beside its header grid and optional height bounds.
  return b&&((b.sizing?.mode==='content'&&(b.sizing.minHeight||b.sizing.maxHeight))||s.footer?.finalImageIds?.length)&&
    b.rootIds.some(id=>b.nodes[id]?.type==='table')&&
    b.rootIds.every(id=>b.nodes[id]?.type==='table'||b.nodes[id]?.type==='text-block')&&(s.endingArea?.rootIds.length||s.footer?.finalImageIds?.length||s.footer&&s.rootIds.length===1&&s.footerMode==='all'&&
      d.nodes[s.rootIds[0]!]?.type==='table'&&inlineTankTotal(d,d.nodes[s.rootIds[0]!] as Parameters<typeof inlineTankTotal>[1]))&&
    s.rootIds.every(id=>d.nodes[id]?.type==='table');
 })&&Object.values(d.nodes).every(n=>n.type!=='text-block'||!n.props.toc&&!n.props.anchorId&&
   n.children.every(c=>c.type==='text'||c.type==='line-break'||c.type==='system-page-field'));
}
export async function measureForm(intent:ExportIntent,source:ResolvedDocument,images:ResourceImage[],
 resources:Parameters<typeof createTextRuntime>[0],signal?:AbortSignal){
 const session=createTextRuntime(resources,signal),runtime=cacheTextRuntime(session);
 try{
  const meta=Object.fromEntries(images.map(i=>[i.id,{width:i.width!,height:i.height!}]));
  const draw=await documentFlow(source,runtime,meta,{maxPages:2000,maxImagePlacements:10000,signal});
  await fillPageFields(draw,runtime);
  if(draw.pages.some(p=>p.commands.some(c=>c.links?.length)))fail('DOCX_CAPABILITY_UNSUPPORTED','forms.links','Linked forms require native flow');
  // Native grouped rows need the actual shaped prefix and first detail
  // extents before deriving keepNext. The font envelope alone may be infinite.
  if(Object.values(intent.document.nodes).some(n=>n.type==='table'&&n.rowGroups?.some(g=>g.keepStart&&g.prefixRowIds.length)))
   await prepareReadingMeasurements(intent,runtime,signal);
  forms.set(intent,{draw,images});
 }catch(error){
  if(error instanceof LayoutError&&error.message==='Page band exceeds configured height')
   fail('DOCX_GEOMETRY_UNREPRESENTABLE',error.path??'sections',error.message);
  throw error;
 }finally{runtime.dispose();await session.close();}
}
export function measuredForm(intent:ExportIntent){return forms.get(intent);}
const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const pt=(v:number)=>Number(v.toFixed(3))+'pt';

// Keep a single text grid in Word's flow. The closing area stays anchored
// to the paragraph after the table, so it travels to the final page.
function nativeBody(intent:ExportIntent,draw:DrawDocument,page:DrawDocument['pages'][number],bookmark:string){
 const s=intent.document.sections?.find(x=>x.sectionId===page.sectionId);
 if(!s)return;
 // Some forms close inside the item grid. Only accept a single verified
 // grid with a repeated footer and a final signature, never unrelated roots.
 const inline=!s.endingArea&&s.rootIds.length===1&&s.headerMode==='all'&&s.footerMode==='all'&&
  !!s.footer;
 if(!inline&&s.endingArea?.rootStartIndex!==1)return;
 const pages=draw.pages.filter(x=>x.sectionId===s.sectionId);
 if(pages[0]!==page)return;
 const nodes=intent.document.nodes,table=nodes[s.rootIds[0]!];
 if(table?.type!=='table'||table.columns.length>63||!table.rowIds.length)return;
 const summary=inline?inlineTankTotal(intent.document,table):undefined;
 if(inline&&(!summary||!table.props.repeatHeaderRows||!table.props.headerRowCount||
    summary.row<=table.props.headerRowCount||intent.document.sourceMap[table.rowIds[summary.row-1]!]?.itemIndex===undefined))return;
 const ids=new Set([table.id]);
 for(const id of table.rowIds){
  const row=nodes[id];
  if(row?.type!=='table-row')return;
  ids.add(id);
  for(const key of row.cellIds){
   const cell=nodes[key];
   if(cell?.type!=='table-cell'||cell.childIds.some(x=>nodes[x]?.type!=='text-block'))return;
   ids.add(key);
   for(const child of cell.childIds)ids.add(child);
  }
 }
 const closing=(id:string)=>!ids.has(id)&&Object.hasOwn(nodes,id);
 const tail=pages.length>1?pages.at(-1):undefined;
 const firstOnly=s.headerMode==='first';
 const items=(p:typeof page)=>[...p.commands,...p.borders??[],...p.images??[],...p.fills??[]];
 const gridTop=(p:typeof page)=>p.borders?.reduce((y,b)=>ids.has(b.nodeId)?Math.min(y,b.y1Pt,b.y2Pt):y,Infinity)??Infinity;
 const top=gridTop(page);
 let inset=top;
 if(tail){
  // Collapse only a continuous text grid with a single, final closing area.
  // Anything else must retain the measured page boundaries.
  const continuation=pages.slice(1).some(p=>items(p).some(r=>ids.has(r.nodeId)));
  if(!continuation){
   if(pages.length!==2||!inlineTankTotal(intent.document,table)||s.footer||!firstOnly||
      !tail.commands.length||items(tail).some(r=>!closing(r.nodeId)))return;
  }else{
   if(!table.props.repeatHeaderRows||!table.props.headerRowCount||!s.footer||
      (firstOnly?s.footerMode!=='continuation':s.headerMode!=='all'||s.footerMode!=='all'))return;
   if(firstOnly)inset=gridTop(pages[1]!);
   if(!Number.isFinite(inset)||inset>top)return;
  }
  for(const p of pages){
   if(p.widthPt!==page.widthPt||p.heightPt!==page.heightPt)return;
   if(p!==tail&&items(p).some(r=>closing(r.nodeId)))return;
   if(continuation&&p!==tail&&!Number.isFinite(gridTop(p)))return;
  }
 }
 const last=tail??page;
 let end=Infinity;
 for(const b of last.borders??[])if(closing(b.nodeId))end=Math.min(end,b.y1Pt,b.y2Pt);
 for(const r of last.commands)if(closing(r.nodeId))end=Math.min(end,r.bounds.yPt);
 for(const r of [...last.images??[],...last.fills??[]])if(closing(r.nodeId))end=Math.min(end,r.yPt);
 if(!table.props.borders?.top)return;
 const flowing=s.headerMode==='first'&&!s.footer&&!!inlineTankTotal(intent.document,table);
 let bottom=toTwips(s.page.margin.bottom);
 // The actual footer repeats, but the summary only occupies the final page.
 const bodyRules=table.props.extendVerticalBordersToBodyEnd&&s.headerMode==='all'&&s.footerMode==='all';
 const candidate=s.endingArea&&!table.rowGroups?.length?tankTotal(intent.document,table,bookmark):undefined;
 const detachedTotal=candidate&&last.commands.some(run=>closing(run.nodeId)&&run.text===candidate.text)?candidate:undefined;
 const openHeading=s.headerMode==='all'&&table.props.repeatHeaderRows&&table.props.borderStyle==='none'&&
  !!table.props.borders?.headerBottom?.width&&!!table.props.borders.top?.width&&(!!table.rowGroups?.length||!!summary||!!detachedTotal);
 // A one-page grouped table can grow in Word. Reserve its summary
 // after the items, just as when the source already spans pages.
 const groupedClosing=!!(openHeading&&s.endingArea&&s.footer&&s.footerMode==='all'&&table.props.headerRowCount===1);
 if((tail||inline||bodyRules||groupedClosing)&&s.footer){
  const footer=(id:string)=>Object.hasOwn(s.footer!.nodes,id);
  let y=page.heightPt;
  for(const b of last.borders??[])if(footer(b.nodeId))y=Math.min(y,b.y1Pt,b.y2Pt);
  for(const r of last.commands)if(footer(r.nodeId))y=Math.min(y,r.bounds.yPt);
  for(const r of [...last.images??[],...last.fills??[]])if(footer(r.nodeId))y=Math.min(y,r.yPt);
  bottom=Math.max(bottom,Math.ceil((page.heightPt-y)*20));
 }
 if(inline)end=page.heightPt-bottom/20;
 if(!Number.isFinite(end)||top>=end-4)return;
 const moving=inline||flowing||!!tail||!!bodyRules||groupedClosing;
 const reserved=Math.ceil((page.heightPt-end+2)*20);
 // Reserve the closing height in the flow instead of on every page.
 // Word moves this single exact-height paragraph intact on row edits.
 const closingLine=moving&&!inline?Math.max(20,reserved-bottom+20):20;
 // A native row stops at its content. Use the full-height strokes already
 // measured by Core, anchored to the repeating column headings.
 const dividers=bodyRules?
  (page.borders??[]).filter(b=>b.nodeId===table.id&&b.x1Pt===b.x2Pt&&Math.abs(b.y1Pt-top)<.01&&
    Math.abs(b.y2Pt-(page.heightPt-bottom/20))<.1):[];
 dividers.sort((a,b)=>a.x1Pt-b.x1Pt);
 if(dividers.length){
  const heading=nodes[table.rowIds[0]!];
  if(dividers.length!==table.columns.length-1||heading?.type!=='table-row'||
     heading.cellIds.length!==table.columns.length||!table.props.repeatHeaderRows)return;
 }
 // Reserve summary space in the following paragraph. Padding the final
 // row instead changes its measured height and is copied on row insertion.
 // Word moves an entire keepNext chain to a new page even if it
 // cannot fit there. Bound the chain by the suffix Core actually placed.
 let measuredTailRows:number|undefined;
 if(tail&&s.endingArea?.minPreviousRows){
  const visible=new Set(last.commands.map(cmd=>cmd.nodeId));
  const first=table.rowIds.findIndex((id,i)=>{
   const row=nodes[id];
   return i>=table.props.headerRowCount&&row?.type==='table-row'&&row.cellIds.some(key=>{
    const cell=nodes[key];
    return cell?.type==='table-cell'&&cell.childIds.some(child=>visible.has(child));
   });
  });
  measuredTailRows=first<0?0:table.rowIds.length-first;
 }
 // Word paints the cell below its native top border. Draw the measured
 // rule in the repeating band so the cell starts at the PDF centreline.
 const topEdge=dividers.length||openHeading?page.borders?.find(b=>b.nodeId===table.id&&b.y1Pt===b.y2Pt&&Math.abs(b.y1Pt-top)<.01):undefined;
 const separateTop=table.props.headerRowCount===1&&topEdge?.widthPt&&(!topEdge.style||topEdge.style==='single')?topEdge:undefined;
 // The native separator shares a border with the first data row only.
 // Repeat both measured rules together to reserve identical space on later pages.
 const separateBottom=openHeading&&separateTop&&!dividers.length?page.borders?.find(b=>
  b.nodeId===table.id&&b.y1Pt===b.y2Pt&&b.y1Pt>top+.01&&
  Math.abs(b.x1Pt-separateTop.x1Pt)<.01&&Math.abs(b.x2Pt-separateTop.x2Pt)<.01&&
  (!b.style||b.style==='single')):undefined;
 const topShift=separateTop||!dividers.length?0:Math.min(Math.round(inset*20),Math.round((topEdge?.widthPt??0)*10));
 const followLast=!!dividers.length||groupedClosing;
 const result=buildTable(intent,table.id,undefined,(moving?page.heightPt-bottom/20:end)-top-3,'nodes',true,undefined,
  (inline||!!tail&&!!s.footer)&&!followLast,dividers.length>0,summary?.row,measuredTailRows,separateTop?.widthPt,!!separateBottom,!!detachedTotal);
 if(!result.ok)return;
 return {grid:table,detachedTotal,dividers,followLast,separateTop,separateBottom,topShift,ids,tail,continuations:pages.slice(1),spacer:Math.round((top-inset)*20),flowing,closingLine,...result.value,margin:{top:Math.round(inset*20)-topShift,bottom:moving?bottom:reserved,
   left:toTwips(s.page.margin.left),right:toTwips(s.page.margin.right),header:0,footer:0}};
}

function wordRuns(pieces:Piece[],format:string){
 return pieces.map(({text,code}:Piece)=>{
     const literal='<w:r>'+format+'<w:t xml:space="preserve">'+esc(text)+'</w:t></w:r>';
     if(!code)return literal;
     const rpr=format.replace('</w:rPr>','<w:lang w:val="en-US"/></w:rPr>');
     return '<w:r>'+rpr+'<w:fldChar w:fldCharType="begin"/></w:r><w:r>'+rpr+'<w:instrText xml:space="preserve"> '+esc(code)+' </w:instrText></w:r><w:r>'+rpr+'<w:fldChar w:fldCharType="separate"/></w:r>'+literal+'<w:r>'+rpr+'<w:fldChar w:fldCharType="end"/></w:r>';
    }).join('');
}

function putTableTotal(xml:string,summary:ReturnType<typeof inlineTankTotal>){
 if(!summary)return xml;
 let row=-1,found=false;
 const result=xml.replace(/<w:tr>[\s\S]*?<\/w:tr>/g,tr=>{
  if(++row!==summary.row)return tr;
  let col=-1;
  return tr.replace(/<w:tc>[\s\S]*?<\/w:tc>/g,tc=>{
   if(++col!==summary.cell)return tc;
   return tc.replace(/<w:r>(<w:rPr>[\s\S]*?<\/w:rPr>)<w:t[^>]*>([^<]*)<\/w:t><\/w:r>/g,(run,format,text)=>{
    if(text!==summary.text)return run;
    found=true;
    return wordRuns(summary.pieces,format);
   });
  });
 });
 if(!found)fail('DOCX_SERIALIZATION_FAILED','forms','Expected table total run');
 return result;
}

// Word repeats the first row on every sheet. Keep each rule behind
// the text in the cell on its right, so moving the boundary also moves
// the rule. The cell origin includes its left inset and top stroke.
function anchorRules(xml:string,native:NonNullable<ReturnType<typeof nativeBody>>,index:number){
 if(!native.dividers.length)return xml;
 const dy=native.topShift/20;
 let attached=0;
 const result=xml.replace(/<w:tr>[\s\S]*?<\/w:tr>/,row=>{
  let col=0;
  return row.replace(/<w:tc>[\s\S]*?<\/w:tc>/g,cell=>{
   const edge=native.dividers[col++-1];
   if(!edge)return cell;
   const margin=cell.match(/<w:tcMar>([\s\S]*?)<\/w:tcMar>/)?.[1];
   const inset=Number(margin?.match(/<w:left [^>]*w:w="(\d+)"/)?.[1]??0)/20;
   const style='position:absolute;margin-left:'+pt(-inset-edge.widthPt/2)+';margin-top:'+pt(-dy)+
    ';width:'+pt(edge.widthPt)+';height:'+pt(edge.y2Pt-edge.y1Pt)+
    ';z-index:-1;mso-position-horizontal:absolute;mso-position-horizontal-relative:text;mso-position-vertical:absolute;mso-position-vertical-relative:page';
   const rule='<w:r><w:pict xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word">'+
    '<v:rect o:allowincell="t" id="grid'+index+'col'+col+'" style="'+style+'" filled="t" fillcolor="#'+edge.color+'" stroked="f">'+
    '<w10:wrap type="none" anchorx="text" anchory="page"/></v:rect></w:pict></w:r>';
   return cell.replace(/<w:p>(?:<w:pPr>[\s\S]*?<\/w:pPr>)?/,start=>{attached++;return start+rule;});
  });
 });
 if(attached!==native.dividers.length)fail('DOCX_SERIALIZATION_FAILED','forms','Missing column anchor');
 return result;
}

export function formSections(intent:ExportIntent,form:Measured){
 const sections:ISectionOptions[]=[],receipts:any[]=[],fragments=new Map<string,string>();
 const resources=new Map(form.images.map(i=>[i.id,i]));
 const fonts=new Map(Object.values(intent.styles).map(s=>[s.font.id,s.font]));
 const bookmarks:string[]=[];
 const grids:NonNullable<ReturnType<typeof nativeBody>>[]=[];
 const tableScales:Map<string,number>[]=[];
 const summaries:ReturnType<typeof inlineTankTotal>[]=[];
 let serial=0,imageReferences=0;
 const consumed=new Set<DrawDocument['pages'][number]>();
 for(const page of form.draw.pages){
  if(consumed.has(page))continue;
  const source=intent.document.sections?.find(s=>s.sectionId===page.sectionId);
  if(!source)fail('DOCX_INPUT_INVALID','sections','Unknown page owner');
  const bookmark='FDGrid'+sections.length+'Rows';
  const native=nativeBody(intent,form.draw,page,bookmark);
  if(native)for(const next of native.continuations)consumed.add(next);
  const totals=native?packageFields(intent.document,native.grid,bookmark):undefined;
  if(native){
   grids.push(native);
   bookmarks.push(bookmark);
   summaries.push(inlineTankTotal(intent.document,native.grid));
   // Compensate for Word rounding up to half points, within this native
   // table only. Leave ambiguous same-text runs at their natural width.
   const scales=new Map<string,number>();
   for(const sheet of [page,...native.continuations])for(const run of sheet.commands){
    if(!native.ids.has(run.nodeId)||!run.text.trim())continue;
    const half=Math.round(run.fontSizePt*2),key=half+':'+esc(run.text);
    const scale=Math.round(200*run.fontSizePt/half);
    scales.set(key,scale>=95&&scale<100&&(!scales.has(key)||scales.get(key)===scale)?scale:0);
   }
   tableScales.push(scales);
  }
  const visibility=[bandVisibility(source.header),bandVisibility(source.footer)];
  const separateFirst=!!native&&visibility.some(rule=>rule.first.size);
  function part(kind:'header'|'footer'|'body',continuation=false){
   const layer=native?.tail&&(kind==='body'||kind==='footer'&&source!.footerMode==='continuation')?native.tail:page;
   // Native Word repeats the footer. Anchor signed images to the final
   // paragraph at their measured page coordinates instead.
   const owns=(id:string)=>continuation&&visibility.some(rule=>rule.first.has(id))?false:
     native&&(source!.footer?.finalImageIds?.includes(id)||visibility.some(rule=>rule.last.has(id)))?kind==='body':
     native&&source!.bodySideBorders&&id===page.sectionId?kind==='header':
     kind==='header'?Object.hasOwn(source!.header?.nodes??{},id):
     kind==='footer'?Object.hasOwn(source!.footer?.nodes??{},id):
     !native?.ids.has(id)&&!Object.hasOwn(source!.header?.nodes??{},id)&&!Object.hasOwn(source!.footer?.nodes??{},id);
   const shapes:string[]=[],pictures:ImageRun[]=[];
   const style=(x:number,y:number,w:number,h:number,z:number)=>
    `position:absolute;margin-left:${pt(x)};margin-top:${pt(y)};width:${pt(w)};height:${pt(h)};z-index:${z};mso-position-horizontal:absolute;mso-position-horizontal-relative:page;mso-position-vertical:absolute;mso-position-vertical-relative:page`;
   const wrap='<w10:wrap type="none" anchorx="page" anchory="page"/>';
   const rect=(x:number,y:number,w:number,h:number,color:string)=>{
    if(serial>=50000)fail('DOCX_OUTPUT_BUDGET_EXCEEDED','forms','Form drawing budget exceeded');
    shapes.push(`<v:rect id="form${++serial}" style="${style(x,y,w,h,serial)}" filled="t" fillcolor="#${color}" stroked="f">${wrap}</v:rect>`);
   };
   for(const f of layer.fills??[])if(owns(f.nodeId))rect(f.xPt,f.yPt,f.widthPt,f.heightPt,f.color);
   for(const b of layer.borders??[])if(owns(b.nodeId)||(kind==='header'&&(b===native?.separateTop||b===native?.separateBottom))){
    const {x1Pt:x,y1Pt:y,x2Pt:r,y2Pt:t,widthPt:w}=b;
    if(b.style==='dashed'&&(x===r||y===t)){
     const len=Math.abs(r-x)+Math.abs(t-y);
     for(let offset=0;offset<len;offset+=5*w){
      const size=Math.min(3*w,len-offset);
      if(size<.01)break;
      rect(x===r?x-w/2:Math.min(x,r)+offset,y===t?y-w/2:Math.min(y,t)+offset,x===r?w:size,y===t?w:size,b.color);
     }
     continue;
    }
    if(b.style&&b.style!=='single'||x!==r&&y!==t)fail('DOCX_CAPABILITY_UNSUPPORTED','forms.borders','Unsupported form stroke');
    rect(Math.min(x,r)-(x===r?w/2:0),Math.min(y,t)-(y===t?w/2:0),Math.abs(r-x)||w,Math.abs(t-y)||w,b.color);
   }
   for(const im of layer.images??[])if(owns(im.nodeId)){
    const res=resources.get(im.resourceId);
    if(!res)fail('DOCX_RESOURCE_INVALID','images','Missing form image');
    imageReferences++;
    pictures.push(new ImageRun({type:res.kind==='jpeg'?'jpg':'png',data:res.bytes,
     transformation:{width:im.widthPt*4/3,height:im.heightPt*4/3},
     floating:{horizontalPosition:{relative:'page',offset:Math.round(im.xPt*12700)},
      verticalPosition:{relative:'page',offset:Math.round(im.yPt*12700)},allowOverlap:true,layoutInCell:false}}));
   }
   // A Word formula must own the entire computed block, even when
   // Core split the number and the unit into separate visual lines.
   const emittedTotals=new Set<string>();
   for(const run of layer.commands)if(owns(run.nodeId)&&run.text.trim()){
    const font=fonts.get(run.fontId);
    if(!font)fail('DOCX_RESOURCE_INVALID','fonts','Missing form font');
    const family=esc(font.nativeFamily??font.family),size=Math.round(run.fontSizePt*2);
    const {xPt:x,yPt:y,widthPt:w}=run.bounds;
    const line=Math.max(run.lineHeightPt,run.fontSizePt*1.8);
    const top=line*.8-run.baselineOffsetPt;

    const emphasis=(font.weight>=600&&!font.nativeFamily?'<w:b/><w:bCs/>':'')+(font.style==='italic'?'<w:i/><w:iCs/>':'');
    const block=source!.header?.nodes[run.nodeId]??source!.footer?.nodes[run.nodeId]??intent.document.nodes[run.nodeId];
    const value=kind==='body'&&block?.type==='text-block'&&block.children.length===1&&block.children[0]?.type==='text'
      ?block.children[0].text:undefined;
    const total=value?(native?.detachedTotal?.text===value?native.detachedTotal.pieces:totals?.get(value)):undefined;
    if(total){
     if(emittedTotals.has(run.nodeId))continue;
     emittedTotals.add(run.nodeId);
    }
    const dynamic=run.id?.startsWith('system-page-text-')&&block?.type==='text-block'?pagePieces(block,run.text):
      total;
    let width=Math.max(w*1.2,w+8);
    if(dynamic){
     // Leave space for longer totals, stopping at the next text on this line.
     let right=page.widthPt-margin.right/20;
     for(const other of layer.commands){
      const b=other.bounds;
      if(b.xPt>x&&b.yPt<y+run.bounds.heightPt&&b.yPt+b.heightPt>y)right=Math.min(right,b.xPt);
     }
     width=Math.max(width,Math.min(right-x,dynamic.some(p=>p.code?.startsWith('='))?420:w+24));
    }
    let boxX=x,height=line+2,align='';
    if(total&&native){
     const same=layer.commands.filter(c=>c.nodeId===run.nodeId);
     const widest=same.reduce((a,b)=>a.bounds.widthPt>=b.bounds.widthPt?a:b).bounds;
     const centre=widest.xPt+widest.widthPt/2;
     const left=native.dividers.filter(b=>b.x1Pt<centre).at(-1);
     const right=native.dividers.find(b=>b.x1Pt>centre);
     if(left&&right&&block?.type==='text-block'&&block.props.textAlign==='center'){
      // Reserve the measured column for reflow when Word refreshes the field.
      const inset=Math.min(5,Math.max(0,widest.xPt-left.x1Pt));
      boxX=left.x1Pt+inset;
      width=right.x1Pt-left.x1Pt-2*inset;
      align='<w:jc w:val="center"/>';
     }
     const limit=Math.min(page.heightPt,...(layer.borders??[]).filter(b=>b.y1Pt>y&&b.y1Pt===b.y2Pt&&
      b.x1Pt<boxX+width&&b.x2Pt>boxX).map(b=>b.y1Pt));
     height=Math.max(height,Math.min(limit-y+top,line*Math.max(3,same.length)+2));
    }
    const box=style(boxX,y-top,width,height,100000+(++serial));
    const format=`<w:rPr><w:rFonts w:ascii="${family}" w:hAnsi="${family}" w:cs="${family}"/>${emphasis}<w:color w:val="${run.color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${run.underline?'<w:u w:val="single"/>':''}</w:rPr>`;
    const contents=wordRuns(dynamic??[{text:run.text}],format);
    shapes.push(`<v:shape id="form${serial}" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe" style="${box}" filled="f" stroked="f" o:allowoverlap="t"><v:textbox inset="0,0,0,0" style="mso-fit-shape-to-text:f;mso-fit-text-to-shape:f;v-text-anchor:top"><w:txbxContent><w:p><w:pPr><w:snapToGrid w:val="0"/><w:spacing w:before="0" w:after="0" w:line="${Math.round(line*20)}" w:lineRule="exact"/>${align}</w:pPr>${contents}</w:p></w:txbxContent></v:textbox>${wrap}</v:shape>`);
   }
   const key='FDFormPart'+fragments.size;
   fragments.set(key,'<w:pict xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w10="urn:schemas-microsoft-com:office:word">'+shapes.join('')+'</w:pict>');
   return new Paragraph({children:[new TextRun(key),...pictures],spacing:{before:0,after:0,line:kind==='body'&&native?native.closingLine:20,lineRule:LineRuleType.EXACT}});
  }
  const size={width:Math.round(page.widthPt*20),height:Math.round(page.heightPt*20)};
  const margin=native?.margin??{top:0,bottom:0,left:0,right:0,header:0,footer:0};
  const header=new Header({children:[part('header')]});
  const first=!!(native?.flowing||native?.spacer);
  const blank=()=>new Paragraph('');
  const footer=new Footer({children:[part('footer')]});
  const lead=native?.spacer?[new Paragraph({spacing:{before:0,after:0,line:native.spacer,lineRule:LineRuleType.EXACT}})]:[];
  sections.push({properties:{...(first||separateFirst?{titlePage:true}:{}),page:{size,margin,...(source.numbering?.mode==='restart'?{pageNumbers:{start:source.numbering.startAt??1}}:{})}},
    headers:separateFirst?{first:header,default:new Header({children:[part('header',true)]})}:first?{first:header,default:new Header({children:[blank()]})}:{default:header},
    footers:separateFirst?{first:footer,default:new Footer({children:[part('footer',true)]})}:first?{first:new Footer({children:[blank()]}),default:footer}:{default:footer},
    children:[...lead,...(native?[native.table]:[]),part('body')]});
  receipts.push({sectionId:page.sectionId,header:{quantization:[{kind:'measured-form-page',page:sections.length,policy:'positioned-editable-text',wordVerified:false}]},
   footer:{quantization:[]},tableSpaces:native?[native.receipt.spacePolicy]:[],sourceMarginTwips:margin,reservedMarginTwips:margin});
 }
 const built:ReturnType<typeof buildSections>={sections,imageReferences,receipts,anchors:[],footnotes:{},endingAreas:[],omittedSections:[],leadingExcluded:0};
 return {built,async apply(zip:any){
  // Direct keepNext is copied to every inserted row. A conditional table
  // style follows the real last row even when editing the exported DOCX.
  if(grids.some(g=>g.followLast)){
   const styles=await zip.file('word/styles.xml').async('string');
   zip.file('word/styles.xml',styles.replace('</w:styles>',
    '<w:style w:type="table" w:styleId="FlowDocEnding"><w:name w:val="FlowDoc Ending"/>'+
    '<w:tblStylePr w:type="lastRow"><w:pPr><w:keepNext/></w:pPr></w:tblStylePr></w:style></w:styles>'));
  }
  for(const path of Object.keys(zip.files)){
   if(!/^word\/(document|header\d+|footer\d+)\.xml$/.test(path))continue;
   let xml:string=await zip.file(path).async('string');
   if(path==='word/document.xml'){
    let i=0;
    xml=xml.replace(/<w:tbl>[\s\S]*?<\/w:tbl>/g,table=>{
     table=table.replace(/<w:r>[\s\S]*?<\/w:r>/g,run=>{
      const size=run.match(/<w:sz w:val="(\d+)"\/>/)?.[1];
      const text=run.match(/<w:t xml:space="preserve">([^<]+)<\/w:t>/)?.[1];
      const scale=size&&text&&tableScales[i]?.get(size+':'+text);
      return scale?run.replace('<w:sz ','<w:w w:val="'+scale+'"/><w:sz '):run;
     });
     if(grids[i]?.followLast){
      // Let the conditional style supply the default. Preserve positive
      // keeps from explicit item groups and requested minimums.
      table=table.replaceAll('<w:keepNext w:val="false"/>','')
       .replace('<w:tblPr>','<w:tblPr><w:tblStyle w:val="FlowDocEnding"/>')
       .replace('</w:tblPr>','<w:tblLook w:val="0640" w:lastRow="1" w:noHBand="1" w:noVBand="1"/></w:tblPr>');
     }
     table=putTableTotal(table,summaries[i]);
     if(grids[i])table=anchorRules(table,grids[i]!,i);
     const name=bookmarks[i++];
     if(!name)fail('DOCX_SERIALIZATION_FAILED',path,'Unexpected table');
     return `<w:bookmarkStart w:id="${i}" w:name="${name}"/>${table}<w:bookmarkEnd w:id="${i}"/>`;
    });
    if(i!==bookmarks.length)fail('DOCX_SERIALIZATION_FAILED',path,'Missing table');
   }
   zip.file(path,xml.replace(/<w:t[^>]*>(FDFormPart\d+)<\/w:t>/g,(_:string,key:string)=>{
    const fragment=fragments.get(key);
    if(!fragment)fail('DOCX_SERIALIZATION_FAILED',path,'Unknown page fragment');
    fragments.delete(key);return fragment;
   }));
  }
  if(fragments.size)fail('DOCX_SERIALIZATION_FAILED','forms','Unplaced page fragments');
 }};
}
