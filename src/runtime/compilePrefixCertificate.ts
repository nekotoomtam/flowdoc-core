import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import type {FontResource} from './exportResources.js';
export function compile(executable:string,font:FontResource,alphabet:string,signal:AbortSignal|undefined):Promise<unknown>{
 return new Promise((resolve,reject)=>{
  let exited:Promise<void>;
  const child=execFile(executable,['-I',fileURLToPath(new URL('../../runtime/python/prefixFit.py',import.meta.url))],{timeout:15000,maxBuffer:65536,windowsHide:true,killSignal:'SIGKILL'},(error,stdout)=>{
   // Abort can invoke execFile's callback before the OS child has closed.
   // Runtime.close must not resolve while the compiler still owns a font file.
   void exited.then(()=>{if(error){reject(error);return;}try{resolve(JSON.parse(stdout));}catch(e){reject(e);}});
  });
  const abort=()=>{child.kill('SIGKILL');};
  exited=new Promise(done=>child.once('close',()=>{signal?.removeEventListener('abort',abort);done();}));
  // execFile's killSignal governs its timeout, not spawn's AbortSignal path.
  signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
  child.stdin?.on('error',()=>{});
  child.stdin?.end(JSON.stringify({fontPath:font.path,sha256:font.sha256,alphabet}));
 });
}
