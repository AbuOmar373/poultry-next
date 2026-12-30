import { chart, date, fail, moneyFor, scale, txt } from './engine.mjs';
import { withholdingAccounts } from '../public/withholding-categories.js';
import { taxCategoryKey } from '../public/sales-tax-templates.js';

const kind = 'tax-withholding-category';
const invalid = () => fail('تعريف غير صالح');
const options = ['disabled','roundOff','taxOnExcess','disableCumulativeThreshold','disableTransactionThreshold'];

function fields(row, keys) {
  if (!row || typeof row !== 'object' || Array.isArray(row) ||
      Object.keys(row).some(key => !keys.includes(key))) invalid();
}

function normalizeRates(values, data) {
  const { rates,disableCumulativeThreshold,disableTransactionThreshold } = values;
  if (disableCumulativeThreshold && disableTransactionThreshold)
    fail('لا يمكن تعطيل حدّي الاستقطاع معًا.');
  if (!Array.isArray(rates) || !rates.length || rates.length > 50)
    fail('أدخل من سطر واحد إلى 50 سطرًا لنسب الاستقطاع.');
  const money = moneyFor(data);
  const periods = new Map();
  const rows = rates.map(row => {
    fields(row,['fromDate','toDate','group','rate','singleThreshold','cumulativeThreshold']);
    const fromDate = date(row.fromDate), toDate = date(row.toDate);
    if (fromDate >= toDate) fail('راجع فترة سريان الضريبة.');
    const group = txt(row.group,'المجموعة',160,true);
    const key = taxCategoryKey(group);
    if (!periods.has(key)) periods.set(key,[]);
    periods.get(key).push({fromDate,toDate});
    scale(row.rate,2,'نسبة الاستقطاع',true,9999);
    const threshold = (value,disabled) => {
      if (disabled || value == null || value === '') return '0';
      money(value);
      return String(value).trim();
    };
    const singleThreshold = threshold(row.singleThreshold,disableTransactionThreshold);
    const cumulativeThreshold = threshold(row.cumulativeThreshold,disableCumulativeThreshold);
    const cumulative = money(cumulativeThreshold);
    if (cumulative && cumulative < money(singleThreshold))
      fail('لا يمكن أن يقل الحد التراكمي عن حد المعاملة.');
    return {fromDate,toDate,group,rate:String(row.rate).trim(),singleThreshold,cumulativeThreshold};
  });
  for (const group of periods.values()) {
    group.sort((a,b) => a.fromDate.localeCompare(b.fromDate));
    for (let i=1; i<group.length; i++) if (group[i].fromDate < group[i-1].toDate)
      fail('تتداخل فترات الاستقطاع في المجموعة نفسها.');
  }
  // Keep entered order for the inclusive boundary day of adjacent periods.
  return rows;
}

function normalizeAssociations(rows = [], rates, records, code, disabled) {
  if (!Array.isArray(rows) || rows.length > 500) invalid();
  const groups = new Set(rates.map(row => taxCategoryKey(row.group)));
  const key = row => row.side + '/' + taxCategoryKey(row.party);
  const used = new Set();
  if (!disabled) for (const record of records) {
    if (record.code === code || record.disabled || record.deleted) continue;
    for (const link of record.associations ?? []) used.add(key(link));
  }
  return rows.map(row => {
    fields(row,['party','side','group']);
    const {side} = row;
    if (!['supplier','customer'].includes(side)) invalid();
    const party = txt(row.party,'الطرف',160);
    const group = txt(row.group,'المجموعة',160,true);
    if (!groups.has(taxCategoryKey(group))) fail('أضف نسبة لمجموعة الاستقطاع المرتبطة بالطرف.');
    const id = key({party,side});
    if (used.has(id)) fail('يرتبط الطرف بفئة استقطاع افتراضية أخرى أو تكرّر في الفئة نفسها.');
    used.add(id);
    return {party,side,group};
  });
}

function assertUnused(code, data) {
  const linked = row => row?.withholdingCategory === code || row?.postedWithholding?.category === code ||
    row?.withholding?.category === code;
  for (const collection of ['events','paymentEntries','paymentDrafts','journalEntries','journalDrafts','salesDrafts','purchaseDrafts']) {
    if (data[collection]?.some(row => linked(row) || row.lines?.some(linked)))
      fail('فئة الاستقطاع مرتبطة بمستند أو مسودة. يمكنك تعطيلها.');
  }
}

export function normalizeWithholdingCategory({code,values},data) {
  const records = data.professional.filter(row => row.kind === kind);
  const previous = records.find(row => row.code === code);
  if (previous?.deleted) fail('الرمز مستخدم');
  if (values?.deleted === true) {
    fields(values,['deleted']);
    if (!previous) invalid();
    assertUnused(code,data);
    return {name:previous.name,disabled:true,deleted:true,rates:[],associations:[]};
  }
  fields(values,['name','account','basis','rates','associations',...options]);
  for (const key of options) if (values[key] !== undefined && typeof values[key] !== 'boolean') invalid();
  const {basis = 'net',disabled = false} = values;
  if (!['net','gross'].includes(basis)) invalid();
  const name = txt(values.name,'الاسم');
  // The company is the current farm. No foreign company or account list
  // can be supplied by the client, so only one mapping exists per category.
  const account = txt(values.account,'رقم الحساب',12);
  if (!withholdingAccounts(chart(data.customAccounts)).some(row => row.code === account))
    fail('اختر حساب استقطاع فرعيًا متاحًا من الأصول أو الالتزامات.');
  const rates = normalizeRates(values,data);
  const associations = normalizeAssociations(values.associations,rates,records,code,disabled);
  const flags = Object.fromEntries(options.map(key => [key,values[key] ?? false]));
  return {name,account,basis,...flags,rates,associations};
}
