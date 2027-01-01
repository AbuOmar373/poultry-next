import {code,date,divRound,fail,moneyFor,quantity,scale,txt} from './engine.mjs';
import {validateInvoiceDate} from './sales-bulk.mjs';
import {baseCurrency,moneyScale} from '../public/base-currency.js';
import {correctiveAvailable,inShift,logFits,scheduleMinute,scheduleRoute,scheduleSlots} from '../public/stock-schedule.js';
import {assignment,employeeKind,employeeRecord,employees} from './stock-employees.mjs';
import {payrollLocked} from '../public/stock-payroll.js';
import {assertSubassemblies} from './stock-subassemblies.mjs';

const stationKind='stock-workstation',cardKind='stock-job-card',routeKind='stock-routing';
const invalid=()=>fail('راجع بيانات المحطة وبطاقة العمل وأوقات التشغيل.');
const blocked=()=>fail('لا تسمح حالة البطاقة أو أمر التصنيع بهذه العملية.');
const sequenceError=()=>fail('راجع ترتيب العمليات والكمية المنجزة في المرحلة السابقة.');
const undoError=()=>fail('اعكس استلام الإنتاج والعمليات اللاحقة المرتبطة أولًا.');
const shiftError=()=>fail('راجع أيام العمل والعطلات وأوقات الورديات وتداخلها.');
const capacityError=()=>fail('وقت التشغيل خارج الوردية أو يتعارض مع طاقة المحطة أو وقت العامل.');
const correctionError=()=>fail('راجع البطاقة الأصلية وكمية التصحيح والعملية المطلوبة.');
const correctionPending=()=>fail('أكمل بطاقات التصحيح أو ألغِها قبل ترحيل الإنتاج أو إقفال الأمر.');
const cardsFor=(data,row)=>row.kind==='stock-work-order' ?
  data.professional.filter(c=>c.kind===cardKind && c.order===row.code && !c.cancelled) : [];
const processed=row=>quantity(row.processed ?? row.produced ?? 0);
const decimal=units=>String(units/1000);
const reason=v=>txt(v.reason,'السبب',500);
const note=value=>txt(value,'الملاحظة',500,true);
const maxMinutes=525600;

function checkedStamp(value) {
  if (!Number.isInteger(scheduleMinute(value))) invalid();
  return value;
}

function amount(currency,minor) {
  const result=String(Number(minor)/moneyScale(currency));
  moneyFor({baseCurrency:currency})(result);
  return result;
}

const cost=(row,minutes)=>divRound(BigInt(scale(row.rate,4,'سعر الوحدة'))*BigInt(minutes)*
  BigInt(moneyScale(row.currency)),600000n);

// Each completed quantity absorbs its own logged time and any setup work
// before it. Round cumulative minutes and fractions once, never per timer.
function completedCost(card,through,day) {
  let minutes=0,units=0,assigned=0;
  for (const log of card.logs) {
    if (!log.end || log.end.slice(0,10)>day) break;
    minutes+=log.minutes;
    const done=quantity(log.qty);
    if (!done) continue;
    const total=cost(card,minutes);
    if (through<=units+done) return assigned+divRound(BigInt(total-assigned)*BigInt(through-units),done);
    units+=done;
    assigned=total;
  }
  fail('أكمل بطاقات العمل للكمية المطلوب استلامها قبل ترحيل الإنتاج.');
}

