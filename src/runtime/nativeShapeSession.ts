import {spawn} from 'node:child_process';

type Request={text:string;resolve:(value:any)=>void;reject:(error:Error)=>void};

/** One font per process. Length-prefixed UTF-8 requests, one JSON line per response. */
export class NativeShapeSession {
 private readonly child;
 private readonly exited:Promise<void>;
 private failure:Error|undefined;
 private pending:Request[]=[];
 private queue:Request[]=[];
 private timer:ReturnType<typeof setTimeout>|undefined;
 private chunks:Buffer[]=[];
 private bytes=0;
 constructor(executable:string,args:string[],private readonly limits={timeout:30_000,maxBuffer:16*1024*1024}){
  this.child=spawn(executable,args,{windowsHide:true,stdio:['pipe','pipe','ignore']});
  this.exited=new Promise(resolve=>this.child.once('close',()=>{this.fail(Error('Native shaper closed'));resolve();}));
  this.child.on('error',()=>this.fail(Error('Native shaper unavailable')));
  this.child.stdin.on('error',()=>this.fail(Error('Native shaper input failed')));
  this.child.stdout.on('error',()=>this.fail(Error('Native shaper output failed')));
  this.child.stdout.on('data',(chunk:Buffer)=>{
   // The OS may split a JSON line or return several responses at once.
   // Apply the limit to each frame and match only already-sent requests.
   while(chunk.length&&!this.failure){
    const request=this.pending[0],newline=chunk.indexOf(10);
    if(!request||(newline>=0&&newline<chunk.length-1&&this.pending.length===1)){this.fail(Error('Unexpected native response'));return;}
    const bytes=newline<0?chunk.length:newline+1;
    this.bytes+=bytes;
    if(this.bytes>this.limits.maxBuffer){this.fail(Error('Native response too large'));return;}
    this.chunks.push(chunk.subarray(0,bytes));
    if(newline<0)return;
    try{
     const value=JSON.parse(Buffer.concat(this.chunks,this.bytes).toString('utf8'));
     if(value.text!==request.text)throw Error('Mismatched native response');
     this.pending.shift();this.chunks=[];this.bytes=0;request.resolve(value);
    }catch{this.fail(Error('Invalid native response'));return;}
    chunk=chunk.subarray(bytes);
   }
   if(!this.pending.length){clearTimeout(this.timer);this.pump();}
  });
 }
 private fail(error:Error){
  this.failure??=error;clearTimeout(this.timer);
  for(const req of [...this.pending,...this.queue])req.reject(this.failure);
  this.pending=[];this.queue=[];this.chunks=[];this.bytes=0;this.child.kill('SIGKILL');
 }
 assertUsable(){if(this.failure)throw this.failure;}
 request(text:string):Promise<any>{
  if(this.failure)return Promise.reject(this.failure);
  if(!text.isWellFormed()||Buffer.byteLength(text)>this.limits.maxBuffer)return Promise.reject(Error('Invalid native input'));
  return new Promise((resolve,reject)=>{
   this.queue.push({text,resolve,reject});
   if(this.queue.length===1)queueMicrotask(()=>this.pump());
  });
 }
 private pump(){
  if(this.failure||this.pending.length||!this.queue.length)return;
  // Keep long requests serial. Preserve native input framing and FIFO order.
  let count=0;
  while(count<8&&count<this.queue.length&&this.queue[count]!.text.length<=256)count++;
  this.pending=this.queue.splice(0,count||1);
  const frames:Buffer[]=[];
  for(const request of this.pending){
   const body=Buffer.from(request.text),header=Buffer.alloc(4);header.writeUInt32BE(body.length);
   frames.push(header,body);
  }
  this.timer=setTimeout(()=>this.fail(Error('Native shaper timed out')),this.limits.timeout);
  try{this.child.stdin.write(Buffer.concat(frames));}catch{this.fail(Error('Native shaper input failed'));}
 }
 async close():Promise<void>{this.fail(Error('Native session closed'));await this.exited;}
}
