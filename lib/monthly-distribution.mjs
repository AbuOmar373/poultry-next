import {budgetMonths,monthAmounts} from '../public/budget-period.js';
import {code,fail,scale,txt} from './engine.mjs';
import {distributionLinks,periodWeights,validTotal} from '../public/monthly-distribution.js';

const invalid=()=>fail('راجع بيانات التوزيع الشهري.');
const byName=name=>name.normalize('NFC').replace(/\s+/gu,' ').toLowerCase();
const calendar=['January','February','March','April','May','June','July','August','September','October','November','December'];

export function distributionCode(body,data) {
  if (body.version || (body.code!=='' && body.code!==undefined)) return code(body.code);
  // The name identifies the template in the editor. Links use a stable,
  // farm-local key even for names with spaces or punctuation.
  const used=new Set(data.professional.filter(r=>r.kind==='distribution').map(r=>r.code));
  let n=1;
  while (used.has('MD-'+String(n).padStart(5,'0'))) n++;
  return 'MD-'+String(n).padStart(5,'0');
}

function weightsFor(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length>12) invalid();
  const weights=Array(12).fill(0),seen=new Set();
  const named=typeof rows[0]==='object';
  if (!named && rows.length!==12) invalid();
  for (const [i,row] of rows.entries()) {
    let index=i,value=row;
    if (named) {
      if (!row || typeof row!=='object' || Array.isArray(row) ||
        Object.keys(row).some(k=>!['month','percentage_allocation'].includes(k))) invalid();
      index=calendar.indexOf(row.month);
      if (index<0 || seen.has(index)) invalid();
      seen.add(index);
      value=row.percentage_allocation;
    }
    weights[index]=value===''?0:scale(value,6,'نسبة التوزيع',true,100000000);
  }
  const sum=weights.reduce((s,n)=>s+n,0);
  if (!validTotal(sum)) fail('يجب أن يكون مجموع نسب التوزيع 100٪. المجموع الحالي {total}٪.',{total:Math.round(sum/10000)/100});
  return weights;
}

export function distributionFields(id,values,data) {
  const rows=data.professional.filter(row=>row.kind==='distribution');
  const old=rows.find(row=>row.code===id);
  if (old?.deleted) invalid();
  const stamp=new Date().toISOString();
  const links=distributionLinks(data,id);
  if (values.action==='delete') {
    if (!old || Object.keys(values).length!==1) invalid();
    if (links.length) fail('القالب مرتبط بميزانية أو هدف. عطّل القالب بدل حذفه.');
    return {...old,disabled:true,deleted:true,updatedAt:stamp};
  }
  if ((values.action!==undefined && values.action!=='save') ||
    Object.keys(values).some(k=>!['action','name','fiscalYear','percentages','disabled'].includes(k))) invalid();
  const name=txt(values.name,'الاسم');
  if (/[\p{Cc}\p{Cf}]/u.test(name) || (old && old.name!==name)) invalid();
  if (rows.some(row=>!row.deleted && row.code!==id && byName(name)===byName(row.name)))
    fail('اسم التوزيع الشهري مستخدم من قبل.');
  const fiscalYear=values.fiscalYear===undefined ? old?.fiscalYear || '' : txt(values.fiscalYear,'السنة المالية',50,true);
  if (fiscalYear && fiscalYear!==old?.fiscalYear && !data.professional.some(row=>row.kind==='fiscal-year' && row.code===fiscalYear && !row.disabled && !row.deleted))
    fail('اختر سنة مالية نشطة للتوزيع الشهري.');
  if (links.length && fiscalYear!==(old?.fiscalYear || ''))
    fail('لا يمكن تغيير السنة المالية لقالب مرتبط بميزانية أو هدف.');
  if (values.disabled!==undefined && typeof values.disabled!=='boolean') invalid();
  const weights=weightsFor(values.percentages);
  const targetYears=new Set(links.filter(row=>row.kind==='distribution-target').map(row=>row.fiscalYear));
  for (const year of data.professional) {
    if (year.kind==='fiscal-year' && targetYears.has(year.code) &&
        !periodWeights({weights},year.from,year.to,'yearly')[0]?.weight)
      fail('لا توجد نسب توزيع في أشهر الميزانية المحددة.');
  }
  // Keep the previous basis-point representation readable by older clients.
  const percentages=monthAmounts(budgetMonths('2000-01','2000-12'),10000,weights);
  return {name,fiscalYear,weights,percentages,disabled:values.disabled ?? old?.disabled ?? false,
    createdAt:old?.createdAt || stamp,updatedAt:stamp};
}