// ERPNext's corrective operation pool is rounded only after summing all
// time. Spread its unused balance over ordinary production completed by all
// stations. A reversed receipt frees its share for the next receipt.
function correctiveCharge(data,row,day,qty,cards) {
  let pool=0n;
  for (const card of cards) if (card.correctiveFor) {
    if (card.status!=='completed' || card.logs.at(-1).end.slice(0,10)>day) correctionPending();
    if (card.includeCost) {
      if (card.currency!==baseCurrency(data) && Number(card.rate)) invalid();
      pool+=BigInt(scale(card.rate,4,'سعر الوحدة'))*BigInt(card.actualMinutes);
    }
  }
  if (!pool) return 0n;
  const money=moneyFor(data);
  let balance=BigInt(divRound(pool*BigInt(moneyScale(data)),600000n));
  for (const op of row.operations ?? []) if (op.action==='receive' && !op.cancelled && op.correctiveCost)
    balance-=BigInt(money(op.correctiveCost));
  let ready=quantity(row.qty);
  for (const card of cards) if (!card.correctiveFor) {
    const finished=card.logs.reduce((n,l)=>n+(l.end && l.end.slice(0,10)<=day?quantity(l.qty):0),0);
    ready=Math.min(ready,finished);
  }
  const available=ready-processed(row);
  if (available<qty || balance<0n) correctionError();
  return BigInt(divRound(balance*BigInt(qty),available));
}

export function correctiveCost(data,row,day,qty) {
  const cards=cardsFor(data,row);
  return cards.some(c=>c.correctiveFor)?
    amount(baseCurrency(data),correctiveCharge(data,row,day,qty,cards)):null;
}

export function shopCost(data,row,day,qty) {
  const cards=cardsFor(data,row);
  if (!cards.length) return null;
  const prior=processed(row);
  let charges=correctiveCharge(data,row,day,qty,cards);
  for (const card of cards) {
    if (card.correctiveFor) continue;
    if (card.currency!==baseCurrency(data) && Number(card.rate)) invalid();
    charges+=BigInt(completedCost(card,prior+qty,day)-completedCost(card,prior,day));
  }
  return amount(baseCurrency(data),charges);
}

export function checkShopAction(data,row,action) {
  if (!['stop','close','cancel'].includes(action)) return;
  for (const card of cardsFor(data,row)) {
    if (action==='cancel') fail('ألغِ بطاقات العمل قبل إلغاء أمر التصنيع.');
    if (card.status==='in_progress') fail('أوقف مؤقت التشغيل لكل بطاقة عمل قبل إيقاف الأمر أو إقفاله.');
    if (action==='close' && card.correctiveFor && card.status!=='completed') correctionPending();
    if (action==='close' && !card.correctiveFor && (quantity(card.completed)!==processed(row) ||
        card.logs.length && !quantity(card.logs.at(-1).qty)))
      fail('راجع الإنتاج المنجز في بطاقات العمل قبل إقفال الأمر.');
  }
}

function summarize(row) {
  let actualMinutes=0,done=0;
  for (const log of row.logs) if (log.end) {
    actualMinutes+=log.minutes;
    done+=quantity(log.qty);
  }
  const status=row.cancelled?'cancelled':!row.logs.length?'scheduled':!row.logs.at(-1).end?
    'in_progress':done===quantity(row.qty)?'completed':'on_hold';
  return {...row,status,completed:decimal(done),actualMinutes,actualCost:amount(row.currency,cost(row,actualMinutes))};
}

export function shopFloorAt(row,end) {
  if (row.kind===routeKind) return {...row,runs:row.runs.filter(r=>r.date<=end)};
  if (row.kind!==cardKind) return row;
  const logs=row.logs.filter(log=>log.start.slice(0,10)<=end);
  const reversals=row.reversals?.filter(r=>r.start.slice(0,10)<=end);
  if (logs.length===row.logs.length && reversals?.length===row.reversals?.length) return row;
  return summarize({...row,logs,reversals,version:0,futureActivity:true});
}

