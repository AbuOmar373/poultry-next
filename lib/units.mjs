import { createHash, randomBytes } from 'node:crypto';
import { fail, quantity, txt, wholeStock } from './engine.mjs';
import { messages } from './server-messages.mjs';
import erp from './erp-uom.json' with { type: 'json' };
import translations from './erp-unit-labels.json' with { type: 'json' };
import { conversionRule, formulaFor, requiresFormula, saleUnitRows } from '../public/conversion-factors.js';
import { stockRule } from '../public/conversion-formulas.js';

// Retain existing codes, item references and the short list's display order.
const farmUnits = [
  ['kg', 'كجم', 'mass', 'kg', 'KGM'],
  ['piece', 'قطعة', 'count', '', 'H87'],
  ['liter', 'لتر', 'volume', 'l', 'LTR'],
  ['gram', 'جرام', 'mass', 'g', 'GRM'],
  ['box', 'صندوق', 'packing', '', 'BX'],
  ['each', 'حبة', 'count', '', 'C62'],
  ['tray', 'طبق', 'packing'],
  ['carton', 'كرتون', 'packing'],
  ['feedBag20', 'كيس علف 20 كجم', 'packing'],
  ['pack', 'عبوة', 'packing'],
];
const fields = ['unit', 'purchaseUom', 'salesUom', 'weightUom'];
const names = (name) => [name, ...messages[name]];
const key = (value) => value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
const legacyId = (name) => createHash('sha256').update(key(name)).digest('hex').slice(0, 24).toUpperCase();
const newCode = () => 'UOM-' + randomBytes(10).toString('hex').toUpperCase();
const unitLabel = (unit) => ({ unit: unit.name, builtInUnit: unit.builtIn });
const blank = {
  symbol: '', commonCode: '', category: '', categoryCode: '', description: '', enabled: true, wholeUnit: false,
  modified: '', created: '', builtIn: false,
};

// These three targets occur in the site's conversions without a UOM record.
const missingTargets = [
  { code: 'medioMetro', name: 'Medio Metro', categoryCode: 'length' },
  { code: 'manzana', name: 'Manzana', categoryCode: 'area' },
  { code: 'peck', name: 'Peck', categoryCode: 'volume' },
];
// The local ERP site also has Arabic records named like translated standards.
const localNames = {
  localGram: ['جرام (محلي)', 'Gram (local)', 'ग्राम (स्थानीय)'],
  localMeter: ['متر (محلي)', 'Meter (local)', 'मीटर (स्थानीय)'],
  localBox: ['صندوق (محلي)', 'Box (local)', 'डिब्बा (स्थानीय)'],
};
const defaults = new Map();
const defaultNames = new Map();
for (const [code, name, categoryCode, symbol = '', commonCode = ''] of farmUnits) {
  defaults.set(code, { ...blank, code, name, categoryCode, symbol, commonCode, builtIn: true });
  defaultNames.set(code, names(name));
}
defaultNames.get('kg').push('किलोग्राम', 'कि.ग्रा.', 'कि.ग्रा', 'किग्रा.');
defaultNames.get('liter').push('Litre');
for (const { code, name, ...properties } of [...erp.units, ...missingTargets]) {
  if (!defaultNames.has(code)) {
    const localized = localNames[code] ?? [
      translations[name][0], code === 'localNos' ? 'Piece (Nos)' : name, translations[name][1],
    ];
    defaultNames.set(code, localized);
  }
  defaults.set(code, {
    ...blank, ...defaults.get(code), ...properties, code, name: defaultNames.get(code)[0], builtIn: true,
  });
}
const translatedNames = new Map([...defaultNames.values()].map((aliases) => [aliases[0], aliases]));
export function translatedUnitName(name, language) {
  return translatedNames.get(name)?.[language === 'hi' ? 2 : 1] ?? name;
}

function labels(units) {
  const index = new Map();
  for (const unit of units) for (const name of unit.aliases) index.set(key(name), unit);
  return index;
}

