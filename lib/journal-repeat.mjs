import {randomUUID} from 'node:crypto';
import {addMonths,date,dayNo,fail,fromDay,monthEnd,today,txt} from './engine.mjs';
import {transact} from './database.mjs';
import {checkCenterSelection} from './center-guards.mjs';

const kind = 'journalRepeat';
const months = new Map([['monthly',1],['quarterly',3],['half_yearly',6],['yearly',12]]);
const days = new Map([['daily',1],['weekly',7],['fortnightly',14]]);
const invalid = ()=>fail('راجع القيد الأصلي وتواريخ التكرار وطريقة الإنشاء.');
const onDay = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'});

// Anchor every occurrence to the original day. A short February must not
// move a series that started on January 31 permanently to the 28th.
export function occurrence(rule,index) {
  const {start,frequency,lastDay,end} = rule;
  let day = months.has(frequency) ? addMonths(start,index*months.get(frequency)) :
    fromDay(dayNo(start)+index*days.get(frequency));
  if (day>'2099-12-31') return null;
  if (lastDay) day=monthEnd(day.slice(0,7));
  return end && day>end ? null : day;
}

function original(data,ref) {
  const entry = data.events.find(e=>e.ref===ref && e.type==='journal' && !e.transfer && !e.opening);
  const doc = data.journalEntries.find(e=>e.ref===ref) ?? entry;
  if (!entry || !doc || !['journal','bank','cash','card','contra','excise','deferred_expense','deferred_revenue','exchange_gain_loss']
    .includes(doc.voucherType ?? 'journal') || data.events.some(e=>e.journalRef===ref)) invalid();
  return doc;
}

function copy(doc,ref,day) {
  const shift = value=>value && fromDay(dayNo(value)+dayNo(day)-dayNo(doc.date));
  // Use the original source amounts, never the previous converted or net postings.
  // A reference to a cheque or an invoice must not be reused for a later period.
  return {type:'journal',ref,date:day,note:doc.note,voucherType:doc.voucherType,book:doc.book,
    center:doc.center,project:doc.project,dimensions:doc.dimensions,paymentMode:doc.paymentMode,party:doc.party,
    journalTemplate:doc.journalTemplate,withholding:doc.withholding,
    ...(doc.referenceNo && {referenceNo:ref,referenceDate:shift(doc.referenceDate)}),
    ...(doc.billNo && {billNo:ref,billDate:shift(doc.billDate)}),dueDate:shift(doc.dueDate),
    lines:doc.lines.map(({account,debit,credit,party,center,book,project,dimensions,remark,rateRef})=>
      ({account,debit,credit,party,center,book,project,dimensions,remark,rateRef}))};
}

export function journalRepeats({masters,datasetKey,users,audit,load,journals}) {
  const key = (mode,code)=>({...datasetKey(mode),kind,code});
  const read = async (mode,ref)=>{
    const row = await masters.findOneBy(key(mode,ref));
    return row && JSON.parse(row.payload);
  };
  async function persist(mode,rule,actor,detail) {
    const {id,time} = await audit(mode,'master',actor,'journalRepeat '+rule.source+' · '+detail);
    const next = {...rule,version:Number(id),modified:time};
    await masters.upsert({...key(mode,rule.source),payload:JSON.stringify(next)},['tenant_id','mode','kind','code']);
    return next;
  }
  async function schedule(mode,body,actor,language) {
    const ref = txt(body.originalRef,'رقم المستند',80);
    const old = await read(mode,ref);
    if ((old?.version ?? 0)!==body.version) return null;
    if (body.operation==='pause') {
      if (!old?.enabled) invalid();
      return persist(mode,{...old,enabled:false},actor,'OFF');
    }
    const data = await load(mode);
    const doc = original(data,ref);
    checkCenterSelection(data.events,doc);
    if (body.operation==='resume') {
      if (!old?.next || old.enabled && !old.failed) invalid();
      return persist(mode,{...old,actor,language,enabled:true,failed:false},actor,'ON');
    }
    const {frequency,output,lastDay=false} = body;
    const start = date(body.start), end = body.end ? date(body.end) : '';
    if (body.operation!=='configure' || !['save','submit'].includes(output) ||
        (!months.has(frequency) && !days.has(frequency)) || typeof lastDay!=='boolean' ||
        lastDay && !months.has(frequency) || start<=doc.date || start<=(old?.lastDate ?? '') ||
        end && end<start || start<today()) invalid();
    const rule = {source:ref,prefix:old?.prefix ?? 'JR-'+randomUUID().slice(0,12),start,end,frequency,output,lastDay,
      index:0,enabled:true,actor,language,count:old?.count ?? 0,lastDate:old?.lastDate,lastRef:old?.lastRef};
    rule.next=occurrence(rule,0);
    if (!rule.next) invalid();
    return persist(mode,rule,actor,[rule.next,frequency,output,end].join(' · '));
  }
  async function due(mode,ref,day) {
    const rule = await read(mode,ref);
    return rule?.enabled && rule.next && rule.next<=day && !rule.failed ? rule : null;
  }
  async function run(mode,ref,day) {
    const rule = await due(mode,ref,day);
    if (!rule) return;
    const actor = await users.findOneBy({tenant_id:datasetKey(mode).tenant_id,username:rule.actor,active:1});
    if (!actor || !['accountant','owner'].includes(actor.role)) invalid();
    const data = await load(mode);
    if (rule.next<=data.closedThrough) invalid();
    const doc = original(data,ref);
    const nextRef = rule.prefix+'-'+rule.next;
    const event = copy(doc,nextRef,rule.next);
    const result=await journals.save(mode,{action:rule.output,version:0,event},rule.actor,rule.language);
    // A committed occurrence always advances the cursor in the same
    // transaction. A pre-existing number cannot be our own retry.
    if (!result || result.alreadySaved) invalid();
    const index=rule.index+1, next=occurrence(rule,index);
    await persist(mode,{...rule,index,next,enabled:!!next,count:rule.count+1,lastDate:rule.next,lastRef:nextRef},
      rule.actor,nextRef+' · '+rule.output);
    return next;
  }
  async function failure(mode,ref,version) {
    const rule=await read(mode,ref);
    if (rule?.enabled && rule.version===version)
      await persist(mode,{...rule,failed:true},'@journal-repeat','FAILED · '+rule.next);
  }
  async function guard(mode,ref) {
    if ((await read(mode,ref))?.enabled) fail('أوقف تكرار القيد قبل عكسه أو إلغائه.');
  }
  return {schedule,run,guard,failure,due};
}

// One transaction per occurrence: both the generated voucher and its cursor
// commit together. Concurrent workers recheck the cursor under the farm lock.
export async function repeatDueJournals(connection,access,now) {
  const day=onDay.format(now);
  const rows=await transact(db=>db.manager.getRepository('masters').find({where:{kind,mode:'live'}}),false,undefined,connection);
  for (const {tenant_id:tenant,mode,code,payload} of rows) {
    const rule=JSON.parse(payload);
    if (!rule.enabled || rule.failed || !rule.next || rule.next>day) continue;
    // Drain a bounded backlog per farm without blocking the other timers.
    for (let n=0;n<12;n++) {
      let version;
      try {
        const next=await access(tenant,async repeats=>{
          version=(await repeats.due(mode,code,day))?.version;
          if (version) return repeats.run(mode,code,day);
        });
        if (!next || next>day) break;
      } catch {
        if (version) await access(tenant,repeats=>repeats.failure(mode,code,version)).catch(()=>{});
        break;
      }
    }
  }
}
