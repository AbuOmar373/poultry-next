import { conversionValue } from '../public/conversion-factors.js';
import { fail, txt } from './engine.mjs';

const prefix = 'MAT-UOM-CNV-';
const initial = {
  code: prefix + '00001', categoryCode: 'mass', fromCode: 'kg', toCode: 'gram',
  value: '1000', modified: '', created: '',
};
const pair = (entry, from, to) =>
  (entry.fromCode === from && entry.toCode === to) || (entry.fromCode === to && entry.toCode === from);

// The standard kg/g pair is virtual until a farm edits it. Older installations
// can already have either unit assigned to another category.
export function unitConversions(records, units) {
  if (records.some((row) => row.code === initial.code || pair(row, 'kg', 'gram'))) return records;
  const compatible = ['kg', 'gram'].every((code) =>
    units.some((unit) => unit.code === code && unit.categoryCode === 'mass'));
  return compatible ? [{ ...initial }, ...records] : records;
}

export function checkConversionLinks(unit, previous, conversions) {
  if (previous && unit.categoryCode !== previous.categoryCode &&
      conversions.some((row) => row.fromCode === unit.code || row.toCode === unit.code))
    fail('عدّل معاملات التحويل المرتبطة بهذه الوحدة قبل تغيير فئتها.');
}

export function normalizeUnitConversion(raw, originalCode, { units, unitConversions }) {
  const current = unitConversions.find((row) => row.code === originalCode);
  if (originalCode !== undefined && !current) fail('معامل تحويل غير صالح.');
  if (raw.code && raw.code !== originalCode) fail('لا يمكن تغيير رمز معامل التحويل.');
  if (current && (raw.modified ?? '') !== current.modified) return false;
  const categoryCode = txt(raw.categoryCode, 'فئة وحدة القياس', 50);
  const fromCode = txt(raw.fromCode, 'وحدة القياس', 50);
  const toCode = txt(raw.toCode, 'وحدة القياس', 50);
  if (fromCode === toCode) fail('اختر وحدتي قياس مختلفتين للتحويل.');
  for (const code of [fromCode, toCode]) {
    const unit = units.find((row) => row.code === code);
    if (!unit || unit.categoryCode !== categoryCode) fail('اختر وحدتي قياس من الفئة المحددة.');
    if (!unit.enabled) fail('وحدة القياس {unit} معطّلة.', { unit: unit.name, builtInUnit: unit.builtIn });
  }
  if (unitConversions.some((row) => row !== current && pair(row, fromCode, toCode)))
    fail('يوجد معامل تحويل بين هاتين الوحدتين.');
  const value = conversionValue(raw.value);
  if (!value) fail('أدخل معاملًا أكبر من صفر وحتى مليون، بتسع منازل عشرية كحد أقصى.');
  const last = unitConversions.reduce((n, row) => Math.max(n, Number(row.code.slice(prefix.length))), 0);
  const code = current?.code ?? prefix + String(last + 1).padStart(5, '0');
  let modified = new Date().toISOString();
  if (current && modified <= current.modified) modified = new Date(Date.parse(current.modified) + 1).toISOString();
  return { code, categoryCode, fromCode, toCode, value, modified, created: current?.created || modified };
}
