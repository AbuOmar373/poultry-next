import { code, fail, scale, txt } from './engine.mjs';
import { isStockItem } from './items.mjs';
import { unitIndex } from './units.mjs';
import { baseCurrency, currencyPrecision } from '../public/base-currency.js';
import { shippingCountries } from '../public/shipping-countries.js';
import { notificationSettings } from './stock-notifications.mjs';
import { inspectionFormula, qualityDecision, readingNumber } from '../public/stock-quality.js';

export const stockSetupKinds = new Set([
  'stock-manufacturer', 'stock-item-manufacturer', 'stock-customs-tariff-number', 'stock-entry-type',
  'stock-quality-inspection-parameter', 'stock-quality-inspection-template', 'stock-shipping-rule',
  'stock-shipment-parcel-template', 'stock-delivery-settings', 'stock-item-variant-settings',
]);

const invalid = () => fail('تعريف غير صالح');
const criteriaError = () => fail('راجع معايير الفحص وحدود القبول.');
const inspectionError = () => fail('اختر قالب الفحص المرتبط بالصنف وأكمل القراءات.');
const bandsError = () => fail('راجع شرائح الشحن وتأكد من عدم تداخلها.');
const shippingError = () => fail('راجع قاعدة الشحن وقالب الطرد ورقم التتبع.');
const text = (value, optional = false, length = 160) => txt(value, 'البيان', length, optional);
const flag = (value = false) => {
  if (![false,true,'yes','no'].includes(value)) invalid();
  return value === true || value === 'yes';
};
const find = (data, kind, key) => data.professional.find(row => row.kind === 'stock-' + kind && row.code === key);
const keyOf = (data, kind, raw) => {
  const row = find(data, kind, code(raw));
  if (!row || row.disabled) invalid();
  return row.code;
};
const stockItem = (data, raw) => {
  const key = code(raw);
  if (!data.items.some(item => item.code === key && isStockItem(item))) invalid();
  return key;
};

// The first attribute continues to serve clients editing a single value.
// Compare combinations independently of the order of the selected fields.
export const itemChoices = row => row?.attributes ?? (row?.attribute ? [{ attribute:row.attribute, option:row.option }] : []);
const signature = choices => JSON.stringify(choices.map(({ attribute, option }) => [attribute, option])
  .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));

function validateCombination(data, item, choices) {
  if (!item.variantOf) return;
  const required = find(data, 'item-variant-settings', 'settings')?.attributes ?? [];
  if (required.some(attr => !choices.some(choice => choice.attribute === attr))) invalid();
  if (!choices.length) return;
  const siblings = new Set(data.items.filter(other => other.variantOf === item.variantOf && other.code !== item.code)
    .map(other => other.code));
  const key = signature(choices);
  if (data.professional.some(row => row.kind === 'stock-item' && siblings.has(row.code) && signature(itemChoices(row)) === key))
    fail('تركيبة السمات مستخدمة في متغيّر آخر لهذا القالب.');
}

function checkUnit(data, items) {
  const units = unitIndex(data.units);
  const identity = name => units(name)?.code ?? name;
  const templates = new Map(items.filter(item => item.hasVariants).map(item => [item.code, identity(item.unit)]));
  if (items.some(item => item.variantOf && templates.get(item.variantOf) !== identity(item.unit)))
    fail('يجب أن تتطابق وحدة المتغيّر مع وحدة القالب.');
}

export function validateVariantItem(data, item) {
  if (!(item.hasVariants || item.variantOf) || !data.professional) return;
  const settings = find(data, 'item-variant-settings', 'settings');
  if (settings && !settings.allowDifferentUom)
    checkUnit(data, [...data.items.filter(row => row.code !== item.code), item]);
  const choices = itemChoices(find(data, 'item', item.code));
  if (item.variantOf && choices.length) validateCombination(data, item, choices);
}