function workstation(id,v,cards,data) {
  if (v.action!=='save' || (v.disabled!=null && typeof v.disabled!=='boolean')) invalid();
  const capacity=scale(v.capacity,0,'العدد',false,999);
  const rate=String(scale(v.rate ?? 0,4,'سعر الوحدة')/10000);
  const {days,shifts,holidays=[]}=v;
  if (!Array.isArray(days) || !days.length || days.length>7 || new Set(days).size!==days.length ||
      days.some(n=>!Number.isInteger(n) || n<0 || n>6) ||
      !Array.isArray(holidays) || holidays.length>366 || !Array.isArray(shifts) ||
      !shifts.length || shifts.length>14) shiftError();
  const dates=holidays.map(day=>date(day));
  if (new Set(dates).size!==holidays.length) shiftError();
  const time=value=>typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  const periods=shifts.map(shift=>{
    if (!time(shift?.start) || !time(shift?.end) || shift.start>=shift.end) shiftError();
    return {start:shift.start,end:shift.end};
  }).sort((a,b)=>a.start.localeCompare(b.start));
  for (let i=1;i<periods.length;i++) if (periods[i-1].end>periods[i].start) shiftError();
  const result={name:txt(v.name,'الاسم'),currency:baseCurrency(data),capacity,rate,
    days:[...days].sort(),shifts:periods,holidays:dates.sort(),disabled:v.disabled ?? false,note:note(v.note)};
  const open=new Set(data.professional.filter(r=>r.kind==='stock-work-order' &&
    ['submitted','in_progress','stopped'].includes(r.status)).map(r=>r.code));
  const slots=[];
  let running=0;
  for (const card of cards) {
    if (card.station!==id || card.status==='completed' || !open.has(card.order)) continue;
    if (result.disabled) fail('توجد بطاقات تشغيل مرتبطة بالمحطة. راجع مواعيدها قبل تعديل المحطة أو تعطيلها.');
    for (const slot of card.actualMinutes ? [] : card.slots) {
      if (!inShift(result,slot.start,slot.end)) capacityError();
      slots.push([slot.start,1],[slot.end,-1]);
    }
    const log=card.logs.at(-1);
    if (log && !log.end && (!inShift(result,log.start) || ++running>capacity)) capacityError();
  }
  // Ends at the same minute release capacity before the next reservation.
  slots.sort(([a,x],[b,y])=>a.localeCompare(b) || x-y);
  let used=0;
  for (const [,change] of slots) if ((used+=change)>capacity) capacityError();
  return result;
}

function cardFields(v,order,station,slots,data,previous) {
  const fields={date:order.date,order:order.code,item:order.item,unit:order.unit,qty:order.qty,station:station.code,
    operation:v.operation,sequence:v.sequence,...v.team,minutes:v.minutes,start:slots[0].start,
    end:slots.at(-1).end,slots,auto:v.auto,logs:[],currency:baseCurrency(data),rate:station.rate,note:note(v.note),
    ...v.correction,
    ...(previous?.routing && {routing:previous.routing,routingVersion:previous.routingVersion}),
    ...(previous?.reversals && {reversals:previous.reversals})};
  return summarize({...fields,plannedCost:amount(fields.currency,cost(fields,v.minutes))});
}

const receivedAfter=(order,card)=>order.operations.slice(card.operationIndex)
  .some(op=>op.action==='receive' && !op.cancelled);

function correctionFields(v,row,order,station,siblings,data) {
  const original=siblings.find(c=>c.code===code(v.correctiveFor));
  const qty=quantity(v.qty,'الكمية',false);
  if (!original || original.correctiveFor || row && row.correctiveFor!==original.code ||
      v.originalVersion!==original.version || v.includeCost!=null && typeof v.includeCost!=='boolean' ||
      qty>correctiveAvailable(order,original,siblings) ||
      data.items.find(i=>i.code===order.item)?.wholeUnit && qty%1000) correctionError();
  const rate=v.rate==null || v.rate===''?station.rate:String(scale(v.rate,4,'سعر الوحدة')/10000);
  return {correctiveFor:original.code,originalVersion:original.version,forOperation:original.operation,
    sequence:original.sequence,correctiveStart:original.logs.at(-1).end,operationIndex:order.operations.length,
    correctionReason:reason(v),includeCost:v.includeCost ?? false,qty:decimal(qty),rate};
}

