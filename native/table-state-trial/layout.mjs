// Scoped to the existing shared-opening contract. The full clip hash, base,
// font and revision are checked by the original Worker before this call.
export function createTableTrial(load){
 let wasm, meta, binding, trialKey, glyphs=[];
 const enc=new TextEncoder(),dec=new TextDecoder('utf8',{fatal:true});
 function send(op,data,t){
  const start=performance.now();
  const bytes=data?enc.encode(JSON.stringify(data)):null;
  const ptr=wasm.reserve(bytes?.length??0);
  if(bytes)new Uint8Array(wasm.memory.buffer,ptr,bytes.length).set(bytes);
  const written=performance.now();
  if(!wasm.invoke(op))throw Error('Rejected table operation '+op);
  const invoked=performance.now(),size=wasm.len();
  const value=size?JSON.parse(dec.decode(new Uint8Array(wasm.memory.buffer,wasm.ptr(),size))):null;
  if(t){
   t.stateIn+=bytes?.length??0;t.stateOut+=size;t.calls++;
   t.pack+=written-start;t.native+=invoked-written;t.decode+=performance.now()-invoked;
   t.capacity=wasm.memory.buffer.byteLength;
  }
  return value;
 }
 function reset(){
  if(wasm)send(0,null);
  meta=binding=trialKey=undefined;glyphs=[];
 }
 async function resolve(ctx,definition,marks,compose,t){
  Object.assign(t,{calls:0,pack:0,native:0,decode:0,stateIn:0,stateOut:0,geometry:0,measures:0,shaping:0});
  const {id,fp,revision,base,delta,key}=ctx;
  if(definition.templateId!==id||definition.sections.length!==1||definition.sections[0].source.kind!=='authored'||
    definition.sections[0].source.repeats.length)throw Error('Unsupported layout');
  if(meta && key===trialKey && base && delta){
   if(!delta.ref.part.startsWith('inline:')||!delta.text.isWellFormed())throw Error('Bad patch');
   const next=send(2,{id,revision,fp,base:base.revision,parent:base.fingerprint,nodeId:delta.ref.nodeId,
       part:delta.ref.part.slice(7),text:delta.text,before:delta.before},t);
   if(next!==revision)throw Error('Stale patch');
   t.path='patch';
  } else {
   reset();
   const doc=compose(); t.composedFirst=performance.now();
   if(!wasm)wasm=await load(t);
   t.path='seed';t.nodes=Object.keys(doc.nodes).length;
   meta=send(1,{id,revision,fp,document:doc},t);
   trialKey=key;
  }
  // Binding data lives for the current draw only. No resolved nodes, cell,
  // row or template objects are referenced by the glyph cache.
  binding={sections:[{sectionId:meta.section,definitionId:meta.definition}],sourceMap:Object.create(null)};
  t.inputBytes=t.stateIn;t.replyBytes=t.stateOut;
  return binding;
 }
 async function open(core,base,styles,signal,publish,t){
  const runtime=core.cacheTextRuntime(base);
  let serial=0;
  const pages=[];
  try{
   for(let page=0;page<2;page++){
    signal.throwIfAborted();
    for(let batch=0;;batch++){
     if(batch>8)throw Error('No progress');
     const ask=send(4+page,null,t);
     if(!ask.length)break;
     const start=performance.now(),report=[];
     for(const [index,id,src,text,width,style] of ask){
      const lines=await core.measureText({id,props:{},children:[{type:'text',text}]},styles[style],width,runtime);
      if(!lines.length||lines.some(x=>!x.run||x.runs))throw Error('Unsupported line');
      glyphs[index]={src,runs:lines.map(l=>l.run)};
      report.push([index,lines.map(l=>l.heightPt)]);
     }
     t.shaping+=performance.now()-start;t.measures+=ask.length;
     send(6,report,t);
    }
    // Read coordinates directly from WASM memory. Do not retain this view
    // across another call that could grow WASM memory.
    const g=new Float64Array(wasm.memory.buffer,wasm.frame_ptr(page),wasm.frame_len(page));
    if(g.length<3)throw Error('Missing frame');
    t.geometry+=g.byteLength;
    const [measuredRows,retainedRows,count]=g;
    const p={pageRole:'body',widthPt:meta.w,heightPt:meta.h,backgroundColor:'FFFFFF',
      commands:[],sectionId:meta.section,sectionPageIndex:page,borders:[]};
    let pos=3;
    for(let k=0;k<count;k++){
     const cell=glyphs[g[pos++]],run=cell.runs[g[pos++]],x=g[pos++],y=g[pos++];
     binding.sourceMap[run.nodeId]={origin:'authored',sourceId:cell.src,sectionId:meta.section};
     p.commands.push({...run,id:'run-'+serial++,bounds:{...run.bounds,xPt:x+run.bounds.xPt,yPt:y}});
    }
    for(;pos<g.length;){
     p.borders.push({x1Pt:g[pos++],y1Pt:g[pos++],x2Pt:g[pos++],y2Pt:g[pos++],
       nodeId:meta.table,widthPt:0.5,color:'000000'});
    }
    pages.push(p);
    signal.throwIfAborted();
    await publish({pages:pages.slice()},{closedPages:page+1,tableId:meta.table,measuredRows,retainedRows});
   }
   return 2;
  }finally{binding=undefined;runtime.dispose();}
 }
 return {resolve,reset,open,snapshot:()=>send(3,null)};
}