function contractorDefaults(data, value) {
  if (value===null) return;
  if (!value || typeof value!=='object' || Array.isArray(value)) invalid();
  const supplier=txt(value.supplier,'المورد',160);
  const warehouse=code(value.warehouse,'المستودع');
  const currency=baseCurrency(data);
  const location=find(data,'warehouse',warehouse);
  if (/[\p{Cc}\p{Cf}]/u.test(supplier) || !data.locations.some(l=>l.code===warehouse) ||
      location?.isGroup || location?.isRejected || value.currency!==undefined && value.currency!==currency)
    fail('راجع اسم المقاول ومستودع العهدة وعملة الأجرة.');
  const rate=scale(value.rate===undefined?0:value.rate,4,'سعر الوحدة');
  const leadDays=scale(value.leadDays===undefined?0:value.leadDays,0,'عدد الأيام',true,365);
  return {supplier,warehouse,currency,rate:String(rate/10000),leadDays};
}

export function itemClassification(data, id, values) {
  const item = stockItem(data, id);
  const previous = find(data,'item',item);
  // An existing classification editor may not know about contractor
  // defaults. Clearing them requires an explicit null, never a missing key.
  const subcontract = values.subcontract===undefined ? previous?.subcontract : contractorDefaults(data,values.subcontract);
  const classification = previous && Object.keys(values).length===1 && Object.hasOwn(values,'subcontract') ? previous : values;
  const brand = classification.brand ? keyOf(data, 'brand', classification.brand) : '';
  const tariff = classification.tariff ? keyOf(data, 'customs-tariff-number', classification.tariff) : '';
  const choices = itemChoices(classification);
  if (!Array.isArray(choices) || choices.length > 50) invalid();
  const distinct = new Set();
  const attributes = choices.map(choice => {
    const attribute = code(choice?.attribute);
    const option = text(choice?.option, false, 1000);
    if (distinct.has(attribute) || !find(data, 'attribute', attribute)?.options.includes(option)) invalid();
    distinct.add(attribute);
    return { attribute, option };
  });
  const master = data.items.find(row => row.code === id);
  validateCombination(data, master, attributes);
  return { item, brand, attribute:attributes[0]?.attribute ?? '', option:attributes[0]?.option ?? '',
    ...(attributes.length > 1 && { attributes }), ...(tariff && { tariff }), ...(subcontract && { subcontract }) };
}

function templateCriteria(data, input) {
  if (!Array.isArray(input) || !input.length || input.length > 50) criteriaError();
  const used = new Set();
  return input.map(row => {
    const parameter = keyOf(data, 'quality-inspection-parameter', row?.parameter);
    if (used.has(parameter)) criteriaError();
    used.add(parameter);
    if (row.manual!==undefined && typeof row.manual!=='boolean') criteriaError();
    if (row.formula || row.manual) {
      if ((row.min ?? '')!=='' || (row.max ?? '')!=='' || row.expected || row.manual && row.formula) criteriaError();
      if (row.manual) return {parameter,manual:true};
      const formula=text(row.formula,false,300);
      try { inspectionFormula(formula); }
      catch { fail('راجع صيغة قبول المعيار {parameter} واستخدم حقول القراءات المسموح بها.',{parameter}); }
      return {parameter,formula};
    }
    if (row.expected) {
      if ((row.min ?? '') !== '' || (row.max ?? '') !== '') criteriaError();
      return { parameter, expected:text(row.expected) };
    }
    let min,max;
    try { min=readingNumber(row.min); max=readingNumber(row.max); }
    catch { criteriaError(); }
    if (min > max) criteriaError();
    return { parameter, min, max };
  });
}

