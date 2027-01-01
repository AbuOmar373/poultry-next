// Only this file talks to the WASM module. Each invocation has a fresh JS
// isolate, a new guest memory, its own stdin and a read-only virtual root.
// Never substitute node:wasi, a host Python interpreter, or a JS bridge here.
import {readFileSync} from 'node:fs';
import {randomFillSync} from 'node:crypto';
import {parentPort,workerData} from 'node:worker_threads';
import {ConsoleStdout,Directory,File,OpenFile,PreopenDirectory,WASI,wasi} from '@bjorn3/browser_wasi_shim';

const {module,input}=workerData;
const script=readFileSync(new URL('./stock-workflow-guest.py',import.meta.url),'utf8');
const archive=readFileSync(new URL(import.meta.resolve('@webpodjs/tool-cpython/lib/python315.zip')));
const stdin=new OpenFile(new File(input,{readonly:true}));
const root=new PreopenDirectory('/',new Map([['lib',new Directory([
  ['python315.zip',new File(archive,{readonly:true})],
  ['python3.15',new Directory([['lib-dynload',new Directory([])]])],
])]]));
const output=Buffer.alloc(32768);
let size=0,written=0;
const stdout=new ConsoleStdout(bytes=>{
  output.set(bytes,size);
  size+=bytes.length;
});
const stderr=new ConsoleStdout(()=>{});
const runtime=new WASI(['/bin/python','-B','-P','-S','-c',script],['PYTHONHOME=/'],[stdin,stdout,stderr,root],{debug:false});
// The pinned CPython binary imports memory (640 pages minimum). It cannot
// grow past 96 MiB. This memory is never shared with another script.
const memory=new WebAssembly.Memory({initial:640,maximum:1536,shared:true});
const api=runtime.wasiImport;
const allow=new Set([
  'args_get','args_sizes_get','environ_get','environ_sizes_get','clock_time_get',
  'fd_close','fd_fdstat_get','fd_filestat_get','fd_prestat_get','fd_prestat_dir_name',
  'fd_readdir','fd_seek','fd_tell','proc_exit','sched_yield',
]);
const unavailable=()=>wasi.ERRNO_NOSYS;
const preview={};
const wasix={};
for (const {name,module:namespace} of WebAssembly.Module.imports(module)) {
  if (namespace==='wasi_snapshot_preview1')
    preview[name]=allow.has(name)?api[name]:unavailable;
  if (namespace==='wasix_32v1') wasix[name]=unavailable;
}
// No WASIX descriptors are inherited or passed to child processes. The
// CPython libc still queries and sets close-on-exec on the library zip.
wasix.fd_fdflags_get=(fd,ptr)=>{
  new DataView(memory.buffer).setUint16(ptr,0,true);
  return 0;
};
wasix.fd_fdflags_set=()=>0;

preview.random_get=(ptr,len)=>{
  if (len<0 || len>1048576) return wasi.ERRNO_PERM;
  randomFillSync(new Uint8Array(memory.buffer,ptr,len));
  return 0;
};
preview.path_open=(fd,flags,p,n,open,...rest)=>{
  if (n>4096 || open & ~wasi.OFLAGS_DIRECTORY || runtime.fds.length>=2048) return wasi.ERRNO_PERM;
  return api.path_open(fd,flags,p,n,open,...rest);
};
preview.path_filestat_get=(fd,flags,p,n,out)=>n>4096?wasi.ERRNO_PERM:api.path_filestat_get(fd,flags,p,n,out);
// Reject oversized vectors before the browser shim copies any guest data.
for (const op of ['fd_read','fd_pread','fd_write']) {
  preview[op]=(fd,ptr,count,...rest)=>{
    if (count<0 || count>256) return wasi.ERRNO_PERM;
    if (op==='fd_write') {
      if (fd!==1 && fd!==2) return wasi.ERRNO_ROFS;
      const vectors=new DataView(memory.buffer,ptr,count*8);
      for (let i=0;i<count;i++) written+=vectors.getUint32(i*8+4,true);
      if (written>output.length) throw Error('output');
    }
    return api[op](fd,ptr,count,...rest);
  };
}

const instance=await WebAssembly.instantiate(module,{
  env:{memory},
  wasi_snapshot_preview1:preview,
  wasix_32v1:wasix,
  wasi:{'thread-spawn':()=>-1},
});
if (runtime.start(instance)!==0) throw Error('guest');
parentPort.postMessage(output.subarray(0,size));