function plan(id,v,row,order,station,cards,siblings,data) {
  if (!v.correctiveFor && processed(order) || row?.logs.length || (v.auto!=null && typeof v.auto!=='boolean') ||
      row && (order.code!==row.order || (row.correctiveFor || '')!==(v.correctiveFor || ''))) blocked();
  const correction=v.correctiveFor?correctionFields(v,row,order,station,siblings,data):null;
  const sequence=correction?.sequence ?? scale(v.sequence,0,'الترتيب',false,999);
  const operation=txt(v.operation,'العملية');
  const team=assignment(v,data,{legacy:row});
  const minutes=scale(v.minutes,0,'المدة',false,maxMinutes);
  const start=checkedStamp(v.start);
  if (start.slice(0,10)<order.date || start.slice(0,10)<=data.closedThrough) invalid();
  const phases=correction?[]:siblings.filter(c=>!c.correctiveFor);
  if (!correction && (row && row.sequence!==sequence ||
      sequence>1 && !phases.some(c=>c.sequence===sequence-1) ||
      phases.some(c=>c.sequence===sequence && c.operation===operation ||
        c.sequence>sequence && c.logs.length))) sequenceError();
  const auto=v.auto ?? true;
  let earliest=order.dependencyEnd>start?order.dependencyEnd:start;
  if (correction?.correctiveStart>earliest) earliest=correction.correctiveStart;
  for (const other of phases) if (other.sequence<sequence && other.end>earliest) earliest=other.end;
  if (!auto && earliest!==start) sequenceError();
  const slots=scheduleSlots(station,earliest,minutes,cards,auto,id,{...team,employees:employees(data)});
  if (!slots) capacityError();
  const end=slots.at(-1).end;
  if (phases.some(other=>other.sequence>sequence && other.start<end)) sequenceError();
  return cardFields({operation,sequence,team,minutes,auto,note:v.note,correction},order,station,slots,data,row);
}

// The next station may process a partially finished batch. Check the actual
// completion time at each boundary rather than the current final total.
function checkPrior(siblings,sequence,start,through) {
  for (const card of siblings) if (!card.correctiveFor && card.sequence<sequence) {
    const available=card.logs.reduce((count,l)=>count+(l.end && l.end<=start?quantity(l.qty):0),0);
    if (!available || through>available) sequenceError();
  }
}

function recordTime(v,row,order,station,cards,siblings,data,actor) {
  const {action}=v;
  const begin=action==='start' || action==='resume';
  const finish=action==='pause' || action==='complete';
  if (!begin && !finish && action!=='log' || row.status==='completed' ||
      finish!==(row.status==='in_progress') ||
      action==='start' && row.status!=='scheduled' || action==='resume' && row.status!=='on_hold') blocked();
  const prior=row.logs.at(-1);
  const log=finish ? {...prior} : {
    start:checkedStamp(v.start),...assignment(v,data,{fallback:row,required:true}),
    note:note(v.note),actor,
  };
  const day=log.start.slice(0,10);
  validateInvoiceDate(data,day);
  assertSubassemblies(data,order,day,log.start);
  if (log.start<order.dependencyEnd || log.start<row.correctiveStart) sequenceError();
  if (day<order.date || !finish && prior && prior.end>log.start) invalid();
  let through=quantity(row.completed);
  if (!begin) {
    log.end=checkedStamp(v.end);
    if (log.end<=log.start || log.end.slice(0,10)!==day) shiftError();
    log.minutes=scheduleMinute(log.end)-scheduleMinute(log.start);
    const qty=quantity(v.qty ?? 0,'الكمية');
    if (data.items.find(i=>i.code===order.item)?.wholeUnit && qty%1000)
      fail('يجب أن تكون الكمية بالوحدة الأساسية عددًا صحيحًا.');
    through+=qty;
    const total=quantity(row.qty);
    if (through>total || action==='complete' && through!==total || action==='pause' && through===total)
      fail('راجع الكمية المنجزة والمتبقية على بطاقة العمل.');
    log.qty=decimal(qty);
    log.note=note(v.note) || log.note;
    log.completedBy=actor;
  }
  if (!row.correctiveFor) checkPrior(siblings,row.sequence,log.start,through);
  if (!logFits(station,cards,row.code,log,employees(data))) capacityError();
  return summarize({...row,logs:[...(finish?row.logs.slice(0,-1):row.logs),log]});
}

