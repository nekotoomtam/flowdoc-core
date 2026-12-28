import {validateRowGroups} from './rowGroups.js';
import {lineStrokeErrors,portableStrokeWidth,tableStrokeErrors} from '../composition/strokeStyle.js';
import {toPt} from '../composition/resolvedDocument.js';
import {MAX_CONTENTS_LEVEL,contentsTitle} from '../composition/contents.js';
import {validateLink} from '../composition/linkContract.js';
import {resolveTableGrid,TableGridError} from '../composition/tableGrid.js';
import type {Table,DocumentNode} from '../composition/resolvedDocument.js';
import type {Issue} from '../result.js';
import type {ObjectSchema,Fragment,Repeat,CellRepeat} from './types.js';
import {object,keys,name,text,own,issue} from './checks.js';
import {dateDisplays} from '../binding/dateDisplay.js';
import {validTableOffset} from '../composition/resolvedDocument.js';
export interface GraphContext {bodyColumns?:boolean;assembly?:boolean;groupLabelSpans?:boolean;scopedContents?:boolean;pageBreaks?:boolean;rowGroups?:boolean;groupDeclarations?:import('./types.js').RowGroup[]|undefined;bandText?:boolean;pageFields?:boolean;scopeSchemas?:Record<string,ObjectSchema>|undefined;heightModes?:boolean;fixedRootIds?:string[];allowEmptyRoots?:boolean;styles:Record<string,unknown>;globalSchema:ObjectSchema;localSchema:ObjectSchema;repeats:Repeat[];resolved?:boolean;images?:boolean;merged?:boolean;links?:boolean;contents?:boolean;cellContent?:boolean;itemImages?:boolean;cellRepeats?:CellRepeat[];areas?:boolean}
export function validateGraph(input:unknown,ctx:GraphContext,path='fragment'):Issue[]{
 return validateGraphWithIds(input,ctx,path).issues;
}

