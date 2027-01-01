import {code, date, fail, scale, txt} from './engine.mjs';
import {allocationStatus, allocationWindow, approvedAllocation} from '../public/allocation-rules.js';
import {splitEntry} from '../public/center-allocation.js';
import {postingCenter} from '../public/center-options.js';

const kind='allocation';
const invalid=()=>fail('راجع بيانات توزيع مركز التكلفة.');
function only(value,keys) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(key=>!keys.includes(key))) invalid();
}

function nextCode(rows) {
  let last=0;
  for (const row of rows) {
    const match=/^CC-ALLOC-(\d{5,8})$/.exec(row.code);
    if (match) last=Math.max(last,Number(match[1]));
  }
  if (last>=99999999) invalid();
  return 'CC-ALLOC-'+String(last+1).padStart(5,'0');
}

function checkStart(data,source,from,ledger) {
  if (from<data.start || from<=data.closedThrough) fail('ابدأ توزيعًا جديدًا بعد آخر قيد للمركز والفترة المقفلة.');
  // Use posted ledger centres, including destinations of earlier allocations.
  // A main centre on an invoice header may be overridden on every posted line.
  let last='';
  for (const entry of ledger().journal) {
    if (entry.date<from || entry.date<=last || entry.voided) continue;
    if (splitEntry(entry).some(part=>part.center===source && part.lines.some(l=>l.debit || l.credit))) last=entry.date;
  }
  if (last) fail('يجب أن يبدأ التوزيع بعد آخر قيد على المركز {source} بتاريخ {last}.',{source,last});
}

function validate(values,data,rows,id,ledger) {
  only(values,['action','source','from','name','targets']);
  const from=date(values.from);
  const source=txt(values.source,'مركز تكلفة',80);
  const centers=new Map(data.events.filter(e=>postingCenter(e) && e.date<=from).map(e=>[e.ref,e]));
  if (!centers.has(source)) fail('راجع مراكز التكلفة وتاريخ بدء التوزيع.');
  if (!Array.isArray(values.targets) || !values.targets.length) fail('أضف مركز تكلفة مستفيدًا واحدًا على الأقل.');
  const used=new Set();
  const targets=values.targets.map((item,index)=>{
    only(item,['center','percent']);
    const center=txt(item.center,'مركز تكلفة',80);
    if (source===center) fail('لا يمكن توزيع مركز التكلفة على نفسه.');
    if (used.has(center)) fail('لا تكرر مركز التكلفة المستفيد {center}.',{center});
    if (!centers.has(center)) fail('راجع مراكز التكلفة وتاريخ بدء التوزيع.');
    used.add(center);
    const ppm=scale(item.percent,6,'نسبة التوزيع',true,100000000);
    if (!ppm) fail('يجب أن تكون نسبة التوزيع في السطر {row} أكبر من صفر.',{row:index+1});
    return {center,ppm,bps:ppm/10000};
  });
  if (targets.reduce((sum,row)=>sum+row.ppm,0)!==100000000) fail('يجب أن يكون مجموع نسب التوزيع 100٪.');
  for (const existing of rows) {
    if (existing.code===id || !approvedAllocation(existing)) continue;
    if (source===existing.source && from===existing.from)
      fail('التوزيع {code} معتمد لهذا المركز بتاريخ {from}.',{code:existing.code,from});
    if (used.has(existing.source) || existing.targets.some(t=>t.center===source))
      fail('يتعارض هذا التوزيع مع التوزيع المعتمد {code}. لا يمكن أن يكون المركز رئيسيًا ومستفيدًا في الوقت نفسه.',{code:existing.code});
  }
  checkStart(data,source,from,ledger);
  const name=txt(values.name,'الاسم',160,true) || centers.get(source).name || source;
  return {source,from,name,targets};
}

// Called under the farm's write lock. Keep old codes reserved so a stale tab
// cannot accidentally modify another document after a rename or a deletion.
export function allocationCommand(body,data,ledger) {
  const {values,version}=body;
  if (!values || typeof values!=='object' || Array.isArray(values) || !Number.isSafeInteger(version) || version<0) invalid();
  const rows=data.professional.filter(r=>r.kind===kind);
  const {action}=values;
  const id=!version && (body.code==='' || body.code===undefined)?nextCode(rows):code(body.code);
  const previous=rows.find(r=>r.code===id);
  if (version!==(previous?.version ?? 0)) return null;
  if (previous?.deleted) invalid();
  const stamp=new Date().toISOString();
  const base={kind,code:id,version:version+1,createdAt:previous?.createdAt || stamp,updatedAt:stamp};
  const status=previous && allocationStatus(previous);
  if (action==='save' || action==='submit') {
    if (previous && status!=='draft') fail('لا يمكن تعديل توزيع معتمد أو ملغى. أنشئ نسخة جديدة.');
    const fields=validate(values,data,rows,id,ledger);
    const draft=action==='save';
    const record={...base,...fields,status:draft?'draft':'submitted',disabled:draft,
      ...(previous?.amendedFrom && {amendedFrom:previous.amendedFrom})};
    const {next,until}=allocationWindow(rows,record);
    return {record,warning:next ? {
      template:'ينتهي هذا التوزيع في {until} لأن التوزيع {code} يبدأ في {from}.',
      values:{code:next.code,from:next.from,until},
    }:undefined};
  }
  if (!previous) invalid();
  only(values,action==='rename'?['action','newCode']:['action']);
  const updated={...previous,...base};
  if (action==='delete' && status==='draft')
    return {record:{...updated,deleted:true,disabled:true}};
  if (action==='cancel' && status==='submitted')
    return {record:{...updated,status:'cancelled',disabled:true}};
  if (action==='amend' && status==='cancelled') {
    if (rows.some(row=>!row.deleted && row.amendedFrom===id)) invalid();
    const newCode=nextCode(rows);
    const {source,name,from,targets}=previous;
    return {record:{kind,code:newCode,version:1,source,name,from,targets,createdAt:stamp,updatedAt:stamp,
      status:'draft',disabled:true,amendedFrom:id},related:[{...updated,amendedBy:newCode}]};
  }
  if (action==='rename') {
    const newCode=code(values.newCode);
    if (rows.some(row=>row.code===newCode)) fail('الرمز مستخدم');
    const related=rows.filter(row=>!row.deleted && (row.amendedFrom===id || row.amendedBy===id)).map(row=>({
      ...row,version:row.version+1,updatedAt:stamp,
      ...(row.amendedFrom===id && {amendedFrom:newCode}),...(row.amendedBy===id && {amendedBy:newCode}),
    }));
    related.push({...updated,disabled:true,deleted:true,renamedTo:newCode});
    return {record:{...updated,status,code:newCode},related};
  }
  invalid();
}
