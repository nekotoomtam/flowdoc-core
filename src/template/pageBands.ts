import {object,keys,name,own,issue} from './checks.js';
import {validateSchemas} from './validateSchemas.js';
import {validateGraph} from './validateGraph.js';
import {toPt} from '../composition/resolvedDocument.js';
import type {Issue} from '../result.js';
export const bandLength=(v:any)=>object(v)&&keys(v,['value','unit'])&&['mm','pt'].includes(v.unit)&&typeof v.value==='number'&&Number.isFinite(v.value)&&v.value>=0;
// Flatten only for existing leaf validation/binding; retain authored Columns separately.
export function flatBandFragment(b:any):any {return {rootIds:b.fragment.rootIds.flatMap((id:string)=>{const n=b.fragment.nodes[id];return n?.type==='columns'?n.columns.flatMap((c:any)=>c.childIds):[id];}),nodes:Object.fromEntries(Object.entries(b.fragment.nodes).filter(([,n]:any)=>n.type!=='columns'))};}
export const hasBandTables=(band:import('../composition/resolvedDocument.js').ResolvedBand|undefined)=>
 band?.rootIds.some(id=>band.nodes[id]?.type==='table')??false;
export function continuationBand<T extends {rootIds:string[];firstPageOnly?:string[]}>(band:T):T {
 const excluded=new Set(band.firstPageOnly);
 return excluded.size?{...band,rootIds:band.rootIds.filter(id=>!excluded.has(id))}:band;
}
export function validatePageBand(b:any,styles:any,path:string,resolved=false,scopeSchemas?:Record<string,import('./types.js').ObjectSchema>,sourceSectionId=path,pageFields=false,assembly=false):Issue[]{
 const issues:Issue[]=[],fail=(p:string)=>issues.push(issue('INVALID_TEMPLATE',p));
 const allowed=resolved?['rootIds','nodes','sourceMap','baseTextStyleId','sizing','gap','placement','firstPageOnly','finalImageIds','firstNodeIds','lastNodeIds']:['inputSchema','fragment','baseTextStyleId','sizing','gap','placement','firstPageOnly','finalImageIds','firstNodeIds','lastNodeIds'];
 if(!object(b)||!keys(b,allowed)||!object(styles)||!own(styles,b.baseTextStyleId)){fail(path);return issues;}
 const minimum=styles[b.baseTextStyleId]?.lineHeightPt;
 if(typeof minimum!=='number'||!Number.isFinite(minimum)||minimum<=0){fail(path+'.baseTextStyleId');return issues;}
 if(own(b,'placement')){const p=b.placement;if(!object(p)||!keys(p,['mode','left','right','offset'])||p.mode!=='page'||!bandLength(p.left)||!bandLength(p.right)||!bandLength(p.offset))fail(path+'.placement');}
 if(own(b,'gap')&&!bandLength(b.gap))fail(path+'.gap');
 if(own(b,'sizing')){const s=b.sizing;if(!object(s)||!['content','fixed'].includes(s.mode))fail(path+'.sizing');else if(s.mode==='fixed'){if(!keys(s,['mode','height'])||!bandLength(s.height)||toPt(s.height)<minimum)fail(path+'.sizing.height');}else{if(!keys(s,['mode','minHeight','maxHeight']))fail(path+'.sizing');for(const k of ['minHeight','maxHeight'])if(own(s,k)&&(!bandLength(s[k])||toPt(s[k])<minimum))fail(path+'.sizing.'+k);if(bandLength(s.minHeight)&&bandLength(s.maxHeight)&&toPt(s.minHeight)>toPt(s.maxHeight))fail(path+'.sizing');}}
 const empty={type:'object' as const,fields:{}};
 if(!resolved){validateSchemas(b.inputSchema,path+'.inputSchema',issues,false,true,true);if(object(b.inputSchema?.fields))for(const [key,f] of Object.entries(b.inputSchema.fields))if(!object(f)||!['string','number','date','image','link'].includes(f.type))fail(path+'.inputSchema.fields.'+key);}
 const f=resolved?{rootIds:b.rootIds,nodes:b.nodes}:b.fragment;
 if(!object(f)||!keys(f,['rootIds','nodes'])||!Array.isArray(f.rootIds)||!object(f.nodes)){fail(path+'.fragment');return issues;}
 if(!validBandRules(b,f.nodes))fail(path+'.pageVisibility');
 if(own(b,'finalImageIds')&&(!path.endsWith('.footer')||!Array.isArray(b.finalImageIds)||
    new Set(b.finalImageIds).size!==b.finalImageIds.length||b.finalImageIds.some((id:unknown)=>
      typeof id!=='string'||!own(f.nodes,id)||f.nodes[id]?.type!=='image')))fail(path+'.finalImageIds');
 if(own(b,'firstPageOnly')&&(!Array.isArray(b.firstPageOnly)||new Set(b.firstPageOnly).size!==b.firstPageOnly.length||b.firstPageOnly.some((id:unknown)=>typeof id!=='string'||!f.rootIds.includes(id))))fail(path+'.firstPageOnly');
 const referenced=new Set<string>(),cellChildren=new Set<string>(),frameChildren=new Set<string>();
 for(const n of Object.values(f.nodes)){
  if(object(n)&&Array.isArray(n.childIds)){
   if(n.type==='table-cell')for(const id of n.childIds)cellChildren.add(id);
   if(n.type==='frame')for(const id of n.childIds)frameChildren.add(id);
  }
 }
 for(const [id,n] of Object.entries(f.nodes)){
  if(!object(n)||n.id!==id||!name(id)){fail(path+'.nodes.'+id);continue;}
  if(n.type==='columns'){
   if(!f.rootIds.includes(id)||!keys(n,['id','type','props','columns'])||!object(n.props)||!keys(n.props,['gap'])||(own(n.props,'gap')&&!bandLength(n.props.gap))||!Array.isArray(n.columns)||!n.columns.length){fail(path+'.nodes.'+id);continue;}
   for(const c of n.columns){if(!object(c)||!keys(c,['weight','childIds'])||typeof c.weight!=='number'||!Number.isFinite(c.weight)||c.weight<=0||!Array.isArray(c.childIds)){fail(path+'.nodes.'+id);continue;}for(const child of c.childIds){if(!['text-block','image','line','frame'].includes(f.nodes[child]?.type)||referenced.has(child)||f.rootIds.includes(child))fail(path+'.nodes.'+id);referenced.add(child);}}
  }else if(!['text-block','image','line','table','table-row','table-cell','frame'].includes(n.type))fail(path+'.nodes.'+id);
  if(n.type==='text-block'&&Array.isArray(n.children)&&n.children.some(c=>object(c)&&c.type==='system-page-field')){
   if(frameChildren.has(id)||cellChildren.has(id)&&n.props?.pageFieldLayout!=='compact')fail(path+'.nodes.'+id+'.children');
  }
  if(n.type==='text-block'&&object(n.props)&&(own(n.props,'toc')||own(n.props,'anchorId')||n.props.heightMode==='fixed'))fail(path+'.nodes.'+id+'.props');
 }
 if(f.rootIds.some((id:string)=>f.nodes[id]?.type==='frame'))fail(path+'.rootIds');
 if(new Set(f.rootIds).size!==f.rootIds.length)fail(path+'.rootIds');
 if(issues.length)return issues;
 const flat=flatBandFragment({fragment:f});
 issues.push(...validateGraph(flat,{assembly,bandText:true,pageFields,styles,scopeSchemas,globalSchema:resolved?empty:b.inputSchema,localSchema:empty,repeats:[],allowEmptyRoots:true,heightModes:true,resolved,images:true,links:true,merged:true,cellContent:true},path+'.fragment'));
 // Local and item bindings must never resolve from an accidental empty/default namespace.
 if(!resolved&&!scopeSchemas)for(const n of Object.values(flat.nodes) as any[]){if(n.type==='image'&&n.props.source?.scope!=='global')fail(path+'.nodes.'+n.id);for(const c of n.children??[]){if(c.scope!==undefined&&c.scope!=='global')fail(path+'.nodes.'+n.id);for(const v of Object.values(c))if(object(v)&&own(v,'scope')&&v.scope!=='global')fail(path+'.nodes.'+n.id);}}
 if(resolved){if(!object(b.sourceMap))fail(path+'.sourceMap');else{const expected=new Set<string>();for(const n of Object.values(f.nodes) as any[]){expected.add(n.id);for(const c of n.children??[])expected.add(c.id);}for(const id of expected){const s=b.sourceMap[id];if(!object(s)||!keys(s,['origin','sectionId','sourceId'])||s.origin!=='authored'||s.sectionId!==sourceSectionId||!name(s.sourceId))fail(path+'.sourceMap.'+id);}for(const id of Object.keys(b.sourceMap))if(!expected.has(id))fail(path+'.sourceMap.'+id);}}
 return issues;
}

