import {expect,it} from 'vitest';
import {createBrowserComposer,composeDocument,prepareGeneration,layoutBrowserPreview,createBrowserLayoutCache} from '../../src/browser/preview.js';
import {columnTemplate,pt,result} from '../helpers/bodyColumns.js';
import {valid} from '../helpers/sections.js';
import {fakeRuntime} from '../helpers/document.js';

function fixture(){
  const t=columnTemplate(70),s=t.sections[0];
  delete t.globalSchema.fields.logo;
  const {nodes}=s.source.fragment;
  nodes.pair.columns[1].childIds=['recipient','divider'];
  delete nodes.mark;
  nodes.amount.children=[{id:'another',type:'field-ref',scope:'section',key:'recipient'}];
  nodes['line-1'].children=[{id:'project',type:'field-ref',scope:'global',key:'projectName'}];
  return t;
}
function prepared(t:any,a='กิ่ง',b='ผู้ซื้อ',projectName='เลขที่ 1'){
  return result(prepareGeneration(t,{docKey:t.definition.docKey,data:{projectName},
    sections:[a,b].map((recipient,i)=>({sectionKey:'intro',instanceKey:i?'second':'first',data:{recipient}}))}));
}

it('copies only affected blocks and reuses validated identities for every binding, including Undo',async()=>{
  const t=valid(fixture()),compose=createBrowserComposer(),lines=createBrowserLayoutCache();
  const run=async(input:ReturnType<typeof prepared>)=>{
    const d=result(compose(t,input)),full=result(composeDocument(t,input));
    expect(d).toEqual(full);
    expect(await layoutBrowserPreview(d,fakeRuntime,undefined,undefined,lines)).toEqual(await layoutBrowserPreview(full,fakeRuntime));
    return d;
  };
  const initial=prepared(t),first=await run(initial),copy=structuredClone(first);
  initial.sections[0]!.data.recipient='แก้จากภายนอก';
  const edited=await run(prepared(t,'น้ำผึ้งสีทอง '.repeat(24)));
  expect(edited.sourceMap).toBe(first.sourceMap);
  const changed=(a:typeof first,b:typeof first)=>Object.keys(a.nodes).filter(id=>a.nodes[id]!==b.nodes[id]).map(id=>a.sourceMap[id]!.sourceId).sort();
  expect(changed(first,edited)).toEqual(['amount','recipient']);
  expect(first).toEqual(copy);
  expect(Object.isFrozen(edited.nodes)).toBe(true);
  const undo=await run(prepared(t));
  expect(undo).toEqual(first);
  const global=await run(prepared(t,undefined,undefined,'เปลี่ยนทั้งสองส่วน'));
  expect(changed(undo,global)).toEqual(['line-1','line-1','title','title']);
  const next=await run(prepared(t,undefined,'ผู้ขาย','เปลี่ยนทั้งสองส่วน'));
  expect(changed(global,next)).toEqual(['amount','recipient']);
  for(const id of Object.keys(next.nodes).filter(id=>global.nodes[id]!==next.nodes[id]))expect(Object.isFrozen(next.nodes[id])).toBe(true);
},30000);

it('keeps input checks and invalidates on topology, owner, template, markers or multiple changes',()=>{
  const t=valid(fixture()),base=prepared(t),compose=createBrowserComposer();
  const first=result(compose(t,base));
  for(const bad of ['\u0000','\ud800',12]){
    const invalid=structuredClone(base);
    invalid.sections[0]!.data.recipient=bad;
    expect(compose(t,invalid)).toEqual(composeDocument(t,invalid));
    expect(compose(t,invalid).ok).toBe(false);
  }
  expect(result(compose(t,prepared(t,'แก้ไข'))).sourceMap).toBe(first.sourceMap);
  for(const input of [prepared(t,'เปิด\r\nบรรทัด'),prepared(t,' '),prepared(t,'A','B'),prepared(t,'','อื่น')]){
    const begin=result(compose(t,base)),next=result(compose(t,input));
    expect(next).toEqual(result(composeDocument(t,input)));
    expect(next.sourceMap).not.toBe(begin.sourceMap);
  }
  const ordered=result(compose(t,base)),swap=structuredClone(base);
  swap.sections.reverse();
  const swapped=result(compose(t,swap));
  expect(swapped.sourceMap).not.toBe(ordered.sourceMap);
  expect(swapped).toEqual(result(composeDocument(t,swap)));
  const original=result(compose(t,base));
  const markers=result(compose(t,base,false));
  expect(markers.sourceMap).not.toBe(original.sourceMap);
  expect(Object.isFrozen(markers)).toBe(false);
  const resumed=result(compose(t,base));
  expect(resumed.sourceMap).not.toBe(original.sourceMap);
  const other=structuredClone(t);
  other.definition.styles.body!.lineHeightPt=23;
  expect(result(compose(other,base)).sourceMap).not.toBe(resumed.sourceMap);
  const version={...t,fingerprint:'different'};
  expect(compose(version,base).ok).toBe(false);
  expect(result(compose(version,prepared(version))).sourceMap).not.toBe(resumed.sourceMap);
});

it('falls back for anchors, references, mixed leaves and page bands',()=>{
  for(const kind of ['anchor','reference','mixed','band']){
    const raw=fixture(),section=raw.sections[0],nodes=section.source.fragment.nodes;
    if(kind==='anchor')nodes.recipient.props.anchorId={scope:'section',key:'recipient'};
    if(kind==='reference')nodes.recipient.children=[{id:'who',type:'link',url:'https://example.org',text:{scope:'section',key:'recipient'}}];
    if(kind==='mixed')nodes.recipient.children.push({type:'text',id:'suffix',text:' บาท'});
    if(kind==='band')section.footer={inputSchema:{type:'object',fields:{}},baseTextStyleId:'body',gap:pt(4),fragment:{
      rootIds:['footer'],nodes:{footer:{...nodes.amount,id:'footer',children:[{id:'footer-value',type:'text',text:'footer'}]}}}};
    const t=valid(raw),compose=createBrowserComposer();
    const a=result(compose(t,prepared(t))),input=prepared(t,'ลูกค้า'),b=result(compose(t,input));
    expect(b).toEqual(result(composeDocument(t,input)));
    expect(b.sourceMap).not.toBe(a.sourceMap);
  }
});
