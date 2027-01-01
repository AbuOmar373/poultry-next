import { chart, date, fail, moneyFor, monthEnd, scale, txt } from './engine.mjs';
import { allocationAt, allocationStatus } from '../public/allocation-rules.js';
import { distributionFields } from './monthly-distribution.mjs';
import { compatibleDistribution, templateWeights } from '../public/monthly-distribution.js';
import { budgetMonths, fiscalPeriodAt, monthAmounts } from '../public/budget-period.js';
import { fiscalEnd } from '../public/fiscal-year.js';
import { postingCenter } from '../public/center-options.js';

const invalid = () => fail('راجع بنود الموازنة.');
const stale = () => fail('تغيّرت الموازنة. حدّث الصفحة وراجع القيم قبل الحفظ.');
const definitions = (data, kind) => (data.professional ?? []).filter(row => row.kind === kind);
const active = (data, kind) => definitions(data, kind).filter(row => !row.disabled);

function rates(values, count, allowZero) {
  if (!Array.isArray(values) || !count || values.length !== count) invalid();
  const result = values.map(n => scale(n, 2, 'نسبة التوزيع', allowZero, 10000));
  if (result.reduce((a, b) => a + b, 0) !== 10000) fail('يجب أن يكون مجموع نسب التوزيع 100٪.');
  return result;
}

const taxTemplates = event => event.postedPurchaseTax ?? event.postedSalesTax;
const usesCenter = (event, center, from) => !event.voided && event.date >= from &&
  (event.center === center || event.lines?.some(line => line.center === center) ||
    taxTemplates(event)?.some(template => template.rows.some(row => row.center === center)));

function allocation(code, values, data) {
  const from = date(values.from);
  const source = txt(values.source, 'مركز تكلفة', 80);
  const available = new Set(data.events.filter(e => postingCenter(e) && e.date <= from)
    .map(e => e.ref));
  const rows = values.targets;
  if (!available.delete(source) || !Array.isArray(rows) || !rows.length || rows.length > available.size)
    fail('راجع مراكز التكلفة وتاريخ بدء التوزيع.');
  const weights = rates(rows.map(row => row?.percent), rows.length, false);
  const targets = rows.map((row, i) => {
    const center = txt(row.center, 'مركز تكلفة', 80);
    if (!available.delete(center)) fail('راجع مراكز التكلفة وتاريخ بدء التوزيع.');
    return { center, bps: weights[i] };
  });
  const previous = definitions(data, 'allocation').find(row => row.code === code);
  // The old settings endpoint cannot overwrite a submittable document.
  if (previous?.status || previous?.deleted) invalid();
  const unchanged = previous?.from === from && previous.source === source &&
    JSON.stringify(previous.targets) === JSON.stringify(targets);
  if (!unchanged) {
    if (from < data.start || from <= data.closedThrough ||
        data.events.some(e => usesCenter(e, source, from)) ||
        (previous && data.events.some(e => usesCenter(e, previous.source, previous.from))))
      fail('ابدأ توزيعًا جديدًا بعد آخر قيد للمركز والفترة المقفلة.');
  }
  if (!values.disabled && active(data, 'allocation').some(rule => rule.code !== code && (
    (rule.source === source && rule.from === from) ||
    targets.some(t => t.center === rule.source) || rule.targets.some(t => t.center === source)
  ))) fail('يتعارض هذا التوزيع مع توزيع نشط لمركز تكلفة.');
  return { source, from, targets };
}

// Capture once on posting or an explicit date change. Replay, retries,
// amount-only corrections and reversals keep the original distribution.
export function snapshotAllocation(event, data) {
  const charges = taxTemplates(event)?.flatMap(t => t.rows.filter(row => row.center)) ?? [];
  if (!event.center && !event.lines?.some(line => line.center) && !charges.length) return;
  const rules = new Map();
  const snapshot = row => {
    delete row.centerAllocation;
    if (!rules.has(row.center)) {
      const rule=allocationAt(data.professional,row.center,event.date);
      const targets=rule?.targets.map(target=>({...target}));
      if (targets?.[0]?.ppm!==undefined) {
        const roundOff=(data.customAccounts ?? []).filter(a=>a.accountType==='Round Off').map(a=>a.code);
        if (roundOff.length) targets[0].roundOffAccounts=roundOff;
      }
      rules.set(row.center,targets);
    }
    const targets=rules.get(row.center);
    if (targets) row.centerAllocation=targets;
  };
  if (event.center) snapshot(event);
  if (['sale','purchase','journal'].includes(event.type))
    for (const line of event.lines ?? []) if (line.center && line.center !== event.center) snapshot(line);
  // Each charge can override an invoice line with a different center, even
  // if the charge itself uses the header's center.
  for (const row of charges) snapshot(row);
}

