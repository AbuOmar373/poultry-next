import { chart, fail, moneyFor, monthEnd, scale, txt } from './engine.mjs';
import { fiscalPeriodAt } from '../public/budget-period.js';
import { fiscalEnd, fiscalStart } from '../public/fiscal-year.js';
import { budgetAccounts, budgetPeriods, budgetTemplates, budgetPeriodWeights } from '../public/budget-document.js';
import { templateWeights } from '../public/monthly-distribution.js';
import { dimensionDefinitions } from '../public/accounting-dimensions.js';
import { enabledCenter } from '../public/center-options.js';

const invalid = () => fail('راجع بنود الموازنة.');
const actions = ['stop','warn','ignore'];
const scope = ['against','target','dimension','account','from','to','frequency'];
function check(value,keys) {
  if (!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!keys.includes(k))) invalid();
}

function controls(input={}) {
  check(input,['actual','order','request','cumulative']);
  function pair(value) {
    if (value==null) return null;
    check(value,['annual','period']);
    if (!actions.includes(value.annual) || !actions.includes(value.period)) invalid();
    return {annual:value.annual,period:value.period};
  }
  const actual = pair(input.actual), order = pair(input.order), request = pair(input.request);
  if ((request && !order) || (order && !actual))
    fail('تتطلب رقابة طلب المواد تفعيل أوامر الشراء، وتتطلب أوامر الشراء تفعيل المصروفات الفعلية.');
  return {actual:actual ?? {annual:'stop',period:'warn'},order,request,cumulative:pair(input.cumulative)};
}

function targetScope(values,data,end) {
  const {against}=values;
  if (!['center','dimension','project'].includes(against)) invalid();
  const target=txt(values.target,'المرجع',against==='center'?80:160);
  if (/[\u0000-\u001f]/u.test(target)) invalid();
  if (against==='dimension') {
    const dimension=txt(values.dimension,'المرجع',50);
    const entry=dimensionDefinitions(data).find(r=>r.code===dimension && !r.disabled);
    if (!entry) fail('البعد المحاسبي غير موجود أو معطّل.');
    if (!entry.options.some(option=>option.code===target && !option.disabled))
      fail('اختر قيمة نشطة للبعد المحاسبي {name}.',{name:entry.name});
    return {against,target,dimension};
  }
  if (values.dimension) invalid();
  if (against==='center' && !data.events.some(e=>enabledCenter(e) &&
      e.ref===target && e.date<=end)) fail('اختر مركز تكلفة متاحًا خلال فترة الميزانية.');
  return {against,target};
}

function distribution({from,to,frequency,amount,equal},rows,previous,money) {
  const periods=budgetPeriods(from,to,frequency,amount);
  if (!periods.length) invalid();
  if (equal) return periods;
  if (rows===undefined && previous && !previous.equal && previous.from===from && previous.to===to &&
      previous.frequency===frequency) {
    if (amount===previous.amount) return previous.periods;
    return budgetPeriods(from,to,frequency,amount,previous.periods.map(row=>scale(row.percent,3,'نسبة التوزيع')));
  }
  if (!Array.isArray(rows) || rows.length!==periods.length) invalid();
  rows.forEach((row,i)=>{
    check(row,['from','to','amount','percent']);
    if (row.from!==periods[i].from || row.to!==periods[i].to) invalid();
  });
  const amounts=rows.some(row=>row.amount!==undefined) ? rows.map(row=>money(row.amount,'المبلغ')) : null;
  const weights=rows.some(row=>row.percent!==undefined) ?
    rows.map(row=>scale(row.percent,3,'نسبة التوزيع',true,100000)) : null;
  if (!weights && !amounts) invalid();
  if (amounts && amounts.reduce((sum,n)=>sum+n,0)!==amount)
    fail('يجب أن يساوي مجموع مبالغ الفترات مبلغ الميزانية.');
  if (weights && weights.reduce((sum,n)=>sum+n,0)!==100000) fail('يجب أن يكون مجموع نسب التوزيع 100٪.');
  const result=budgetPeriods(from,to,frequency,amount,amounts || weights);
  if (amounts && weights) {
    // Accept either an amount edit or a percentage edit that legitimately
    // loses precision in the other column, never unrelated allocations.
    const fromWeights=budgetPeriods(from,to,frequency,amount,weights);
    if (fromWeights.every((row,i)=>row.amount===amounts[i])) return fromWeights;
    // A user can switch from equal to manual without changing any rows.
    // Both columns then come from equal weights before either was rounded.
    const matches=(row,i)=>Math.round(Number(row.percent)*1000)===weights[i];
    if (periods.every((row,i)=>row.amount===amounts[i] && matches(row,i))) return periods;
    if (!result.every(matches)) invalid();
  }
  return result;
}

