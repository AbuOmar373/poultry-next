import { code, date, fail, monthEnd, txt } from './engine.mjs';
import { fiscalEnd, fiscalStart, isShortYear, standardFiscalEnd } from '../public/fiscal-year.js';

const invalid=()=>fail('تعريف غير صالح');
const flag=value=>typeof value==='boolean' ? value : invalid();
const used=()=>fail('لا يمكن حذف سنة مالية مرتبطة بحركات أو خطط أو تقارير.');
const overlap=(row,from,to)=>row.from<=to && row.to>=from;
const only=(fields,keys)=>{
  if (Object.keys(fields).some(k=>!keys.includes(k))) invalid();
};
const normalized=value=>value.normalize('NFKC').toLowerCase();

export function fiscalYear(id,values,data) {
  only(values,['name','startDate','endDate','isShortYear','from','to','disabled']);
  const records=data.professional ?? [];
  const years=records.filter(r=>r.kind==='fiscal-year');
  const old=years.find(r=>r.code===id);
  const legacy=values.from!==undefined || values.to!==undefined;
  let startDate,endDate,custom;
  if (legacy) {
    // Accept earlier monthly clients, without interpreting invalid long ranges
    // as intentional changes to a normal year.
    if (values.startDate!==undefined || values.endDate!==undefined) invalid();
    monthEnd(values.from);
    startDate=values.from+'-01';
    endDate=monthEnd(values.to);
    if (values.isShortYear===undefined && (startDate>endDate || endDate>standardFiscalEnd(startDate)))
      fail('السنة المالية من شهر إلى اثني عشر شهرًا.');
    custom=flag(values.isShortYear ?? (standardFiscalEnd(startDate)!==endDate));
  } else {
    startDate=date(values.startDate===undefined && old?fiscalStart(old):values.startDate);
    custom=flag(values.isShortYear===undefined ? !!old && isShortYear(old) : values.isShortYear);
    endDate=date(values.endDate!==undefined ? values.endDate : old?fiscalEnd(old):custom?'':standardFiscalEnd(startDate));
  }
  if (old && (fiscalStart(old)!==startDate || fiscalEnd(old)!==endDate || isShortYear(old)!==custom))
    fail('لا يمكن تغيير تاريخي السنة المالية أو نوعها بعد الحفظ.');
  if (startDate>endDate) fail('يجب ألا تسبق نهاية السنة المالية بدايتها.');
  if (!custom && endDate!==standardFiscalEnd(startDate))
    fail('يجب أن تنتهي السنة العادية قبل الذكرى السنوية لبدايتها بيوم واحد.');
  const name=txt(values.name===undefined ? old?.name : values.name,'الاسم',140);
  if (/[\p{Cc}\p{Cf}]/u.test(name)) invalid();
  if (years.some(r=>r!==old && (normalized(r.name)===normalized(name) || normalized(r.code)===normalized(id))))
    fail('اسم السنة المالية أو رمزها مستخدم بالفعل.');
  if (years.some(r=>r!==old && fiscalStart(r)<=endDate && fiscalEnd(r)>=startDate))
    fail('تتداخل الفترة مع سنة مالية أخرى.');
  const from=startDate.slice(0,7),to=endDate.slice(0,7);
  const disabled=flag(values.disabled===undefined ? !!old?.disabled : values.disabled);
  // Budget documents allocate whole months. Never split an existing plan
  // when introducing a new fiscal boundary.
  for (const row of records) {
    if (row.deleted || !overlap(row,from,to)) continue;
    if (row.kind==='annual-budget' && (row.from<from || row.to!==to || endDate!==monthEnd(to) ||
        row.from===from && startDate!==from+'-01'))
      fail('لا يمكن تغيير حدود سنة مالية مستخدمة.');
    if (row.kind==='budget-document' && row.status!=='cancelled' &&
        (disabled || row.from>from || row.to<to || startDate!==from+'-01' && from===row.from ||
         endDate!==monthEnd(to) && to===row.to)) fail('لا يمكن تغيير حدود سنة مالية مستخدمة.');
  }
  return {name,from,to,startDate,endDate,isShortYear:custom,disabled,autoCreated:!!old?.autoCreated};
}

// Validate the whole file against a growing in-memory set. No row is
// written until the final one has passed, under the same tenant lock.
export function importFiscalYears(body,data) {
  const {values,version}=body;
  only(values,['action','years']);
  if (body.code!=='import' || version!==0 || !Array.isArray(values.years) ||
      !values.years.length || values.years.length>100) invalid();
  const view={...data,professional:[...data.professional]};
  const rows=[];
  for (const entry of values.years) {
    if (!entry || typeof entry!=='object' || Array.isArray(entry)) invalid();
    const {code:key,...fields}=entry;
    const id=code(key);
    if (view.professional.some(r=>r.kind==='fiscal-year' && normalized(r.code)===normalized(id)))
      fail('اسم السنة المالية أو رمزها مستخدم بالفعل.');
    const row={...fiscalYear(id,fields,view),kind:'fiscal-year',code:id,version:1};
    rows.push(row);
    view.professional.push(row);
  }
  return {record:rows.pop(),related:rows};
}

export function deleteFiscalYear(values,row,data) {
  only(values,['action']);
  if (!row) invalid();
  const from=fiscalStart(row),to=fiscalEnd(row);
  const within=entry=>entry.date>=from && entry.date<=to;
  if (data.closedThrough>=from && data.start<=to ||
      ['events','salesDrafts','purchaseDrafts','journalDrafts','paymentDrafts'].some(k=>data[k]?.some(within)) ||
      data.professional.some(r=>!r.deleted && (r.fiscalYear===row.code ||
        ['annual-budget','budget-document'].includes(r.kind) && overlap(r,row.from,row.to))) ||
      data.budgets?.some(plan=>plan.lines?.length && (plan.code ?? plan.month)>=row.from && (plan.code ?? plan.month)<=row.to)) used();
  return {record:{...row,deleted:true,version:row.version+1}};
}