// Node keys and inline IDs share one namespace. A failed traversal can skip
// children, so only expose the index of a successfully checked graph.
export function validateGraphWithIds(input:unknown,ctx:GraphContext,path:string):{issues:Issue[];ids?:ReadonlySet<string>}{
 let currentNode:string|undefined;
 const issues:Issue[]=[],fail=(p:string,nodeId=currentNode)=>issues.push({...issue('INVALID_TEMPLATE',p),...(nodeId===undefined?{}:{nodeId})});
 if(!object(input)||!keys(input,['rootIds','nodes'])||!Array.isArray(input.rootIds)||!object(input.nodes)){fail(path);return {issues};}
 const scopes:Record<string,ObjectSchema> = ctx.scopeSchemas??{global:ctx.globalSchema,local:ctx.localSchema};
 const scopeNames=[...Object.keys(scopes),'item',...(ctx.rowGroups?['group']:[])];
 const nodes=input.nodes,ids=new Set<string>(),parents=new Map<string,number>(),edges=new Map<string,string[]>();
 const cellTextIds=new Set<string>();
 if(ctx.cellContent)for(const n of Object.values(nodes))if(object(n)&&n.type==='table-cell'&&Array.isArray(n.childIds))for(const id of n.childIds)if(typeof id==='string')cellTextIds.add(id);
 const validId=(id:unknown):id is string=>name(id)&&(ctx.resolved===true||!id.includes('~'));
 const unique=(id:unknown,p:string)=>{if(!validId(id)||ids.has(id))fail(p);else ids.add(id);};
 const refs=(value:unknown,p:string):string[]=>{if(!Array.isArray(value)||!value.every(validId)){fail(p);return [];}return value;};
 const scalarRef=(v:unknown)=>object(v)&&keys(v,['scope','key'])&&scopeNames.includes(v.scope)&&name(v.key)&&!v.key.includes('.');
 const repeatItems=new Map<string,ObjectSchema>();
 for(const [index,r] of ctx.repeats.entries()){
  const p=path+`.repeats[${index}]`;
  if(!object(r)||!keys(r,['tableId','rowTemplateId','source'])||!name(r.tableId)||!name(r.rowTemplateId)||!object(r.source)||!keys(r.source,['scope','key'])||!Object.keys(scopes).includes(r.source.scope)||!name(r.source.key)){fail(p);continue;}
  const table=own(nodes,r.tableId)?nodes[r.tableId]:null;
  const schema=scopes[r.source.scope];
  const field=schema&&own(schema.fields,r.source.key)?schema.fields[r.source.key]:undefined;
  if(!object(table)||table.type!=='table'||!Array.isArray(table.rowIds)||!table.rowIds.includes(r.rowTemplateId)||table.rowIds.indexOf(r.rowTemplateId)<(table.props?.headerRowCount??0)||repeatItems.has(r.rowTemplateId)||field?.type!=='array'){fail(p);continue;}
  repeatItems.set(r.rowTemplateId,field.items);
 }
 const cellItems=new Map<string,ObjectSchema>(),cellOwners=new Set<string>(),repeatIds=new Set<string>();
 for(const [index,r] of (ctx.cellRepeats??[]).entries()){
  const p=path+`.cellRepeats[${index}]`;
  if(!ctx.itemImages||!object(r)||!keys(r,['id','cellId','childTemplateIds','source'])||!validId(r.id)||repeatIds.has(r.id)||!validId(r.cellId)||cellOwners.has(r.cellId)||!Array.isArray(r.childTemplateIds)||!r.childTemplateIds.length||!r.childTemplateIds.every(validId)||new Set(r.childTemplateIds).size!==r.childTemplateIds.length||!object(r.source)||!keys(r.source,['scope','key'])||!Object.keys(scopes).includes(r.source.scope)||!name(r.source.key)){fail(p);continue;}
  repeatIds.add(r.id);cellOwners.add(r.cellId);
  const cell=own(nodes,r.cellId)?nodes[r.cellId]:undefined;
  const schema=scopes[r.source.scope];
  const field=schema&&own(schema.fields,r.source.key)?schema.fields[r.source.key]:undefined;
  if(!object(cell)||cell.type!=='table-cell'||!Array.isArray(cell.childIds)||field?.type!=='array'){fail(p);continue;}
  const start=cell.childIds.indexOf(r.childTemplateIds[0]);
  if(start<0||r.childTemplateIds.some((id:string,i:number)=>cell.childIds[start+i]!==id||!own(nodes,id)||!['text-block','image'].includes(nodes[id]?.type))){fail(p);continue;}
  const forbidden=Object.values(nodes).some(n=>n?.type==='table'&&Array.isArray(n.rowIds)&&n.rowIds.some((rid:string,i:number)=>(i<(n.props?.headerRowCount??0)||repeatItems.has(rid))&&Array.isArray(nodes[rid]?.cellIds)&&nodes[rid].cellIds.includes(r.cellId)));
  if(forbidden){fail(p);continue;}
  for(const id of r.childTemplateIds)cellItems.set(id,field.items);
 }
 const groupRows=validateRowGroups(ctx.rowGroups?ctx.groupDeclarations:undefined,nodes,scopes,repeatItems,cellOwners,repeatIds,path+'.rowGroups',issues,ctx.groupLabelSpans);
 for(const [id,n] of Object.entries(nodes)){
  currentNode=id;
  const p=path+'.nodes.'+id;unique(id,p);
  if(!object(n)||n.id!==id){fail(p);continue;}
  let children:string[]=[];
  if(n.type==='page-break'&&ctx.pageBreaks){
   if(!keys(n,['id','type'])||!input.rootIds.includes(id))fail(p);
  }else if(n.type==='line'&&ctx.heightModes){
   if(!keys(n,['id','type','props'])||!object(n.props)||!keys(n.props,['lineStyle','align','width','thickness','color','spaceBefore','spaceAfter'])){fail(p);continue;}
   for(const key of lineStrokeErrors(n.props))fail(p+'.props.'+key);
   if(own(n.props,'align')&&!['left','center','right'].includes(n.props.align))fail(p+'.props.align');
   if(own(n.props,'color')&&(typeof n.props.color!=='string'||!/^([0-9a-fA-F]{6})$/.test(n.props.color)))fail(p+'.props.color');
   for(const key of ['width','thickness','spaceBefore','spaceAfter'])if(own(n.props,key)){const v=n.props[key];if(!object(v)||!keys(v,['value','unit'])||!['pt','mm'].includes(v.unit)||typeof v.value!=='number'||!Number.isFinite(v.value)||v.value<0||(['width','thickness'].includes(key)&&v.value===0)||!Number.isFinite(toPt(v as any)))fail(p+'.props.'+key);}
  }else if(n.type==='text-block'){
   const flowingParagraph=(ctx.assembly||ctx.resolved)&&!ctx.bandText&&object(n.props)&&n.props.heightMode!=='fixed';
   const inlineStyleAllowed=!ctx.bandText&&(cellTextIds.has(id)||(flowingParagraph&&Array.isArray(n.children)&&n.children.every((child:any)=>['text','field-ref','line-break'].includes(child?.type))));
   if(!keys(n,['id','type','role','props','children'])||!object(n.role)||!keys(n.role,['role'])||n.role.role!=='paragraph'||!object(n.props)||!keys(n.props,ctx.links?['textStyleId','sizing',...(ctx.heightModes?['heightMode','height','verticalAlign']:[]),'anchorId',...(ctx.contents?['toc']:[]),...(ctx.bandText||cellTextIds.has(id)||flowingParagraph?['textAlign']:[]),...(!ctx.bandText&&cellTextIds.has(id)?['keepTogether']:[]),...(ctx.bandText?['pageFieldLayout']:[]),...(ctx.bandText&&cellTextIds.has(id)?['outline']:[])]:['textStyleId','sizing'])||!name(n.props.textStyleId)||!own(ctx.styles,n.props.textStyleId)||!Array.isArray(n.children)){fail(p);continue;}
   if(own(n.props,'keepTogether')&&typeof n.props.keepTogether!=='boolean')fail(p+'.props.keepTogether');
   if(own(n.props,'outline')&&typeof n.props.outline!=='boolean')fail(p+'.props.outline');
   if(own(n.props,'textAlign')&&!['left','center','right'].includes(n.props.textAlign))fail(p+'.props.textAlign');
   if(own(n.props,'pageFieldLayout')&&(n.props.pageFieldLayout!=='compact'||!n.children.some((c:any)=>c?.type==='system-page-field')))fail(p+'.props.pageFieldLayout');
   if(n.children.some((c:any)=>c?.type==='system-page-field')&&n.props.textAlign&&n.props.textAlign!=='left'&&n.props.pageFieldLayout!=='compact')fail(p+'.props.pageFieldLayout');
   if(own(n.props,'heightMode')&&!['content','fixed'].includes(n.props.heightMode))fail(p+'.props.heightMode');
   if(n.props.heightMode==='fixed'){
    const h=n.props.height;
    if(!ctx.fixedRootIds?.includes(id)||!object(h)||!keys(h,['value','unit'])||!['mm','pt'].includes(h.unit)||typeof h.value!=='number'||!Number.isFinite(h.value)||h.value<=0||!Number.isFinite(toPt(h as any)))fail(p+'.props.height');
    if(own(n.props,'verticalAlign')&&!['top','center','bottom'].includes(n.props.verticalAlign))fail(p+'.props.verticalAlign');
    if(own(n.props,'sizing'))fail(p+'.props.sizing');
   }else if(own(n.props,'height')||own(n.props,'verticalAlign'))fail(p+'.props.height');
   if(own(n.props,'sizing')&&(!object(n.props.sizing)||!keys(n.props.sizing,['mode'])||n.props.sizing.mode!=='content'))fail(p+'.props.sizing');
   if(own(n.props,'anchorId')&&!(typeof n.props.anchorId==='string'?name(n.props.anchorId)&&!/[\x00-\x1f\x7f]/.test(n.props.anchorId):!ctx.resolved&&scalarRef(n.props.anchorId)))fail(p+'.props.anchorId');
   if(own(n.props,'toc')&&(!ctx.contents||!object(n.props.toc)||!keys(n.props.toc,['level'])||!Number.isInteger(n.props.toc.level)||n.props.toc.level<1||n.props.toc.level>MAX_CONTENTS_LEVEL||!own(n.props,'anchorId')))fail(p+'.props.toc');
   for(const [i,c] of n.children.entries()){
    const cp=p+`.children[${i}]`;if(!object(c)){fail(cp);continue;}unique(c.id,cp+'.id');
    if(own(c,'textStyleId')&&(!inlineStyleAllowed||!name(c.textStyleId)||!own(ctx.styles,c.textStyleId)))fail(cp+'.textStyleId');
    if(own(c,'styleOverride')){
     const override=c.styleOverride;
     const libraryFamily=(id:unknown)=>{const style=name(id)&&own(ctx.styles,id)?ctx.styles[id]:undefined;return object(style)&&style.font?.kind==="library";};
     if(!inlineStyleAllowed||own(c,'textStyleId')||!object(override)||
        !keys(override,['bold','fontSizePt','italic','color','underline','familyStyleId'])||
        (own(override,'familyStyleId')&&(!libraryFamily(override.familyStyleId)||!libraryFamily(n.props?.textStyleId)))||
        (['bold','italic','underline'].some(key=>own(override,key)&&typeof override[key]!=='boolean'))||
        (own(override,'color')&&(typeof override.color!=='string'||!/^([0-9a-fA-F]{6})$/.test(override.color)))||
        (own(override,'fontSizePt')&&(typeof override.fontSizePt!=='number'||!Number.isFinite(override.fontSizePt)||override.fontSizePt<=0)))fail(cp+'.styleOverride');
    }
    if(c.type==='text'){if(!keys(c,['id','type','text','textStyleId','styleOverride'])||!text(c.text)||!c.text.length)fail(cp);}
    else if(c.type==='system-page-field'){if(!ctx.pageFields||!keys(c,['id','type','field','width'])||!['current','total','sectionTotal'].includes(c.field)||!object(c.width)||!keys(c.width,['value','unit'])||!['mm','pt'].includes(c.width.unit)||typeof c.width.value!=='number'||!Number.isFinite(c.width.value)||c.width.value<=0||!Number.isFinite(toPt(c.width as any)))fail(cp);}
    else if(c.type==='line-break'){if(!keys(c,['id','type']))fail(cp);}
    else if(c.type==='field-ref'&&!ctx.resolved){if(!keys(c,['id','type','scope','key','numberDisplay','dateDisplay','textStyleId','styleOverride'])||!scopeNames.includes(c.scope)||!name(c.key)||c.key.includes('.')||(own(c,'numberDisplay')&&!['digits','words-th','words-en'].includes(c.numberDisplay))||(own(c,'dateDisplay')&&!dateDisplays.includes(c.dateDisplay)))fail(cp);}
    else if(ctx.links&&['url','link','reference'].includes(c.type)){
     const {id:_,targetInstanceKey,...command}=c;
     if(targetInstanceKey!==undefined&&(!ctx.assembly||c.type!=='reference'||typeof targetInstanceKey!=='string'||! /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(targetInstanceKey)))fail(cp+'.targetInstanceKey');
     const candidate=Object.fromEntries(Object.entries(command).map(([key,value])=>[key,!ctx.resolved&&key!=='type'&&scalarRef(value)?(key==='url'||key==='value'?'https://example.com':'bound'):value]));
     if(!validateLink(candidate))fail(cp);
    }else fail(cp);
   }
   if(ctx.resolved&&own(n.props,'toc')&&!issues.length&&!contentsTitle(n as import('../composition/resolvedDocument.js').TextBlock))fail(p+'.props.toc');
  }else if(n.type==='area'&&ctx.areas&&!ctx.resolved){
   if(!keys(n,['id','type','props'])||!object(n.props)||!keys(n.props,['areaId','verticalAlign','minPreviousRows','minPreviousItems'])||
      (own(n.props,'minPreviousRows')&&own(n.props,'minPreviousItems'))||
      ['minPreviousRows','minPreviousItems'].some(key=>own(n.props,key)&&(!Number.isSafeInteger(n.props[key])||n.props[key]<1))||
      !validId(n.props.areaId)||own(n.props,'verticalAlign')&&!['top','bottom'].includes(n.props.verticalAlign))fail(p);
  }else if(n.type==='table-of-contents'&&ctx.contents){
   if(!keys(n,['id','type','props'])||!object(n.props)||!keys(n.props,['textStyleId',...(ctx.scopedContents?['scope']:[])])||!name(n.props.textStyleId)||!own(ctx.styles,n.props.textStyleId))fail(p);
   if(ctx.scopedContents&&(!object(n.props?.scope)||!keys(n.props.scope,['kind'])||!['section','document'].includes(n.props.scope.kind)))fail(p+'.props.scope');
  }else if(n.type==='image'&&ctx.images){
   if(!keys(n,['id','type','props'])||!object(n.props)||!keys(n.props,['width','height','align',ctx.resolved?'resourceId':'source'])){fail(p);continue;}
   if(own(n.props,'align')&&!['left','center','right'].includes(n.props.align))fail(p+'.props.align');
   if(ctx.resolved){if(typeof n.props.resourceId!=='string'||n.props.resourceId.length>128)fail(p+'.props.resourceId');}
   else {const s=n.props.source;if(!object(s)||!keys(s,['scope','key'])||![...Object.keys(scopes),...(ctx.itemImages?['item']:[]),...(ctx.rowGroups?['group']:[])].includes(s.scope)||!name(s.key)||s.key.includes('.'))fail(p+'.props.source');}
   for(const key of ['width','height']){const v=n.props[key];if(!object(v)||!keys(v,['value','unit'])||!['pt','mm'].includes(v.unit)||typeof v.value!=='number'||!Number.isFinite(v.value)||v.value<=0)fail(p+'.props.'+key);}
  }else if(n.type==='columns'&&ctx.bodyColumns){
   if(!keys(n,['id','type','props','columns'])||!object(n.props)||!keys(n.props,['gap'])||
      !Array.isArray(n.columns)||!n.columns.length){fail(p);continue;}
   if(own(n.props,'gap')){
    const g=n.props.gap;
    if(!object(g)||!keys(g,['unit','value'])||!['mm','pt'].includes(g.unit)||
       typeof g.value!=='number'||g.value<0||!Number.isFinite(toPt(g as any)))fail(p+'.props.gap');
   }
   let total=0;
   for(const [i,c] of n.columns.entries()){
    const at=p+'.columns['+i+']';
    if(!object(c)||!keys(c,['weight','childIds'])||!Number.isFinite(c.weight)||c.weight<=0){fail(at);continue;}
    total+=c.weight;
    for(const cid of refs(c.childIds,at+'.childIds')){
     // A body lane owns its grid. This does not extend cell or page-band content.
     const child=own(nodes,cid)?nodes[cid]:undefined;
     if(child?.type==='table'&&!ctx.bandText){
      if(child.props?.extendVerticalBordersToBodyEnd||child.props?.extendVerticalBordersToEnding||child.rowGroups?.length)fail(at+'.childIds');
     }else if(!['text-block','image','line'].includes(child?.type))fail(at+'.childIds');
     children.push(cid);
    }
   }
   if(!Number.isFinite(total))fail(p+'.columns');
  }else if(n.type==='table'){
   if(!keys(n,['id','type','props','columns','rowIds',...(ctx.resolved&&ctx.rowGroups?['rowGroups']:[])])||!object(n.props)||!keys(n.props,['headerRowCount','repeatHeaderRows',...(ctx.cellContent?['headerFillColor','borderColor','borderStyle','borderWidth','borders',...(!ctx.bandText?['extendVerticalBordersToBodyEnd','extendVerticalBordersToEnding']:[]),...(ctx.bodyColumns?['tableOffsetRatio']:[])]:[])])||!Number.isInteger(n.props.headerRowCount)||n.props.headerRowCount<0||n.props.headerRowCount>1||typeof n.props.repeatHeaderRows!=='boolean'||!Array.isArray(n.columns)||!n.columns.length){fail(p);continue;}
   if(own(n.props,'tableOffsetRatio')&&(!validTableOffset(n.props.tableOffsetRatio)||n.props.extendVerticalBordersToBodyEnd))fail(p+'.props.tableOffsetRatio');
   if(own(n.props,'extendVerticalBordersToEnding')&&(typeof n.props.extendVerticalBordersToEnding!=='boolean'||
      n.props.extendVerticalBordersToEnding&&n.props.extendVerticalBordersToBodyEnd))fail(p+'.props.extendVerticalBordersToEnding');
   if(own(n.props,'extendVerticalBordersToBodyEnd')&&typeof n.props.extendVerticalBordersToBodyEnd!=='boolean')fail(p+'.props.extendVerticalBordersToBodyEnd');
   for(const key of tableStrokeErrors(n.props))fail(p+'.props.'+key);
   for(const k of ['headerFillColor','borderColor'])if(own(n.props,k)&&(typeof n.props[k]!=='string'||!/^([0-9a-fA-F]{6})$/.test(n.props[k])))fail(p+'.props.'+k);
   for(const c of n.columns)if(!object(c)||!keys(c,['width'])||!object(c.width)||!keys(c.width,['unit','value'])||!['mm','pt'].includes(c.width.unit)||typeof c.width.value!=='number'||!Number.isFinite(c.width.value)||c.width.value<=0)fail(p+'.columns');
   children=refs(n.rowIds,p+'.rowIds');if(n.props.headerRowCount>children.length)fail(p+'.props.headerRowCount');
   for(const rid of children){const row=own(nodes,rid)?nodes[rid]:null;if(!object(row)||row.type!=='table-row'||!Array.isArray(row.cellIds)||(!ctx.merged&&row.cellIds.length!==n.columns.length))fail(p+'.rowIds');}
  }else if(n.type==='table-row'){
   if(!keys(n,['id','type','props','cellIds'])||!object(n.props)||!keys(n.props,['allowBreak'])||typeof n.props.allowBreak!=='boolean')fail(p);
   children=refs(n.cellIds,p+'.cellIds');if(!children.length&&!ctx.merged)fail(p+'.cellIds');
   for(const cid of children)if(!own(nodes,cid)||nodes[cid]?.type!=='table-cell')fail(p+'.cellIds');
  }else if(n.type==='table-cell'){
   if(!keys(n,['id','type','props','childIds'])||!object(n.props)||!keys(n.props,[...(ctx.merged?['columnIndex','rowSpan','colSpan']:[]),...(ctx.cellContent?['padding','fillColor']:[])]))fail(p);
   if(object(n.props)&&own(n.props,'fillColor')&&(typeof n.props.fillColor!=='string'||!/^([0-9a-fA-F]{6})$/.test(n.props.fillColor)))fail(p+'.props.fillColor');
   if(object(n.props)&&own(n.props,'padding')){
    const padding=n.props.padding;
    if(!ctx.cellContent||!object(padding)||!keys(padding,['top','right','bottom','left']))fail(p+'.props.padding');
    else for(const [side,v] of Object.entries(padding))if(!object(v)||!keys(v,['value','unit'])||!['pt','mm'].includes(v.unit)||typeof v.value!=='number'||!Number.isFinite(v.value)||v.value<0||!Number.isFinite(toPt(v as any)))fail(p+'.props.padding.'+side);
   }
   children=refs(n.childIds,p+'.childIds');for(const cid of children)if(!own(nodes,cid)||!['text-block',...(ctx.cellContent?['image','line']:[]),...(ctx.areas&&!ctx.resolved?['area']:[]),...(ctx.bandText&&children.length===1?['frame']:[])].includes(nodes[cid]?.type))fail(p+'.childIds');
  }else if(n.type==='frame'){
   const props=n.props;
   if(!ctx.bandText||!keys(n,['id','type','props','childIds'])||!object(props)||!keys(props,['width','height','minHeight','padding','border'])){fail(p);continue;}
   children=refs(n.childIds,p+'.childIds');
   if(children.some(cid=>!own(nodes,cid)||nodes[cid]?.type!=='text-block')||
      (children.length===0)!==own(props,'height')||(own(props,'height')&&own(props,'minHeight')))fail(p+'.childIds');
   const length=(v:unknown,minimum:number)=>object(v)&&keys(v,['unit','value'])&&['pt','mm'].includes(v.unit)&&
    typeof v.value==='number'&&Number.isFinite(toPt(v as any))&&v.value>=minimum;
   for(const key of ['width','height','minHeight'])if(own(props,key)&&(!length(props[key],0)||props[key].value===0))fail(p+'.props.'+key);
   if(own(props,'padding')&&(!object(props.padding)||!keys(props.padding,['top','right','bottom','left'])||
      Object.values(props.padding).some(value=>!length(value,0))))fail(p+'.props.padding');
   if(own(props,'border')&&(!object(props.border)||!keys(props.border,['width','color'])||
      (own(props.border,'width')&&!portableStrokeWidth(props.border.width,'single'))||
      (own(props.border,'color')&&(typeof props.border.color!=='string'||!/^[0-9a-fA-F]{6}$/.test(props.border.color)))))fail(p+'.props.border');
  }else fail(p+'.type');
  edges.set(id,children);
  for(const cid of children){if(!own(nodes,cid))fail(p+'.references');parents.set(cid,(parents.get(cid)??0)+1);}
 }

 if(ctx.merged&&issues.length===0)for(const n of Object.values(nodes))if(n.type==='table'){
  try{const grid=resolveTableGrid(n as Table,nodes as Record<string,DocumentNode>);
   if(ctx.cellContent)for(const c of grid.cells){
    const padding=nodes[c.id].props.padding;
    const width=(n as Table).columns.slice(c.column,c.column+c.colSpan).reduce((sum,column)=>sum+toPt(column.width),0);
    const left=padding?.left===undefined?4:toPt(padding.left),right=padding?.right===undefined?4:toPt(padding.right);
    if(!Number.isFinite(width-left-right)||width-left-right<=0)fail(path+'.nodes.'+c.id+'.props.padding',c.id);
   }
   for(const c of grid.cells)if(c.rowSpan>1&&grid.rowIds.slice(c.row,c.row+c.rowSpan).some(id=>repeatItems.has(id)||groupRows.has(id)))fail(path+'.nodes.'+c.id+'.props.rowSpan',c.id);
  }catch(e){if(e instanceof TableGridError)fail(path+'.nodes.'+e.nodeId+'.'+e.property,e.nodeId);else fail(path+'.nodes.'+n.id,n.id);}
 }
 if(ctx.contents){const tocs=Object.values(nodes).filter(n=>n?.type==='table-of-contents');if(!ctx.scopedContents&&tocs.length>1)fail(path+'.contents');else if(ctx.scopedContents&&!ctx.resolved)for(const kind of ['section','document'])if(tocs.filter(n=>n.props?.scope?.kind===kind).length>1)fail(path+'.contents');}
 currentNode=undefined;
 const roots=refs(input.rootIds,path+'.rootIds');if(!roots.length&&!ctx.allowEmptyRoots)fail(path+'.rootIds');
 for(const id of roots){parents.set(id,(parents.get(id)??0)+1);if(!own(nodes,id)||!['text-block','table',...(ctx.bodyColumns?['columns']:[]),...(ctx.bandText?['frame']:[]),...(ctx.pageBreaks?['page-break']:[]),...(ctx.heightModes?['line']:[]),...(ctx.images?['image']:[]),...(ctx.contents?['table-of-contents']:[]),...(ctx.areas&&!ctx.resolved?['area']:[])].includes(nodes[id]?.type))fail(path+'.rootIds');}
 for(const id of Object.keys(nodes))if(parents.get(id)!==1)fail(path+'.nodes.'+id+'.parent',id);
 const active=new Set<string>(),visited=new Set<string>();
 const visit=(root:string)=>{
  const pending:{id:string;item:ObjectSchema|undefined;group:ObjectSchema|undefined;leave:boolean}[]=[{id:root,item:undefined,group:undefined,leave:false}];
  while(pending.length){
   const step=pending.pop()!,id=step.id;
   if(step.leave){active.delete(id);continue;}
   if(active.has(id)){fail(path+'.nodes.'+id+'.cycle',id);continue;}if(visited.has(id))continue;active.add(id);visited.add(id);
   const rowGroup=groupRows.get(id),group=rowGroup?.group??step.group;
   const item=rowGroup?rowGroup.item:cellItems.get(id)??repeatItems.get(id)??step.item,n=nodes[id];
   if(n?.type==='text-block'&&Array.isArray(n.children)&&!ctx.resolved){
    const checkRef=(v:any,link=false)=>{const schema=v.scope==='item'?item:v.scope==='group'?group:scopes[v.scope];
     const type=schema&&typeof v.key==='string'&&own(schema.fields,v.key)?schema.fields[v.key]?.type:undefined;
     if((own(v,'numberDisplay')&&type!=='number')||(own(v,'dateDisplay')&&type!=='date')||(type!=='string'&&!(link&&(type==='number'||type==='date'||ctx.links&&type==='link'))))fail(path+'.nodes.'+id+'.bindings',id);
    };
    if(scalarRef(n.props?.anchorId))checkRef(n.props.anchorId);
    for(const c of n.children){if(c?.type==='field-ref')checkRef(c,true);else if(c&&['url','link','reference'].includes(c.type))for(const v of Object.values(c))if(scalarRef(v))checkRef(v);}
   }
   if(n?.type==='image'&&!ctx.resolved){const s=n.props?.source,schema=s?.scope==='item'?(ctx.itemImages?item:undefined):s?.scope==='group'?group:scopes[s?.scope];if(!schema||!own(schema.fields,s?.key)||schema.fields[s.key]?.type!=='image')fail(path+'.nodes.'+id+'.props.source',id);}
   pending.push({id,item,group,leave:true});
   for(const cid of [...(edges.get(id)??[])].reverse())pending.push({id:cid,item,group,leave:false});
  }
 };
 for(const id of roots)visit(id);
 for(const id of Object.keys(nodes))if(!visited.has(id)){fail(path+'.nodes.'+id+'.orphan');visit(id);}
 return issues.length ? {issues} : {issues,ids};
}