function applyTemplate(doc,values,previous,data) {
  const {distribution,distributionVersion}=values;
  if (doc.equal || values.periods!==undefined || typeof distribution!=='string' || !distribution ||
      !Number.isSafeInteger(distributionVersion) || distributionVersion<1) invalid();
  let weights;
  if (previous?.distribution===distribution && previous.distributionVersion===distributionVersion &&
      previous.from===doc.from && previous.to===doc.to) {
    weights=previous.distributionWeights;
  } else {
    const template=budgetTemplates(data,doc.from,doc.to).find(row=>row.code===distribution);
    if (template?.version!==distributionVersion) fail('تغيّر قالب التوزيع أو لم يعد متاحًا لفترة الميزانية. حدّث الصفحة وراجع التوزيع.');
    weights=templateWeights(template);
  }
  const periods=budgetPeriods(doc.from,doc.to,doc.frequency,doc.amount,
    budgetPeriodWeights(doc.from,doc.to,doc.frequency,weights));
  if (!periods.length) fail('لا توجد نسب توزيع في أشهر الميزانية المحددة.');
  return {...doc,distribution,distributionVersion,distributionWeights:[...weights],periods};
}

export function normalizeBudgetDocument({code,values},data,revisionSource) {
  check(values,[...scope,'action','amount','equal','periods','controls','distribution','distributionVersion']);
  const {action,from,to,frequency='monthly',equal=values.distribution===undefined,account}=values;
  const records=data.professional.filter(r=>r.kind==='budget-document');
  const previous=records.find(r=>r.code===code);
  if (action==='controls') {
    check(values,['action','controls']);
    if (previous?.status!=='submitted' || previous.deleted || !values.controls?.actual) invalid();
    if (monthEnd(previous.to)<=data.closedThrough) fail('اختر شهرًا مفتوحًا للموازنة.');
    const next=controls(values.controls);
    const old=previous.controls;
    // Submitted budgets keep their original switches, cumulative rules and
    // schedule. Only the actions on already enabled checks may be changed.
    if (!!next.request!==!!old.request || !!next.order!==!!old.order ||
        next.cumulative?.annual!==old.cumulative?.annual || next.cumulative?.period!==old.cumulative?.period) invalid();
    const {kind,code:originalCode,version,...fields}=previous;
    return {...fields,controls:next};
  }
  if (!['save','submit'].includes(action) || typeof equal!=='boolean') invalid();
  if (previous && (previous.status!=='draft' || previous.deleted)) invalid();
  const end=monthEnd(to);
  monthEnd(from);
  // The budget is persisted by whole month. A split month may be inside a
  // multi-year budget, but neither boundary can silently include extra days.
  const start=from+'-01';
  if (from>to || fiscalStart(fiscalPeriodAt(data,start))!==start || fiscalEnd(fiscalPeriodAt(data,end))!==end ||
      data.professional.some(r=>r.kind==='fiscal-year' && !r.deleted && r.disabled && r.from<=to && r.to>=from))
    fail('اختر سنوات مالية نشطة ومرتّبة من بداية السنة الأولى حتى نهاية الأخيرة.');
  if (end<data.start || end<=data.closedThrough) fail('اختر شهرًا مفتوحًا للموازنة.');
  if (!budgetAccounts(chart(data.customAccounts)).some(row=>row.code===account))
    fail('اختر حساب إيرادات أو مصروفات فرعيًا ونشطًا للميزانية.');
  const money=moneyFor(data);
  const doc={...targetScope(values,data,end),from,to,frequency,equal,account,amount:money(values.amount,'المبلغ',false),
    status:action==='save'?'draft':'submitted',controls:controls(values.controls)};
  if (records.some(r=>r.code!==code && !r.deleted && r.status!=='cancelled' && r.account===account &&
      r.against===doc.against && r.target===doc.target && r.dimension===doc.dimension && from<=r.to && to>=r.from))
    fail('تتداخل الميزانية مع ميزانية أخرى للحساب والنطاق نفسيهما.');
  if (previous?.revisionOf) {
    if (scope.some(key=>previous[key]!==doc[key])) fail('لا يمكن تغيير نطاق الميزانية أو دورية التوزيع عند المراجعة.');
    doc.revisionOf=previous.revisionOf;
  }
  if (previous?.amendedFrom) doc.amendedFrom=previous.amendedFrom;
  if (values.distribution!==undefined || values.distributionVersion!==undefined)
    return applyTemplate(doc,values,previous ?? revisionSource,data);
  doc.periods=distribution(doc,values.periods,previous,money);
  return doc;
}
