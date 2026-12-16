import {composeDocument} from '../composition/composeDocument.js';
import type {ResolvedDocument} from '../composition/resolvedDocument.js';
import {validatePreparedInput} from '../composition/validatePreparedInput.js';
import type {PreparedData,PreparedInput} from '../data/types.js';
import type {Result} from '../result.js';
import {freeze,own,text} from '../template/checks.js';
import type {ValidatedTemplate} from '../template/types.js';

type Stamp={token:object;fields:ReadonlySet<string>;parent?:object;changed?:string};
const stamps=new WeakMap<ResolvedDocument,Stamp>();
export const compositionStamp=(doc:ResolvedDocument)=>stamps.get(doc);

type Slots=Map<string,string[]>;
type Base={
  template:ValidatedTemplate;
  input:PreparedInput;
  document:ResolvedDocument;
  slots:Slots;
};
const slot=(section:number,key:string)=>JSON.stringify([section,key]);
const simple=(value:unknown):value is string=>text(value)&&value.trim().length>0&&!/[\r\n]/.test(value);

// Build the dependency index only from a successfully composed and validated
// graph. A changed value must have no consumers other than plain field leaves.
// The same key can appear in many cells and in several section instances.
function dependencies({definition:t}:ValidatedTemplate,input:PreparedInput,d:ResolvedDocument):Slots|undefined{
  if(!d.sections||d.sections.length!==input.sections.length||d.formatInstances?.length)return;
  const sections=new Map(t.sections.map(s=>[s.id,s]));
  const owners=new Map(d.sections.map((s,i)=>[s.sectionId,i]));
  const slots:Slots=new Map();
  let candidate=false;
  for(const data of [input.data,...input.sections.map(s=>s.data)]){
    for(const value of Object.values(data)){
      if(typeof value==='object')return;
      if(simple(value))candidate=true;
    }
  }
  if(!candidate)return;
  for(const use of input.sections){
    const s=sections.get(use.id);
    if(!s||s.header||s.footer||s.source.kind!=='authored'||s.source.repeats.length||
      s.source.rowGroups?.length||s.source.cellRepeats?.length)return;
  }
  for(const id in d.nodes){
    const node=d.nodes[id]!;
    if(node.type==='table'||node.type==='table-row'||node.type==='table-cell'||
        node.type==='line'||node.type==='page-break'||node.type==='columns')continue;
    if(node.type!=='text-block')return;
    const entry=d.sourceMap[id];
    if(entry?.origin!=='authored'||entry.areaId!==undefined||entry.itemIndex!==undefined)return;
    const i=owners.get(entry.sectionId);
    if(i===undefined)return;
    const use=input.sections[i]!,section=sections.get(use.id)!;
    if(section.source.kind!=='authored')return;
    const source=section.source.fragment.nodes[entry.sourceId];
    if(source?.type!=='text-block'||source.props.anchorId!==undefined||source.props.toc!==undefined)return;
    for(const field of source.children){
      if(field.type==='text'||field.type==='line-break')continue;
      if(field.type!=='field-ref'||source.children.length!==1||field.numberDisplay||field.dateDisplay||
          (field.scope!=='global'&&field.scope!=='section'))return;
      const global=field.scope==='global';
      const schema=(global?t.globalSchema:section.inputSchema).fields[field.key];
      const value=(global?input.data:use.data)[field.key],leaf=node.children[0];
      if(schema?.type!=='string'||schema.computed||!simple(value)||node.children.length!==1||
          leaf?.type!=='text'||leaf.text!==value||d.sourceMap[leaf.id]?.sourceId!==field.id)return;
      const key=slot(global?-1:i,field.key);
      let ids=slots.get(key);
      if(!ids)slots.set(key,ids=[]);
      ids.push(id);
    }
  }
  return slots.size?slots:undefined;
}

// A single nonempty line stays a single ~part-0 leaf. Its type, style,
// expansion budget, source identity and all graph edges are unchanged.
function replaceText(base:Base,input:PreparedInput):ResolvedDocument|undefined{
  const old=base.input;
  if(input.sections.length!==old.sections.length)return;
  let change:{ids:string[];value:string}|undefined;
  function compare(a:PreparedData,b:PreparedData,index:number){
    if(Object.keys(a).length!==Object.keys(b).length)return false;
    for(const key of Object.keys(a)){
      if(!own(b,key))return false;
      const value=b[key];
      if(Object.is(value,a[key]))continue;
      const ids=base.slots.get(slot(index,key));
      if(change||!ids||!simple(value))return false;
      change={ids,value};
    }
    return true;
  }
  if(!compare(old.data,input.data,-1))return;
  for(const [i,use] of input.sections.entries()){
    const prior=old.sections[i]!;
    if(use.id!==prior.id||use.sectionKey!==prior.sectionKey||use.instanceKey!==prior.instanceKey||
        use.header||use.footer||!compare(prior.data,use.data,i))return;
  }
  if(!change)return base.document;
  // Copy just the lookup table. No old document may see a later edit.
  const nodes:ResolvedDocument['nodes']=Object.assign(Object.create(null),base.document.nodes);
  for(const id of change.ids){
    const block=nodes[id];
    if(block?.type!=='text-block'||block.children[0]?.type!=='text')return;
    const leaf=Object.freeze({...block.children[0],text:change.value});
    const children=[leaf];
    Object.freeze(children);
    nodes[id]=Object.freeze({...block,children});
  }
  Object.freeze(nodes);
  const document=Object.freeze({...base.document,nodes});
  const prior=stamps.get(base.document)!;
  stamps.set(document,{fields:prior.fields,token:{},parent:prior.token,...(change.ids.length===1?{changed:change.ids[0]!}:{})});
  return document;
}

// Browser Worker only. Own the structured-cloned draft for one open session.
// Only the latest immutable snapshot is retained. The regular Service and
// export paths always use composeDocument. Preview placeholders opt out.
export function createBrowserComposer(){
  let base:Base|undefined;
  return (template:ValidatedTemplate,input:PreparedInput,reusable=true):Result<ResolvedDocument>=>{
    if(reusable&&base&&base.template.definition===template.definition&&base.template.fingerprint===template.fingerprint){
      const checked=validatePreparedInput(template,input);
      if(!checked.ok)return checked;
      const document=replaceText(base,checked.value);
      if(document){
        base={...base,document,input:checked.value};
        return {ok:true,value:document,warnings:checked.warnings};
      }
    }
    base=undefined;
    const result=composeDocument(template,input);
    if(!reusable||!result.ok)return result;
    const slots=dependencies(template,input,result.value);
    if(slots){
      freeze(template.definition);
      const fields=new Set<string>();
      for(const ids of slots.values())if(ids.length===1)fields.add(ids[0]!);
      stamps.set(result.value,{token:{},fields});
      base={template:{...template},input:structuredClone(input),document:freeze(result.value),slots};
    }
    return result;
  };
}
