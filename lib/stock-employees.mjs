import {code,date,fail,txt} from './engine.mjs';
import {employeeAvailable,employeeRefs} from '../public/stock-schedule.js';

export const employeeKind='stock-employee';
export const employees=data=>data.professional.filter(row=>row.kind===employeeKind);
const folded=s=>s.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
const invalid=()=>fail('راجع بيانات الموظف وتواريخ العمل والإجازات.');
const unavailable=()=>fail('اختر موظفًا نشطًا ومتفرّدًا لكل عضو في فريق العمل.');
const assigned=()=>fail('تتعارض بيانات الموظف مع بطاقة عمل مرتبطة. راجع تكليفه وفترات عمله.');
const activeAccount=(data,username)=>!username || data.shopUsers?.some(u=>u.username===username && !!u.active);

export function employeeRecord(id,v,previous,cards,data) {
  if (v.action!=='save' || v.disabled!=null && typeof v.disabled!=='boolean') invalid();
  const name=txt(v.name,'الاسم');
  const username=txt(v.username,'اسم المستخدم',40,true).toLowerCase();
  const payrollId=txt(v.payrollId===undefined?previous?.payrollId:v.payrollId,'معرّف الرواتب',80,true);
  if (/[\p{Cc}\p{Cf}]/u.test(payrollId)) invalid();
  if (payrollId && employees(data).some(r=>r.code!==id && r.payrollId && folded(r.payrollId)===folded(payrollId)))
    fail('معرّف الرواتب مرتبط بموظف آخر.');
  if (previous && payrollId!==(previous.payrollId || '') && data.professional.some(r=>r.kind==='stock-payroll' &&
      ['prepared','sending','failed'].includes(r.status) && r.lines.some(line=>line.employeeCode===id)))
    fail('لا يمكن تغيير معرّف الرواتب مع وجود دفعة معلّقة لهذا الموظف.');
  const department=txt(v.department,'القسم',160,true);
  const designation=txt(v.designation,'المسمى الوظيفي',160,true);
  const joiningDate=v.joiningDate?date(v.joiningDate):'';
  const relievingDate=v.relievingDate?date(v.relievingDate):'';
  const disabled=v.disabled ?? false;
  const days=v.holidays ?? [];
  if (relievingDate && joiningDate>relievingDate || !Array.isArray(days) || days.length>366) invalid();
  const holidays=days.map(day=>date(day)).sort();
  if (new Set(holidays).size!==holidays.length) invalid();
  if (employees(data).some(r=>r.code!==id && (folded(r.code)===folded(id) || username && r.username===username)))
    fail('رمز الموظف أو حساب المستخدم مرتبط بموظف آخر.');
  if (!activeAccount(data,username) && !(disabled && username===previous?.username))
    fail('اختر حساب مستخدم نشطًا من هذه المزرعة.');
  const result={name,username,payrollId,department,designation,joiningDate,relievingDate,disabled,holidays,
    note:txt(v.note,'الملاحظة',500,true)};
  const open=new Set(data.professional.filter(r=>r.kind==='stock-work-order' &&
    ['submitted','in_progress','stopped'].includes(r.status)).map(r=>r.code));
  for (const card of cards) {
    const scheduled=card.status!=='completed' && open.has(card.order);
    if (scheduled && employeeRefs(card).includes(id) &&
        (disabled || !card.actualMinutes && card.slots.some(s=>!employeeAvailable(result,s.start.slice(0,10))))) assigned();
    for (const log of card.logs) if (employeeRefs(log).includes(id)) {
      const day=log.start.slice(0,10);
      // Inactivation is prospective. Keep historical time and payroll
      // references intact, and never strand a timer that is still running.
      if (!log.end && disabled || !employeeAvailable({...result,disabled:false},day)) assigned();
    }
  }
  return result;
}

// Persist names as snapshots for printed audit trails. Codes are the stable
// identities used by the scheduler, even if a user edits a display name.
export function assignment(v,data,{fallback,required=false,allowInactive=false,legacy}={}) {
  const roster=employees(data);
  let raw=v;
  if (fallback && !v.employeeCode && v.employeeCodes===undefined && !v.employee) raw=fallback;
  if (raw.employeeCodes!==undefined && !Array.isArray(raw.employeeCodes)) unavailable();
  if (raw.employeeCode && raw.employeeCodes && raw.employeeCodes[0]!==raw.employeeCode) unavailable();
  const ids=employeeRefs(raw);
  if (ids.length>50) unavailable();
  const refs=ids.map(id=>code(id));
  if (new Set(refs).size!==refs.length) unavailable();
  if (!refs.length) {
    const employee=txt(raw.employee,'العامل',160,!required);
    if (!employee) return {employee};
    const byName=roster.filter(r=>folded(r.name)===folded(employee));
    if (byName.length>1) unavailable();
    if (byName.length===1) refs.push(byName[0].code);
    else {
      const historical=legacy ?? fallback;
      if (roster.some(r=>!r.disabled) && (!historical || employeeRefs(historical).length ||
          folded(historical.employee || '')!==folded(employee))) unavailable();
      return {employee};
    }
  }
  const members=refs.map(id=>roster.find(r=>r.code===id));
  if (members.some(r=>!r || !allowInactive && (r.disabled || !activeAccount(data,r.username)))) unavailable();
  const names=members.map(r=>r.name);
  return {employeeCode:refs[0],employeeCodes:refs,employeeNames:names,employee:names.join('، ')};
}
