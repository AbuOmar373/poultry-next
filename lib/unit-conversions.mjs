import { conversionValue, requiresFormula } from '../public/conversion-factors.js';
import { decimalRatio } from '../public/conversion-ratios.js';
import { standardRatio } from './uom-standards/index.mjs';
import { fail, txt } from './engine.mjs';
import { defaultUnitCode } from './units.mjs';
import erp from './erp-uom.json' with { type: 'json' };

const prefix = 'MAT-UOM-CNV-';
// The first local ID has always meant kg → g. Other MAT IDs may already
// belong to farm edits, so give the imported series its own namespace.
const legacyCode = prefix + '00001';
const reverse = new Set(['ellsUk', 'minute', 'hour', 'day', 'week']);
const defaults = erp.conversions.map(({ id, ...entry }) => {
  const { fromCode, toCode } = entry;
  const code = fromCode === 'kg' && toCode === 'gram' ? legacyCode : id.replace(/^MAT-/, 'ERP-');
  const row = { code, erpId: id, ...entry, modified: '', created: '' };
  if (requiresFormula(fromCode, toCode)) return { ...row, formula: fromCode + ':' + toCode };
  if (fromCode === toCode) row.referenceOnly = 'identity';
  // Preserve existing document directions and farm overrides. The editor
  // shows a decimal, while calculations use the unrounded definition.
  if (reverse.has(toCode)) [row.fromCode, row.toCode] = [toCode, fromCode];
  row.ratio = standardRatio(row.categoryCode, row.fromCode, row.toCode);
  row.value = decimalRatio(row.ratio);
  return row;
}).sort((a, b) => Number(b.code === legacyCode) - Number(a.code === legacyCode));
const pairKey = (from, to) => from < to ? from + '/' + to : to + '/' + from;
const pair = (entry, from, to) =>
  (entry.fromCode === from && entry.toCode === to) || (entry.fromCode === to && entry.toCode === from);

// Defaults remain virtual until edited. A farm may already have saved the
// reverse pair, customized a category or used its own ID for the same unit.
export function unitConversions(records, units) {
  const index = new Map();
  for (const unit of units) {
    const code = defaultUnitCode(unit);
    if (code) index.set(code, index.has(code) ? null : unit);
  }
  const codes = new Set(records.map((row) => row.code));
  const pairs = new Set(records.map((row) => pairKey(row.fromCode, row.toCode)));
  const result = [];
  for (const row of defaults) {
    const from = index.get(row.fromCode), to = index.get(row.toCode);
    if (from?.categoryCode !== row.categoryCode || to?.categoryCode !== row.categoryCode ||
        codes.has(row.code) || pairs.has(pairKey(from.code, to.code))) continue;
    result.push({ ...row, fromCode: from.code, toCode: to.code });
  }
  return result.concat(records);
}

export function checkConversionLinks(unit, previous, conversions) {
  if (previous && unit.categoryCode !== previous.categoryCode &&
      conversions.some((row) => !row.referenceOnly && (row.fromCode === unit.code || row.toCode === unit.code)))
    fail('عدّل معاملات التحويل المرتبطة بهذه الوحدة قبل تغيير فئتها.');
}

export function normalizeUnitConversion(raw, originalCode, { units, unitConversions }) {
  const current = unitConversions.find((row) => row.code === originalCode);
  if (originalCode !== undefined && !current) fail('معامل تحويل غير صالح.');
  if (current?.referenceOnly) fail('معامل التحويل المرجعي للقراءة فقط.');
  if (current?.formula) fail('يتطلب هذا التحويل معادلة خاصة ولا يقبل معاملًا ثابتًا.');
  if (raw.code && raw.code !== originalCode) fail('لا يمكن تغيير رمز معامل التحويل.');
  if (current && (raw.modified ?? '') !== current.modified) return false;
  const categoryCode = txt(raw.categoryCode, 'فئة وحدة القياس', 50);
  const fromCode = txt(raw.fromCode, 'وحدة القياس', 50);
  const toCode = txt(raw.toCode, 'وحدة القياس', 50);
  if (fromCode === toCode) fail('اختر وحدتي قياس مختلفتين للتحويل.');
  const [from, to] = [fromCode, toCode].map((code) => {
    const unit = units.find((row) => row.code === code);
    if (!unit || unit.categoryCode !== categoryCode) fail('اختر وحدتي قياس من الفئة المحددة.');
    if (!unit.enabled) fail('وحدة القياس {unit} معطّلة.', { unit: unit.name, builtInUnit: unit.builtIn });
    return defaultUnitCode(unit);
  });
  if (requiresFormula(from, to)) fail('يتطلب هذا التحويل معادلة خاصة ولا يقبل معاملًا ثابتًا.');
  if (unitConversions.some((row) => row !== current && pair(row, fromCode, toCode)))
    fail('يوجد معامل تحويل بين هاتين الوحدتين.');
  const value = conversionValue(raw.value);
  if (!value) fail('أدخل معاملًا أكبر من صفر وحتى مليار، بتسع منازل عشرية كحد أقصى.');
  const last = unitConversions.reduce((n, row) =>
    row.code.startsWith(prefix) ? Math.max(n, Number(row.code.slice(prefix.length))) : n, 1);
  const code = current?.code ?? prefix + String(last + 1).padStart(5, '0');
  let modified = new Date().toISOString();
  if (current && modified <= current.modified) modified = new Date(Date.parse(current.modified) + 1).toISOString();
  const saved = { code, categoryCode, fromCode, toCode, value, modified, created: current?.created || modified };
  if (current?.ratio && current.fromCode === fromCode && current.toCode === toCode && current.value === value)
    saved.ratio = current.ratio;
  return saved;
}