export function unitIndex(units) {
  const index = labels(units);
  return (name) => index.get(key(name));
}

export function unitDetails(unit, used = false) {
  const aliases = unit.builtIn && defaultNames.has(unit.code) ? [...defaultNames.get(unit.code)] : [unit.name];
  const result = { ...unit, aliases, used };
  if (!unit.builtIn) {
    const code = defaultUnitCode(unit);
    if (code) result.standardCode = code;
  }
  return result;
}

const defaultIndex = labels([...defaults.values()].map((unit) => unitDetails(unit)));
const farmCodes = new Set(farmUnits.map(([code]) => code));
export function defaultUnitCode(unit) {
  if (unit.builtIn) return unit.code;
  const code = defaultIndex.get(key(unit.name))?.code;
  return farmCodes.has(code) ? undefined : code;
}

function implicitUnit(name) {
  // Legacy labels get stable identities on read, without a migration or a write.
  const code = 'UOM-' + legacyId(name);
  return { ...blank, code, name };
}

export function unitCatalog(records, items) {
  const units = new Map();
  for (const [code, unit] of defaults) units.set(code, unitDetails(unit));
  // Keep a pre-existing farm unit's identity and settings on a name collision.
  for (const row of records) if (!row.builtIn) units.delete(defaultUnitCode(row));
  // Older unit rows can predate categories and edit timestamps. Keep an
  // absent category empty instead of inventing a stock conversion for it.
  for (const row of records) units.set(row.code, unitDetails({ ...blank, ...row }));
  // A newly imported alias (e.g. Litre) can already name a separate farm unit.
  const customNames = new Set(records.filter((row) => !row.builtIn).map((row) => key(row.name)));
  if (customNames.size) for (const code of farmCodes) {
    const unit = units.get(code);
    if (unit?.builtIn) unit.aliases = unit.aliases.filter((name) => !customNames.has(key(name)));
  }
  const index = labels(units.values());
  for (const item of items) {
    const references = [...fields.map((field) => item[field]), ...(item.uoms ?? []).map((row) => row.unit)];
    for (const name of references) {
      if (!name) continue;
      const id = key(name);
      let unit = index.get(id);
      if (!unit) {
        unit = unitDetails(implicitUnit(name));
        index.set(id, unit);
        units.set(unit.code, unit);
      }
      unit.used = true;
    }
  }
  return [...units.values()];
}

// Existing farms can already have a unit named "بدون". Resolve its name only
// in the source catalog. A farm's explicit choice always follows the unit code.
export function defaultItemUnitCode(units, preferred) {
  const enabled = units.filter(unit => unit.enabled);
  return enabled.find(unit => unit.code === preferred)?.code ??
    enabled.find(unit => unit.name === 'بدون')?.code ??
    enabled.find(unit => unit.code === 'kg')?.code ?? '';
}

export function itemUnitPreference(raw, unit, previous, currentCode) {
  if (raw.defaultForItems !== undefined && typeof raw.defaultForItems !== 'boolean') fail('اختيار غير صالح');
  if (raw.defaultForItems) {
    if (!unit.enabled) fail('فعّل الوحدة قبل اختيارها افتراضية للأصناف الجديدة.');
    return unit.code;
  }
  if (previous?.code !== currentCode) return;
  if (!unit.enabled) return null;
  if (raw.defaultForItems === false) return unit.name === 'بدون' ? 'kg' : null;
  if (previous.name === 'بدون' && previous.name !== unit.name) return unit.code;
}

function nextTimestamp(previous = '') {
  const now = new Date().toISOString();
  return now > previous ? now : new Date(Date.parse(previous) + 1).toISOString();
}

// Keep the farm's existing groups first, followed by ERPNext's setup order.
const categoryDefaults = {
  count: 'العدد', packing: 'التعبئة', electricCurrent: 'التيار الكهربائي', area: 'المساحة',
  electricalCharge: 'الشحنة الكهربائية', length: 'الطول', pressure: 'الضغط', volume: 'الحجم',
  energy: 'الطاقة', power: 'القدرة', mass: 'الكتلة', temperature: 'درجة الحرارة', density: 'الكثافة',
  frequencyAndWavelength: 'التردد والطول الموجي', time: 'الزمن', force: 'القوة', speed: 'السرعة',
  magneticInduction: 'كثافة الفيض المغناطيسي', agriculture: 'الزراعة',
};