function jobCard(id,v,row,cards,data,actor) {
  const {action}=v;
  if (row?.cancelled || !row && action!=='submit') blocked();
  const planning=action==='submit';
  const orderCode=planning?code(v.order):row.order;
  const order=data.professional.find(r=>r.kind==='stock-work-order' && r.code===orderCode);
  if (!order || order.cancelled || !['submitted','in_progress'].includes(order.status) &&
      !(order.status==='stopped' && action==='cancel')) blocked();
  const stationCode=planning?code(v.station):row.station;
  const station=data.professional.find(r=>r.kind===stationKind && r.code===stationCode);
  if (!station || station.disabled || station.currency!==baseCurrency(data) && Number(station.rate)) invalid();
  const siblings=cards.filter(r=>r.code!==id && r.order===order.code);
  if (planning) return plan(id,v,row,order,station,cards,siblings,data);
  if (row.correctiveFor && receivedAfter(order,row)) undoError();
  if (action==='cancel') {
    if (row.logs.length || !row.correctiveFor && (processed(order) ||
        siblings.some(c=>!c.correctiveFor && c.sequence>row.sequence))) undoError();
    return summarize({...row,cancelled:true,reason:reason(v)});
  }
  if (action==='abort' || action==='undo') {
    const last=row.logs.at(-1);
    if (!last || (action==='abort')!==!last.end) blocked();
    if (last.end && payrollLocked(data.professional,id,last.start))
      fail('لا يمكن عكس وقت مرتبط بدفعة رواتب. ألغِ الدفعة أولًا إن كانت لا تزال قيد التحضير.');
    // A running timer never affected a stock posting. Permit aborting it
    // with an audit reason even if its original period has since closed.
    if (last.end) validateInvoiceDate(data,last.start.slice(0,10));
    const updated=summarize({...row,logs:row.logs.slice(0,-1),
      reversals:[...(row.reversals ?? []),{...last,reason:reason(v),cancelledBy:actor}]});
    if (!row.correctiveFor && (quantity(updated.completed)<processed(order) ||
        last.end && siblings.some(c=>c.correctiveFor===row.code))) undoError();
    // Before actuals, this card reserves its planned shifts. Do not restore
    // a reservation if another job has since taken one of those slots.
    if (last.end && !updated.logs.length) for (const slot of row.slots) {
      const duration=scheduleMinute(slot.end)-scheduleMinute(slot.start);
      if (!scheduleSlots(station,slot.start,duration,cards,false,id,{...row,employees:employees(data)})) capacityError();
    }
    for (const card of siblings) if (!row.correctiveFor && !card.correctiveFor && card.sequence>row.sequence && card.logs.length &&
        (quantity(card.completed)>quantity(updated.completed) || !quantity(updated.completed))) undoError();
    return updated;
  }
  return recordTime(v,row,order,station,cards,siblings,data,actor);
}

function routeTemplate(v,previous,stations,data) {
  if (!Array.isArray(v.operations) || !v.operations.length || v.operations.length>50 ||
      (v.disabled!=null && typeof v.disabled!=='boolean')) invalid();
  const seen=new Set();
  let stage=0;
  const operations=v.operations.map(entry=>{
    const operation=txt(entry?.operation,'العملية');
    const station=code(entry.station);
    const sequence=scale(entry.sequence,0,'الترتيب',false,999);
    const minutes=scale(entry.minutes,0,'المدة',false,maxMinutes);
    const legacy=previous?.operations.find(o=>o.sequence===sequence && o.operation===operation);
    const team=assignment(entry,data,{legacy,allowInactive:!!v.disabled});
    const machine=stations.find(s=>s.code===station);
    if (!machine || machine.disabled && !v.disabled) invalid();
    if (sequence<stage || sequence>stage+1 || seen.has(sequence+':'+operation)) sequenceError();
    stage=sequence;
    seen.add(sequence+':'+operation);
    return {operation,station,sequence,minutes,...team};
  });
  return {name:txt(v.name,'الاسم'),operations,disabled:v.disabled ?? false,note:note(v.note),runs:previous?.runs ?? []};
}