// These rules reserve the measured space, including inside cells and frames.
export function validBandRules(b:any,nodes:any){
 const seen=new Set<string>();
 for(const field of ['firstNodeIds','lastNodeIds','firstPageOnly','finalImageIds']){
  if(!own(b,field))continue;
  if(!Array.isArray(b[field]))return false;
  for(const id of b[field]){
   if(typeof id!=='string'||seen.has(id)||!object(nodes)||!own(nodes,id))return false;
   seen.add(id);
  }
 }
 return true;
}
export function bandVisibility(b?:import('../composition/resolvedDocument.js').ResolvedBand){
 const collect=(ids:string[]=[])=>{
  const result=new Set<string>(),pending=[...ids];
  while(pending.length){
   const id=pending.pop()!;
   if(result.has(id))continue;
   result.add(id);
   const node=b?.nodes[id];
   if(!node)continue;
   if(node.type==='columns'){for(const col of node.columns)for(const child of col.childIds)pending.push(child);}
   else if(node.type==='table'||node.type==='table-row'||node.type==='table-cell'||node.type==='frame'){
    const children=node.type==='table'?node.rowIds:node.type==='table-row'?node.cellIds:node.childIds;
    for(const child of children)pending.push(child);
   }
  }
  return result;
 };
 return {first:collect(b?.firstNodeIds),last:collect(b?.lastNodeIds)};
}