function categoryLabels(categories) {
  const index = new Map();
  for (const category of categories) {
    // Older imports can still refer to the default in any installation language.
    if (category.builtIn)
      for (const name of names(categoryDefaults[category.code])) index.set(key(name), category);
    index.set(key(category.name), category);
  }
  return index;
}

export function unitCategoryCatalog(records, units) {
  const categories = new Map();
  for (const code of ['count', 'packing', ...erp.categories.map((row) => row.code)])
    categories.set(code, { code, name: categoryDefaults[code], builtIn: true, created: '', modified: '', used: false });
  for (const row of records) categories.set(row.code, { ...row, used: false });
  const labels = categoryLabels(categories.values());
  // Resolve old free-text categories on read. A later edit persists their code.
  for (const unit of units) {
    let category = categories.get(unit.categoryCode);
    if (!category && unit.category) {
      const id = key(unit.category);
      category = labels.get(id);
      if (!category) {
        category = {
          code: 'UC-' + legacyId(unit.category), name: unit.category, builtIn: false, created: '', modified: '',
        };
        categories.set(category.code, category);
        labels.set(id, category);
      }
    }
    if (category) category.used = true;
    unit.category = category?.name ?? '';
    unit.categoryCode = category?.code ?? '';
  }
  return [...categories.values()];
}

function categoryLabel(code, name, t) {
  if (categoryDefaults[code] !== name) return name;
  const localized = t(name);
  return localized === 'count' ? 'Count' : localized;
}

export function displayUnitCategory(category, t) {
  return { ...category, name: categoryLabel(category.code, category.name, t) };
}

export function displayUnit(unit, t) {
  return {
    ...unit,
    name: unit.builtIn && t.unit ? t.unit(unit.name) : unit.name,
    category: categoryLabel(unit.categoryCode, unit.category, t),
  };
}

export function normalizeUnitCategory(raw, current, categories) {
  if (raw.code && raw.code !== current?.code) fail('لا يمكن تغيير رمز فئة وحدة القياس.');
  if (current && (raw.modified ?? '') !== current.modified) return false;
  let name = txt(raw.name, 'اسم فئة وحدة القياس', 80);
  if (name.includes('\0')) fail('فئة وحدة قياس غير صالحة.');
  const existing = categoryLabels(categories).get(key(name));
  if (existing && existing !== current) fail('اسم فئة وحدة القياس مستخدم.');
  if (current?.builtIn && names(categoryDefaults[current.code]).some((alias) => key(alias) === key(name)))
    name = categoryDefaults[current.code];
  const modified = nextTimestamp(current?.modified);
  return {
    code: current?.code ?? 'UC-' + randomBytes(10).toString('hex').toUpperCase(),
    name, builtIn: !!current?.builtIn, modified, created: current?.created || modified,
  };
}

export function assignUnitCategory(unit, raw, current, categories) {
  if (raw.categoryCode === undefined && raw.category === undefined) {
    unit.categoryCode = current?.categoryCode ?? '';
    unit.category = current?.category ?? '';
    return;
  }
  const code = txt(raw.categoryCode, 'فئة وحدة القياس', 50, true);
  const name = txt(raw.category, 'اسم فئة وحدة القياس', 80, true);
  const byCode = categories.find((category) => category.code === code);
  if (code && !byCode) fail('فئة وحدة قياس غير صالحة.');
  const byName = name ? categoryLabels(categories).get(key(name)) : undefined;
  // An old editor may echo a unit's code but change just the category text.
  // A code-based editor can likewise send an unchanged display label.
  const original = current?.categoryCode ?? '';
  const namedCode = name ? byName?.code : '';
  const useCode = raw.categoryCode !== undefined && (raw.category === undefined || code !== original);
  if (useCode && raw.category !== undefined && namedCode !== code && namedCode !== original)
    fail('اسم فئة وحدة القياس لا يطابق رمزها.');
  const created = !useCode && name && !byName ? normalizeUnitCategory({ name }, undefined, categories) : undefined;
  const selected = useCode ? byCode : byName ?? created;
  unit.categoryCode = selected?.code ?? '';
  unit.category = selected?.name ?? '';
  return created;
}

