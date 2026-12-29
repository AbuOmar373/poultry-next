import { chart, date, fail, moneyFor, monthEnd, scale, txt } from './engine.mjs';
import { budgetMonths, budgetYear, monthAmounts } from '../public/budget-period.js';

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
  const available = new Set(data.events.filter(e => !e.voided && e.type === 'cost_center' && !e.isGroup && e.date <= from)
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

// Called only for a new posting, under the same transaction as saveEvent.
// Replay, retries and reversals never look up today's distribution rules.
export function snapshotAllocation(event, data) {
  const charges = taxTemplates(event)?.flatMap(t => t.rows.filter(row => row.center)) ?? [];
  if (!event.center && !event.lines?.some(line => line.center) && !charges.length) return;
  const rules = active(data, 'allocation').filter(r => r.from <= event.date)
    .sort((a, b) => b.from.localeCompare(a.from));
  const snapshot = row => {
    const rule = rules.find(r => r.source === row.center);
    if (rule) row.centerAllocation = rule.targets.map(({ center, bps }) => ({ center, bps }));
  };
  if (event.center) snapshot(event);
  if (['sale','purchase','journal'].includes(event.type))
    for (const line of event.lines ?? []) if (line.center && line.center !== event.center) snapshot(line);
  // Each charge can override an invoice line with a different center, even
  // if the charge itself uses the header's center.
  for (const row of charges) snapshot(row);
}

export function assertCenterUnused(data, ref) {
  if (active(data, 'allocation').some(r => r.source === ref || r.targets.some(t => t.center === ref)) ||
      data.events.some(e => !e.voided && (e.centerAllocation?.some(t => t.center === ref) ||
        e.lines?.some(line => line.centerAllocation?.some(t => t.center === ref)) ||
        taxTemplates(e)?.some(template => template.rows.some(row =>
          row.center === ref || row.centerAllocation?.some(target => target.center === ref))))))
    fail('مركز التكلفة مرتبط بتوزيع أو بقيود موزعة.');
}

function annualBudget(code, values, data) {
  const { from, to, account, versions, distribution = '', distributionVersion = 0 } = values;
  const first = monthEnd(from);
  monthEnd(to);
  if (from > to || first < data.start || first <= data.closedThrough) fail('اختر شهرًا مفتوحًا للموازنة.');
  const year = budgetYear(data, from);
  const months = budgetMonths(from, to);
  if (year.disabled || year.to !== to || months.at(-1) !== to ||
      months.some(month => budgetYear(data, month).code !== year.code)) invalid();
  if (!chart(data.customAccounts).some(a => a.code === account && !a.isGroup && ['income','expense'].includes(a.group))) invalid();
  const existing = definitions(data, 'annual-budget');
  const previous = existing.find(row => row.code === code);
  if (previous && (previous.from !== from || previous.to !== to || previous.account !== account)) invalid();
  if (existing.some(r => r.code !== code && r.account === account && from <= r.to && to >= r.from))
    fail('توجد ميزانية لهذا الحساب في الفترة المحددة. عدّل الميزانية المسجلة.');
  const template = active(data, 'distribution').find(row => row.code === distribution);
  if (typeof distribution !== 'string' || (distribution && !template) ||
      (template?.version ?? 0) !== distributionVersion) stale();
  if (!Array.isArray(versions) || versions.length !== months.length) stale();
  const amount = moneyFor(data)(values.amount);
  const amounts = monthAmounts(months, amount, template?.percentages);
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
  return { fields: { account, from, to, amount, distribution, distributionVersion, amounts }, plans };
}

export function normalizeBudget({ kind, code, values }, data) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) invalid();
  if (kind === 'annual-budget') return annualBudget(code, values, data);
  if (values.disabled !== undefined && typeof values.disabled !== 'boolean') invalid();
  const fields = { name: txt(values.name, 'الاسم'), disabled: values.disabled ?? false };
  if (kind === 'allocation') Object.assign(fields, allocation(code, values, data));
  else if (kind === 'distribution') fields.percentages = rates(values.percentages, 12, true);
  else invalid();
  return { fields };
}
