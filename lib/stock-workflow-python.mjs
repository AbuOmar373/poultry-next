import {readFile} from 'node:fs/promises';
import {Worker} from 'node:worker_threads';
import {fail,today} from './engine.mjs';

const modes=['validate','check-condition','run','condition'];
const validObject=v=>v!==null && typeof v==='object' && !Array.isArray(v);
const shape=(value,keys)=>validObject(value) && Object.keys(value).every(k=>keys.includes(k));
const validText=value=>typeof value==='string' && value.trim() && value.length<=500 &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
const limit=()=>fail('تجاوز نص الموافقة حدود الطول أو التعقيد المسموح بها.');
const invalid=()=>fail('لم تُرجع بيئة Python المعزولة نتيجة صالحة.');
const busy=()=>fail('بيئة Python المعزولة مشغولة. أعد المحاولة بعد قليل.');
let compiled,active=0;

function checkSource({mode,source}) {
  if (!modes.includes(mode) || typeof source!=='string' || !source.trim() ||
      source.length>(mode.endsWith('condition')?1000:12000) || source.includes('\0')) limit();
}

// Construct the wire message here to avoid passing request/session objects
// or application state through a worker. Compilation needs no farm data.
function payload({mode,source,doc={},actor='',checks}) {
  let message;
  if (mode==='validate-all') {
    if (!Array.isArray(checks) || checks.length>128) limit();
    message={mode,checks:checks.map(check=>{
      if (!['validate','check-condition'].includes(check?.mode)) limit();
      checkSource(check);
      return {mode:check.mode,source:check.source};
    })};
  } else {
    checkSource({mode,source});
    message={mode,source};
    if (mode==='run' || mode==='condition') {
      if (!validObject(doc) || typeof actor!=='string') invalid();
      Object.assign(message,{doc,actor,today:today()});
    }
  }
  const input=Buffer.from(JSON.stringify(message));
  if (input.length>1048576) limit();
  return input;
}

// Only the compiled WASM code is reused. A new worker is always stopped
// before releasing a capacity slot, including on timeout or malformed output.
async function invoke(input) {
  compiled??=readFile(new URL(import.meta.resolve('@webpodjs/tool-cpython/bin/python.wasm')))
    .then(bytes=>WebAssembly.compile(bytes));
  const module=await compiled;
  const worker=new Worker(new URL('./stock-workflow-python-worker.mjs',import.meta.url),{
    workerData:{module,input},env:{},execArgv:[],
    resourceLimits:{maxOldGenerationSizeMb:48,maxYoungGenerationSizeMb:8,stackSizeMb:4},
  });
  let timer;
  try {
    return await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>resolve(null),3000);
      worker.once('message',resolve);
      worker.once('error',error=>{
        if (error.code==='ERR_WORKER_OUT_OF_MEMORY' || error.message==='output') resolve(null);
        else reject(error);
      });
      worker.once('exit',()=>reject(Error('guest')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}

function decode(bytes,mode) {
  if (!bytes || bytes.byteLength>32768) limit();
  let value;
  try {
    value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch { invalid(); }
  if (!validObject(value)) invalid();
  if (value.error) {
    if (value.error==='blocked' && validText(value.message))
      fail('منع مسار الموافقة العملية. {message}',{message:value.message.trim()});
    if (value.error==='limit') limit();
    const line=Number.isSafeInteger(value.line) && value.line>=1 && value.line<=12000?value.line:1;
    if (value.error==='syntax') fail('راجع صيغة نص Python في السطر {line}.',{line});
    if (value.error==='runtime') fail('تعذّر تنفيذ نص Python في السطر {line}.',{line});
    invalid();
  }
  const empty={updates:{},messages:[]};
  if (mode==='condition') {
    if (!shape(value,['result']) || typeof value.result!=='boolean') invalid();
    return {...empty,result:value.result};
  }
  if (mode!=='run') {
    if (!shape(value,[])) invalid();
    return empty;
  }
  // Treat the guest as untrusted even when all the Python checks succeeded.
  // Reconstruct the allowed fields rather than merging arbitrary keys.
  if (!shape(value,['updates','messages']) || !shape(value.updates,['priority','review_note']) ||
      !Array.isArray(value.messages) || value.messages.length>8 || !value.messages.every(validText)) invalid();
  const {priority,review_note}=value.updates;
  const updates={};
  if (priority!==undefined) {
    if (!['Low','Medium','High','Urgent'].includes(priority)) invalid();
    updates.priority=priority;
  }
  if (review_note!==undefined) {
    if (!validText(review_note)) invalid();
    updates.review_note=review_note.trim();
  }
  return {updates,messages:value.messages.map(text=>text.trim())};
}

export async function pythonWorkflow(options) {
  if (active>=2) busy();
  const input=payload(options);
  active++;
  try {
    let bytes;
    try { bytes=await invoke(input); }
    catch { invalid(); }
    return decode(bytes,options.mode);
  } finally {
    active--;
  }
}