// Manual decisions on a compulsory template require an explicit manual criterion.
// Store the acceptance criteria with each decision so editing a master cannot
// retroactively change a receipt, delivery note or packing authorization.
export function inspectionResult(data, values, item) {
  const required = data.professional.find(row => row.kind === 'stock-quality-inspection-template' &&
    row.item === item && !row.disabled);
  if (!values.template) {
    if (required || values.readings || !['accepted','rejected'].includes(values.result)) inspectionError();
    return { inspection:text(values.inspection), result:values.result };
  }
  const template = find(data, 'quality-inspection-template', code(values.template));
  if (!template || template.disabled || (required && required !== template) || (template.item && template.item !== item) ||
      values.templateVersion !== template.version || !Array.isArray(values.readings) ||
      values.readings.length !== template.criteria.length) inspectionError();
  const readings = template.criteria.map(criterion => {
    const row = values.readings.find(r => r?.parameter === criterion.parameter);
    const parameter = find(data, 'quality-inspection-parameter', criterion.parameter);
    if (!row || !parameter) inspectionError();
    if (row.values!==undefined && !Array.isArray(row.values)) inspectionError();
    try {
      const evaluation=qualityDecision(criterion,row.values ?? [row.value],row.decision);
      return { ...criterion, name:parameter.name, unit:parameter.unit, ...evaluation };
    } catch { inspectionError(); }
  });
  return { template:template.code, templateVersion:template.version, inspection:template.name, readings,
    result:readings.every(row => row.accepted) ? 'accepted' : 'rejected' };
}

function shippingRule(data, values, previous) {
  const { basis } = values;
  if (!['fixed','weight','net'].includes(basis)) invalid();
  // Older editors omit countries. Only an explicit empty list clears a restriction.
  const countries=values.countries===undefined?previous?.countries ?? []:values.countries;
  if (!Array.isArray(countries) || countries.length>shippingCountries.size ||
      countries.some(country=>!shippingCountries.has(country)) || new Set(countries).size!==countries.length)
    fail('راجع دول الوجهة في قاعدة الشحن.');
  const precision = currencyPrecision(data);
  const money = value => scale(value, precision, 'المبلغ');
  const rule = { basis, currency:baseCurrency(data), ...(countries.length && {countries:[...countries].sort()}) };
  if (basis === 'fixed') return { ...rule, amount:money(values.amount) };
  const threshold = value => scale(value, basis === 'weight' ? 3 : precision, 'الكمية');
  if (!Array.isArray(values.bands) || !values.bands.length || values.bands.length > 20) bandsError();
  const bands = values.bands.map(row => {
    if (!row) bandsError();
    const from = threshold(row.from);
    const to = row.to === '' || row.to == null ? null : threshold(row.to);
    if (to !== null && to <= from) bandsError();
    return { from, to, amount:money(row.amount) };
  }).sort((a,b) => a.from - b.from);
  for (let i = 1; i < bands.length; i++) if (bands[i-1].to === null || bands[i-1].to > bands[i].from) bandsError();
  return { ...rule, bands };
}

function routeDefaults(values,previous) {
  const option=(key,min,max)=>{
    const v=values[key]===undefined?previous?.[key]:values[key];
    if (v==='' || v===undefined) return;
    if (!(typeof v==='number' || (typeof v==='string' && /^-?\d+(?:\.\d+)?$/.test(v))) ||
        !Number.isFinite(Number(v)) || Number(v)<min || Number(v)>max)
      fail('راجع إحداثيات نقطة الانطلاق وسرعة التوصيل.');
    return Number(v);
  };
  const originLat=option('originLat',-90,90),originLng=option('originLng',-180,180),speed=option('speed',1,200);
  if ((originLat===undefined)!==(originLng===undefined)) fail('راجع إحداثيات نقطة الانطلاق وسرعة التوصيل.');
  return {...(originLat!==undefined && {originLat,originLng}),...(speed && {speed})};
}