export function* unitsAfterCategoryRename(units, category) {
  for (const { aliases, used, standardCode, ...unit } of units) {
    if (unit.categoryCode !== category.code) continue;
    const modified = nextTimestamp(unit.modified);
    yield { ...unit, category: category.name, modified, created: unit.created || modified };
  }
}

export function normalizeUnit(raw, current, units) {
  if (raw.code && raw.code !== current?.code) fail('لا يمكن تغيير رمز وحدة القياس.');
  if (current && (raw.modified ?? '') !== current.modified) return false;
  const name = txt(raw.name, 'اسم وحدة القياس', 30);
  if (name.includes('\0')) fail('وحدة قياس غير صالحة.');
  const existing = unitIndex(units)(name);
  if (existing && existing !== current) fail('اسم وحدة القياس مستخدم.');
  if (current?.builtIn && existing !== current) fail('لا يمكن تغيير اسم وحدة قياس أساسية.');
  const modified = nextTimestamp(current?.modified);
  const unit = {
    code: current?.code ?? newCode(),
    name: current?.builtIn ? current.name : name,
    builtIn: !!current?.builtIn,
    modified,
    created: current?.created || modified,
  };
  for (const [field, length] of [['symbol', 30], ['commonCode', 3], ['description', 2000]]) {
    unit[field] = raw[field] === undefined ? current?.[field] ?? '' : txt(raw[field], 'وحدة القياس', length, true);
  }
  for (const field of ['enabled', 'wholeUnit']) {
    if (raw[field] !== undefined && typeof raw[field] !== 'boolean') fail('اختيار غير صالح');
    unit[field] = raw[field] ?? current?.[field] ?? blank[field];
  }
  return unit;
}

export function renameItemUnit(item, previous, name) {
  const matches = (label) => label && key(label) === key(previous);
  const next = { ...item };
  let changed = false;
  for (const field of fields) {
    if (!matches(item[field])) continue;
    next[field] = name;
    changed = true;
  }
  if (item.uoms?.some((row) => matches(row.unit))) {
    next.uoms = item.uoms.map((row) => matches(row.unit) ? { ...row, unit: name } : row);
    changed = true;
  }
  for (const field of ['trayUnit', 'cartonUnit']) {
    if (!matches(item.salePackaging?.[field])) continue;
    next.salePackaging = { ...next.salePackaging, [field]: name };
    changed = true;
  }
  if (changed) return { ...next, modified: nextTimestamp(item.modified) };
}

function specialPair(other, base) {
  return requiresFormula(other?.standardCode ?? other?.code, base?.standardCode ?? base?.code);
}

function catalogConversion(data, base, other) {
  if (!base || !other || base === other) return;
  const formula = formulaFor(data, other.code, base.code);
  if (formula) return { formula };
  return conversionRule(data, other.code, base.code);
}

export function movementConversion(data, item, name, type) {
  const lookup = unitIndex(data.units);
  const other = lookup(name), base = lookup(item.unit);
  if (!other) return;
  // A legacy item multiplier cannot represent a temperature or reciprocal.
  if (specialPair(other, base)) return catalogConversion(data, base, other);
  // A translated alias must never bypass an item-specific conversion.
  const rows = type === 'sale' ? saleUnitRows(data, item, row => lookup(row.unit)?.code) : item.uoms;
  const custom = rows?.find((row) => lookup(row.unit) === other);
  return stockRule(other, base, custom?.factor || custom?.formula?.startsWith('ratio:') ?
    custom : catalogConversion(data, base, other));
}

