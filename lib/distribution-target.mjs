import { randomUUID } from 'node:crypto';
import { code, fail, moneyFor, quantity, txt } from './engine.mjs';
import { budgetMonths, monthAmounts } from '../public/budget-period.js';
import { compatibleDistribution, templateWeights } from '../public/monthly-distribution.js';

const kind = 'distribution-target';
const scopes = ['salesPerson', 'territory', 'salesPartner'];
const invalid = () => fail('راجع بيانات هدف المبيعات.');
const identity = name => name.normalize('NFC').toLowerCase().replace(/\s+/gu,' ').replace(/ *\/ */g,'/');

// As on sales invoices, the representative, region or partner is identified by
// its name. Each has one target per year and item group across all templates.
export function distributionTargetCommand(body, data) {
  const { values, version } = body;
  if (body.kind !== kind || !Number.isSafeInteger(version) || version < 0 ||
      !values || typeof values !== 'object' || Array.isArray(values)) invalid();
  const id = version === 0 && (body.code === '' || body.code === undefined)
    ? 'MDT-' + randomUUID() : code(body.code);
  const targets = data.professional.filter(row => row.kind === kind);
  const previous = targets.find(row => row.code === id);
  if (version !== (previous?.version ?? 0)) return null;
  if (previous?.deleted) invalid();
  const base = { kind, code:id, version:version+1 };
  if (values.action === 'delete') {
    if (!previous || Object.keys(values).length !== 1) invalid();
    return { record:{ ...previous, ...base, deleted:true } };
  }
  const keys = ['action','scope','name','fiscalYear','itemGroup','distribution','distributionVersion','quantity','amount'];
  const { scope, distribution, distributionVersion, fiscalYear, itemGroup = '' } = values;
  if (values.action !== 'save' || Object.keys(values).some(key => !keys.includes(key)) ||
      !scopes.includes(scope) || (previous && previous.scope !== scope)) invalid();
  const name = txt(values.name,'الاسم',120);
  if (/[\p{Cc}\p{Cf}]/u.test(name) || name.split('/').some(part => !part.trim())) invalid();
  if (itemGroup !== '' && !data.itemGroups?.some(group => group.code === itemGroup)) invalid();
  const template = data.professional.find(row => row.kind === 'distribution' && row.code === distribution);
  const year = data.professional.find(row => row.kind === 'fiscal-year' && row.code === fiscalYear);
  if (!template || !year || year.disabled || year.deleted ||
      !compatibleDistribution(template,year)) fail('اختر توزيعًا شهريًا نشطًا يناسب السنة المالية للهدف.');
  if (!Number.isSafeInteger(distributionVersion)) invalid();
  if (distributionVersion !== template.version) return null;
  if (!monthAmounts(budgetMonths(year.from,year.to),1,templateWeights(template)))
    fail('لا توجد نسب توزيع في أشهر الميزانية المحددة.');
  const amount = moneyFor(data)(values.amount === '' ? 0 : values.amount ?? 0);
  const qty = quantity(values.quantity === '' ? 0 : values.quantity ?? 0);
  if (!amount && !qty) fail('أدخل الكمية المستهدفة أو المبلغ المستهدف.');
  if (targets.some(row => !row.deleted && row.code !== id && row.scope === scope && identity(row.name) === identity(name) &&
      row.fiscalYear === fiscalYear && row.itemGroup === itemGroup))
    fail('يوجد هدف لهذا الاسم والسنة المالية ومجموعة الأصناف.');
  return { record:{ ...base, scope, name, fiscalYear, itemGroup, distribution, distributionVersion, amount, quantity:qty } };
}
