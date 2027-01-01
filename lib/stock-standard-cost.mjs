import { chart,code,date,fail,moneyFor,today,txt } from './engine.mjs';
import { isStockItem } from './items.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { valuationMethod } from './stock-valuation.mjs';
import { stockReport } from '../public/stock-reports.js';
import { baseCurrency } from '../public/base-currency.js';
import { compareStandardCost,standardCostsAt } from '../public/stock-standard-cost.js';
import { companyAccountAllowed } from '../public/company-accounts.js';
import { restrictedAccounts } from '../public/account-types.js';

const invalid=()=>fail('تعريف غير صالح');

// Freeze company accounts on approval. Replaying an old rate after a change
// to the company defaults must not redirect a posted revaluation or variance.
function snapshotAccounts(company,data,posting) {
  const accounts=chart(data.customAccounts);
  const blocked=restrictedAccounts(accounts);
  const choose=(key,fallback)=>{
    const selected=company?.[key] || fallback;
    if (!blocked.has(selected) && companyAccountAllowed(key,accounts.find(a=>a.code===selected))) return selected;
    if (posting) fail('راجع خصائص الحساب ونوعه.');
    return fallback;
  };
  return {varianceAccount:choose('defaultPurchasePriceVarianceAccount','5200'),
    stockAdjustmentAccount:choose('stockAdjustmentAccount','515')};
}

export function standardCostRecord({code:id,values},data,previous,ledger,context) {
  if (!['owner','accountant'].includes(context.role)) fail('ليست لديك صلاحية لهذه العملية');
  const day=previous?.date ?? date(values.date ?? today());
  validateInvoiceDate(data,day);
  const company=data.professional.find(r=>r.kind==='company');
  const method=valuationMethod(data),posting=method==='Standard Cost';
  if (posting && day<=company?.frozenThrough && context.role!==company.frozenRole)
    fail('التاريخ ضمن فترة تجميد الحسابات. راجع تاريخ الحركة أو صلاحية الاستثناء.');
  if (values.valuationMethod!==undefined && values.valuationMethod!==method)
    fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
  if (data.professional.some(r=>r.kind==='stock-closing' && !r.cancelled && day<=r.date))
    fail('اختر فترة مخزون مفتوحة بعد آخر إقفال.');
  const item=previous?.item ?? code(values.item,'الصنف');
  const current=standardCostsAt(data.professional,today()).get(item);
  const result=ledger();
  const last=result.materialMoves.reduce((max,m)=>m.item===item && !m.revaluation && m.date>max?m.date:max,'');
  if (previous) {
    if (previous.cancelled || values.action!=='cancel') invalid();
    if (current?.code!==previous.code || last>=day)
      fail('لا يمكن إلغاء التكلفة المعيارية عند وجود تكلفة لاحقة أو حركة منذ تاريخ السريان.');
    return {...previous,cancelled:true,reason:txt(values.reason,'سبب الإلغاء',500),
      cancelledBy:context.actor,cancelledOn:today()};
  }
  if (values.action!=='submit') invalid();
  const master=data.items.find(i=>i.code===item && !i.disabled && isStockItem(i));
  if (!master) invalid();
  const currency=baseCurrency(data);
  if ((values.currency!==undefined && values.currency!==currency) ||
      (values.previous!==undefined && values.previous!==(current?.code ?? '')))
    fail('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.');
  if (!current && last) fail('سجّل أول تكلفة معيارية للصنف قبل أول حركة مخزون له.');
  if (posting && day<=last)
    fail('عند التقييم بالتكلفة المعيارية اختر تاريخ سريان بعد آخر حركة للصنف.');
  if (current && day<=current.date || day<last)
    fail('يجب أن يلي تاريخ السريان آخر تكلفة معيارية وألا يسبق آخر حركة للصنف.');
  const rate=moneyFor(data)(values.rate,'سعر الوحدة',false);
  const {bins}=stockReport({...result,start:data.start,stockRecords:data.professional,valuationMethod:method,locations:data.locations},
    {from:data.start,to:day,item});
  if (bins.some(b=>b.qty<0)) fail('سوِّ الأرصدة السالبة للصنف قبل تحديد التكلفة المعيارية.');
  const lines=compareStandardCost(bins,rate);
  const totals={qty:0,value:0,expected:0,difference:0};
  for (const line of lines) for (const key of Object.keys(totals)) {
    totals[key]+=line[key];
    if (!Number.isSafeInteger(totals[key])) fail('تجاوز حد الدقة الحسابية');
  }
  return {date:day,item,unit:master.unit,rate,currency,valuationMethod:method,lines,...totals,
    revaluationRef:'ISC-'+id,...snapshotAccounts(company,data,posting),
    ...(current && {previous:current.code,previousRate:current.rate}),
    note:txt(values.note,'الملاحظة',500,true),submittedBy:context.actor,submittedOn:today()};
}