export function assertCenterUnused(data, ref) {
  if (definitions(data, 'allocation').some(r => !r.deleted && allocationStatus(r)!=='cancelled' &&
        (r.source===ref || r.targets.some(t=>t.center===ref))) ||
      data.events.some(e => !e.voided && (e.centerAllocation?.some(t => t.center === ref) ||
        e.lines?.some(line => line.centerAllocation?.some(t => t.center === ref)) ||
        taxTemplates(e)?.some(template => template.rows.some(row =>
          row.center === ref || row.centerAllocation?.some(target => target.center === ref))))))
    fail('مركز التكلفة مرتبط بتوزيع أو بقيود موزعة.');
}

function annualBudget(code, values, data) {
  const { from, to, account, versions, distribution = '', distributionVersion = 0 } = values;
  const first = monthEnd(from);
  const end = monthEnd(to);
  if (from > to || first < data.start || first <= data.closedThrough) fail('اختر شهرًا مفتوحًا للموازنة.');
  const year = fiscalPeriodAt(data, from+'-01');
  const months = budgetMonths(from, to);
  if (year.disabled || fiscalEnd(year)!==end || months.at(-1)!==to) invalid();
  if (!chart(data.customAccounts).some(a => a.code === account && !a.isGroup && ['income','expense'].includes(a.group))) invalid();
  const existing = definitions(data, 'annual-budget');
  const previous = existing.find(row => row.code === code);
  if (previous && (previous.from !== from || previous.to !== to || previous.account !== account)) invalid();
  if (existing.some(r => r.code !== code && r.account === account && from <= r.to && to >= r.from))
    fail('توجد ميزانية لهذا الحساب في الفترة المحددة. عدّل الميزانية المسجلة.');
  const saved = previous?.distributionWeights && previous.distribution===distribution &&
    previous.distributionVersion===distributionVersion;
  const template = saved ? {weights:previous.distributionWeights,version:previous.distributionVersion} :
    definitions(data,'distribution').find(row=>row.code===distribution && compatibleDistribution(row,year));
  if (typeof distribution !== 'string' || (distribution && !template) ||
      (template?.version ?? 0) !== distributionVersion) stale();
  if (!Array.isArray(versions) || versions.length !== months.length) stale();
  const amount = moneyFor(data)(values.amount);
  const distributionWeights=template && templateWeights(template);
  const amounts = monthAmounts(months, amount, distributionWeights);
  if (!amounts) fail('لا توجد نسب توزيع في أشهر الميزانية المحددة.');
  const plans = months.map((month, i) => {
    const old = data.budgets.find(b => b.code === month);
    const version = old?.version ?? 0;
    if (versions[i] !== version) stale();
    const lines = old?.lines ?? [];
    const target = lines.find(line => line.account === account);
    // A deliberately cleared monthly target is also a manual override.
    if (target?.amount !== previous?.amounts[i] && values.replace !== true)
      fail('أكّد استبدال أهداف الحساب الشهرية المسجلة.');
    return { code: month, version: version + 1,
      lines: [...lines.filter(line => line.account !== account), { account, amount: amounts[i] }] };
  });
  return { fields: { account, from, to, amount, distribution, distributionVersion, ...(distributionWeights && {distributionWeights:[...distributionWeights]}), amounts }, plans };
}

export function normalizeBudget({ kind, code, values }, data) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) invalid();
  if (kind === 'annual-budget') return annualBudget(code, values, data);
  if (kind === 'distribution') return {fields:distributionFields(code,values,data)};
  if (values.disabled !== undefined && typeof values.disabled !== 'boolean') invalid();
  const fields = { name: txt(values.name, 'الاسم'), disabled: values.disabled ?? false };
  if (kind === 'allocation') Object.assign(fields, allocation(code, values, data));
  else invalid();
  return { fields };
}
