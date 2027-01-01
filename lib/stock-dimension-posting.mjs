import {chart,code,date,fail,txt} from './engine.mjs';
import {validateInvoiceDate} from './sales-bulk.mjs';
import {companyAccountOptions} from '../public/company-accounts.js';
import {dimensionPreview,dimensionReplay} from '../public/stock-inventory-dimensions.js';
import {valuationMethod} from './stock-valuation.mjs';
import {STOCK} from '../public/periodic-inventory.js';

export const postingKind='stock-dimension-posting';
const invalid=()=>fail('راجع بُعد التقييم وحساب التسوية وتاريخ سريان الترحيل.');
const policies=data=>(data.professional ?? []).filter(p=>p.kind===postingKind).sort((a,b)=>a.date.localeCompare(b.date));

export function postingThrough(data,through) {
  const last=policies(data).at(-1);
  const day=last?.stopDate ?? last?.date;
  return day && day>through?day:through;
}

// Policies are dated, additive records. Ending one reverses only its
// outstanding balance in the open period and keeps earlier journals intact.
export function dimensionPostingRecord({code:id,values:v},data,previous,context,ledger) {
  if (context.role!=='owner') fail('ليست لديك صلاحية لهذه العملية');
  const day=date(v.date);
  validateInvoiceDate(data,day);
  const company=data.professional.find(p=>p.kind==='company');
  if (company?.frozenThrough>=day && company.frozenRole!==context.role)
    fail('التاريخ ضمن فترة تجميد الحسابات. راجع تاريخ الحركة أو صلاحية الاستثناء.');
  if (data.professional.some(p=>p.kind==='stock-closing' && !p.cancelled && p.date>=day))
    fail('اختر فترة مخزون مفتوحة بعد آخر إقفال.');
  const latest=policies(data).at(-1);
  function verify(dimension) {
    if (v.preview===undefined) return;
    const through=date(v.preview?.through);
    if (through<day) invalid();
    const expected=dimensionPreview({materialMoves:ledger().materialMoves,stockRecords:data.professional,
      valuationMethod:valuationMethod(data)},{dimension,date:day,through,stop:!!previous});
    if (['debit','credit','opening'].some(k=>!Number.isSafeInteger(expected[k]) || expected[k]!==v.preview[k]))
      fail('تغيّرت فروق التقييم منذ المعاينة. حدّث التقرير وراجع التسوية.');
  }
  if (previous) {
    if (v.action!=='stop' || previous!==latest || previous.stopDate || day<=previous.date) invalid();
    verify(previous.dimension);
    return {...previous,stopDate:day,stoppedBy:context.actor,reason:txt(v.reason,'السبب',500)};
  }
  if (v.action!=='start' || id.length>45 || latest && (!latest.stopDate || day<latest.stopDate) ||
      v.previous!==undefined && (latest?.code ?? '')!==v.previous) invalid();
  const dimension=code(v.dimension);
  const axis=data.professional.find(r=>r.kind==='stock-inventory-dimension' && r.code===dimension);
  const account=code(v.account || company?.stockAdjustmentAccount || '515');
  if (!axis || axis.disabled || !axis.validateNegative || v.dimensionVersion!==undefined && v.dimensionVersion!==axis.version ||
      !companyAccountOptions({chartOfAccounts:chart(data.customAccounts)},'stockAdjustmentAccount').some(([id])=>id===account))
    invalid();
  verify(dimension);
  return {date:day,dimension,account,startedBy:context.actor,note:txt(v.note,'الملاحظة',500,true)};
}

// The ordinary valuation remains the cost basis of each physical event.
// The difference is carried separately so a later sale or transfer releases
// precisely the outstanding adjustment, even after a backdated correction.
export function dimensionPostings(data,method,{items,moves,refs,post,add}) {
  const schedule=policies(data).flatMap(p=>[{day:p.date,policy:p},
    ...(p.stopDate?[{day:p.stopDate,policy:p,stop:true}]:[])]);
  if (!schedule.length) return;
  const offsets=new Map();
  let cursor=0,active,replay,parts,transfer;
  const current=id=>offsets.get(id) ?? 0;
  function update(move,changes,boundary) {
    const {code:policy,dimension,account}=active;
    const {item,date,ref,lineNo}=move;
    const stock=STOCK[items.get(item).group];
    let delta=0;
    for (const part of changes) {
      if (!Number.isSafeInteger(part.amount)) fail('تجاوز حد الدقة الحسابية');
      delta=add(delta,part.amount);
      post({policy,dimension,account,stock,item,date,ref,lineNo,...part,...(boundary && {boundary})});
    }
    if (!changes.length && !current(item)) return;
    const next=add(current(item),delta);
    offsets.set(item,next);
    const {value,balanceValue,transferValue}=move;
    move.dimensionPosting={policy,dimension,parts:changes,value,balanceValue,
      ...(transferValue!=null && {transferValue}),...(boundary && {boundary})};
    move.value=add(value,delta);
    move.balanceValue=add(balanceValue,next);
    if (move.type==='transfer') move.transferValue=transfer;
  }

  function through(day) {
    while (cursor<schedule.length && schedule[cursor].day<=day) {
      const step=schedule[cursor++],{policy,stop}=step;
      if (!stop) {
        active=policy;
        replay=dimensionReplay({stockRecords:data.professional,valuationMethod:method},{
          dimension:policy.dimension,onEntry:(bin,amount,expected)=>{
            if (parts && expected>0) transfer=expected;
            if (parts && amount) parts.push({location:bin.location,tag:bin.tag,amount,expected});
          },
        });
        for (const move of moves) replay.add(move);
      }
      const ref='DVP-'+policy.code+(stop?'-OFF':'-ON');
      if (refs.has(ref)) fail('رقم مستند مكرر: {ref}',{ref});
      refs.add(ref);
      // Settle the whole item atomically. Opposite differences can remain
      // on emptied shelves. Recording them as successive stock balances
      // would briefly leave a non-zero amount with no units on hand.
      const byItem=new Map();
      for (const bin of replay.bins.values()) {
        if (bin.rejected || !bin.variance) continue;
        const {item,location,tag}=bin;
        if (!byItem.has(item)) byItem.set(item,[]);
        byItem.get(item).push({location,tag,amount:stop?bin.variance:-bin.variance});
      }
      let n=0;
      for (const [item,changes] of byItem) {
        const master=items.get(item);
        const move={item,date:step.day,ref,lineNo:++n,type:'adjust',location:changes[0].location,to:'',flock:'',
          qty:0,enteredQty:'0',stockQty:'0',value:0,balance:master.qty,balanceValue:master.value};
        update(move,changes,stop?'stop':'start');
        moves.push(move);
      }
      if (stop) {
        if ([...offsets.values()].some(Boolean)) fail('فشل مطابقة السجلات الفرعية مع الحسابات');
        active=replay=undefined;
      }
    }
  }

  function movement(move) {
    if (!active) return;
    parts=[];
    transfer=0;
    replay.add(move);
    const changes=parts;
    parts=undefined;
    update(move,changes);
  }
  return {through,movement,value:item=>add(item.value,current(item.code))};
}