// Resolve after restoring the source stock unit from the translated editor.
// Old references to a disabled unit can be kept or removed. New assignments,
// including a new purchase/sales default, need an enabled unit.
export function checkItemUnits(item, previous, data) {
  const { units } = data;
  const lookup = unitIndex(units);
  const base = lookup(item.unit);
  const additions = new Map();
  const seen = new Set();
  function check(name, old, conversion) {
    if (!name) return;
    if (name.includes('\0')) fail('وحدة قياس غير صالحة.');
    const unit = lookup(name);
    if (!unit && !additions.has(key(name))) {
      const row = implicitUnit(name);
      if (units.some((u) => u.code === row.code)) row.code = newCode();
      additions.set(key(name), { ...row, created: item.modified, modified: item.modified });
    } else if (unit?.enabled === false && !old.some((label) => label && lookup(label) === unit)) {
      fail('وحدة القياس {unit} معطّلة.', unitLabel(unit));
    }
    if (conversion) {
      const id = unit ?? key(name);
      if (seen.has(id)) fail('لا يمكن تكرار وحدة القياس.');
      seen.add(id);
    }
  }
  for (const field of fields) check(item[field], [previous?.[field]], field === 'unit');
  const prior = (previous?.uoms ?? []).map((row) => row.unit);
  for (const row of item.uoms ?? []) {
    check(row.unit, prior, true);
    const other = lookup(row.unit);
    if (specialPair(other, base)) {
      const formula = formulaFor(data, other.code, base.code);
      const old = previous?.uoms?.find((entry) => lookup(entry.unit) === other);
      if (!formula && old && lookup(previous.unit) === base) {
        if (old.formula && !row.factor) {
          delete row.factor;
          row.formula = old.formula;
          continue;
        }
        if (row.factor && row.factor === old.factor) continue;
      }
      if (row.factor) fail('يتطلب هذا التحويل معادلة خاصة ولا يقبل معاملًا ثابتًا.');
      if (!formula) fail('وحدة القياس غير متاحة لهذا الصنف. اختر الوحدة من جديد.');
      delete row.factor;
      row.formula = formula;
    } else {
      // Never accept ratio metadata from the client. A saved item keeps
      // its precise definition even after a later edit to the farm catalog.
      const old = previous && base && lookup(previous.unit) === base &&
        previous.uoms?.find((entry) => other && lookup(entry.unit) === other);
      const rule = old && (old.factor === row.factor || (!row.factor && old.formula?.startsWith('ratio:'))) ?
        old : catalogConversion(data, base, other);
      if (!row.factor && rule?.formula) {
        delete row.factor;
        row.formula = rule.formula;
        continue;
      }
      if (!row.factor) row.factor = rule?.factor;
      if (!row.factor) fail('اختر وحدة القياس الأساسية أو أضف معامل تحويل للوحدة.');
      if (rule?.ratio && row.factor === rule.factor) row.ratio = rule.ratio;
    }
  }
  for (const field of ['purchaseUom', 'salesUom']) {
    const name = item[field];
    if (!name || seen.has(lookup(name) ?? key(name))) continue;
    if (name === previous?.[field] && item.unit === previous.unit && !prior.includes(name)) continue;
    if (!catalogConversion(data, base, lookup(name))) fail('اختر وحدة القياس الأساسية أو أضف معامل تحويل للوحدة.');
  }
  return [...additions.values()];
}

export function checkMovementUnits(event, item, units) {
  const lookup = unitIndex(units);
  const base = lookup(item.unit);
  const entered = event.uom ? lookup(event.uom) : base;
  for (const unit of [base, entered])
    if (!unit.enabled) fail('وحدة القياس {unit} معطّلة.', unitLabel(unit));
  if (entered.wholeUnit && quantity(event.qty) % 1000)
    fail('أدخل عددًا صحيحًا بوحدة القياس {unit}.', unitLabel(entered));
  if (base.wholeUnit && !wholeStock(event))
    fail('يجب أن تكون الكمية بالوحدة الأساسية عددًا صحيحًا.');
}