async function routing(v,row,cards,data,actor,write) {
  const stations=data.professional.filter(r=>r.kind===stationKind);
  if (v.action==='save') return routeTemplate(v,row,stations,data);
  if (v.action!=='schedule' || !row || row.disabled || v.auto!=null && typeof v.auto!=='boolean') blocked();
  const orderCode=code(v.order);
  const order=data.professional.find(r=>r.kind==='stock-work-order' && r.code===orderCode);
  if (!order || !['submitted','in_progress'].includes(order.status) || order.cancelled ||
      processed(order) || cards.some(c=>c.order===orderCode)) blocked();
  const prefix=code(v.prefix),start=checkedStamp(v.start),auto=v.auto ?? true;
  if (prefix.length>40 || start.slice(0,10)<order.date || start.slice(0,10)<=data.closedThrough) invalid();
  const earliest=order.dependencyEnd>start?order.dependencyEnd:start;
  if (!auto && earliest!==start) sequenceError();
  const operations=row.operations.map(op=>({...op,...assignment(op,data,{legacy:op})}));
  const plan=scheduleRoute(operations,stations,cards,earliest,auto,employees(data));
  if (!plan) capacityError();
  const taken=new Set(data.professional.filter(r=>r.kind===cardKind).map(r=>r.code));
  // Check every reference and build all snapshots before the first write.
  // The store holds one tenant transaction across the whole routing.
  const created=plan.map((op,index)=>{
    const id=prefix+'-'+String(index+1).padStart(3,'0');
    if (taken.has(id)) fail('رقم مستند مكرر: {ref}',{ref:id});
    const station=stations.find(s=>s.code===op.station);
    if (station.currency!==baseCurrency(data) && Number(station.rate)) invalid();
    const fields=cardFields({...op,auto,team:assignment(op,data,{legacy:op})},order,station,op.slots,data);
    return {...fields,kind:cardKind,code:id,version:1,routing:row.code,routingVersion:row.version,updatedBy:actor};
  });
  const run={date:order.date,order:order.code,prefix,cards:created.map(c=>c.code),
    start:created.map(c=>c.start).sort()[0],end:created.map(c=>c.end).sort().at(-1),actor};
  for (const card of created) await write(card,'submit');
  return {...row,runs:[...row.runs,run]};
}

export async function saveShopFloor(body,data,{role,actor,write}) {
  if (!['owner','accountant'].includes(role)) fail('ليست لديك صلاحية لهذه العملية');
  const {kind,version,values:v}=body;
  const id=code(body.code);
  if (![stationKind,cardKind,routeKind,employeeKind].includes(kind) || !v || typeof v!=='object' || Array.isArray(v) ||
      !Number.isSafeInteger(version) || version<0) invalid();
  const previous=data.professional.find(r=>r.kind===kind && r.code===id);
  if (version!==(previous?.version ?? 0)) return null;
  const cards=data.professional.filter(r=>r.kind===cardKind && !r.cancelled);
  const fields=kind===employeeKind ? employeeRecord(id,v,previous,cards,data)
    : kind===routeKind ? await routing(v,previous,cards,data,actor,write)
    : kind===stationKind ? workstation(id,v,cards,data) : jobCard(id,v,previous,cards,data,actor);
  const result={...fields,code:id,kind,version:version+1,updatedBy:actor};
  await write(result,v.action);
  return result;
}