export function stockSetupRecord({ kind, code:raw, values }, data, previous, ledger, context) {
  if (!['owner','accountant'].includes(context.role)) fail('ليست لديك صلاحية لهذه العملية');
  const id = code(raw);
  const others = data.professional.filter(row => row.kind === kind && row.code !== id);
  const disabled = flag(values.disabled);
  const description = text(values.description, true, 500);
  if (kind === 'stock-item-variant-settings') {
    if (id !== 'settings') invalid();
    const allowDifferentUom = flag(values.allowDifferentUom);
    if (!allowDifferentUom) checkUnit(data, data.items);
    const selected = values.attributes ?? [];
    if (!Array.isArray(selected) || selected.length > 50) invalid();
    const attributes = selected.map(attr => keyOf(data, 'attribute', attr));
    if (new Set(attributes).size !== attributes.length) invalid();
    return { allowDifferentUom, attributes };
  }
  if (kind === 'stock-delivery-settings') {
    if (id !== 'settings') invalid();
    return { carrier:text(values.carrier, true), requireTracking:flag(values.requireTracking),
      ...routeDefaults(values,previous),...notificationSettings(values,previous),
      stopDelay:scale(values.stopDelay ?? 0, 0, 'الكمية', true, 1440), instructions:text(values.instructions, true, 500),
      parcel:values.parcel ? keyOf(data,'shipment-parcel-template',values.parcel) : '',
      rule:values.rule ? keyOf(data,'shipping-rule',values.rule) : '' };
  }
  if (kind === 'stock-customs-tariff-number') return { description };
  if (kind === 'stock-item-manufacturer') {
    const item = stockItem(data, values.item);
    const manufacturer = keyOf(data, 'manufacturer', values.manufacturer);
    const partNumber = text(values.partNumber);
    const isDefault = !disabled && flag(values.isDefault);
    if (!disabled && others.some(row => !row.disabled && row.item === item &&
        row.manufacturer === manufacturer && row.partNumber.toLowerCase() === partNumber.toLowerCase())) invalid();
    if (isDefault && others.some(row => row.item === item && row.isDefault && !row.disabled))
      fail('يوجد مصنّع افتراضي لهذا الصنف.');
    return { item, manufacturer, partNumber, isDefault, description, disabled };
  }
  const name = text(values.name);
  if (others.some(row => row.name.toLowerCase() === name.toLowerCase())) fail('الرمز مستخدم');
  switch (kind) {
    case 'stock-manufacturer': {
      const website = text(values.website, true, 254);
      if (website && (!URL.canParse(website) || !['http:', 'https:'].includes(new URL(website).protocol))) invalid();
      return { name, fullName:text(values.fullName, true), country:text(values.country, true), website, description };
    }
    case 'stock-entry-type': {
      const purpose = values.purpose;
      if (!['purchase','consume','transfer','waste','adjust','open_stock','sale',
        'stock_issue','stock_receipt','repack','disassemble'].includes(purpose)) invalid();
      const location = values.location ? code(values.location) : '';
      const to = ['transfer','repack','disassemble'].includes(purpose) && values.to ? code(values.to) : '';
      if (purpose==='transfer' && to && to === location) fail('اختر موقعين مختلفين');
      if ([location,to].some(key => key && !data.locations.some(row => row.code === key))) invalid();
      return { name, purpose, location, to, disabled };
    }
    case 'stock-quality-inspection-parameter':
      return { name, description, unit:text(values.unit, true, 40), group:text(values.group, true) };
    case 'stock-quality-inspection-template': {
      const item = values.item ? stockItem(data, values.item) : '';
      if (item && !disabled && others.some(row => row.item === item && !row.disabled)) criteriaError();
      return { name, item, criteria:templateCriteria(data, values.criteria), disabled };
    }
    case 'stock-shipment-parcel-template': {
      const measure = key => scale(values[key], 3, 'الكمية', false, 100000000);
      return { name, length:measure('length'), width:measure('width'), height:measure('height'), weight:measure('weight') };
    }
    case 'stock-shipping-rule':
      if (disabled && find(data, 'delivery-settings', 'settings')?.rule === id) shippingError();
      return { name, disabled, ...shippingRule(data, values, previous) };
    default: invalid();
  }
}
