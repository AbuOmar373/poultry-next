import { chart, fail, scale } from './engine.mjs';
import { restrictedAccounts } from '../public/account-types.js';
import { postingCenter } from '../public/center-options.js';
import { itemAccountAllowed, itemAccountFields, itemCenterFields } from '../public/item-accounting.js';

const fields = new Set(['company', 'priceList', ...itemAccountFields, ...itemCenterFields]);
const invalid = () => fail('راجع إعدادات المحاسبة للصنف. يُسمح بصف واحد للشركة الحالية.');

// Each farm dataset owns its single company profile. Names and currency can
// change, so store only the profile key and the stable account/center keys.
function itemDefault(row, data, item) {
  if (!row || typeof row !== 'object' || Array.isArray(row) || row.company !== 'company') invalid();
  const result = { company: 'company' };
  const accounts = chart(data.customAccounts);
  const blocked = restrictedAccounts(accounts);
  for (const [key, value] of Object.entries(row)) {
    if (!fields.has(key) || typeof value !== 'string' || value.includes('\0')) invalid();
    const text = value.trim();
    if (!text || key === 'company') continue;
    if (key === 'priceList') {
      if (text.length > 160) invalid();
    } else if (itemCenterFields.includes(key)) {
      if (!data.events?.some(e => postingCenter(e) && e.ref === text))
        fail('اختر مركز تكلفة فرعيًا للترحيل.');
    } else {
      if ((key === 'deferredExpenseAccount' && !item.enableDeferredExpense) ||
          (key === 'deferredRevenueAccount' && !item.enableDeferredRevenue)) continue;
      if (blocked.has(text) || !itemAccountAllowed(key, accounts.find(a => a.code === text)))
        fail('راجع نوع الحساب {account} وحالته في إعدادات الصنف.', { account: text });
    }
    result[key] = text;
  }
  return result;
}

export function assignItemAccounting(item, raw, data, previous) {
  // Older clients omit these fields entirely. Only an explicit empty table
  // removes saved defaults, and turning off a deferral clears its parameters.
  for (const [flag, months] of [
    ['enableDeferredExpense', 'deferredExpenseMonths'],
    ['enableDeferredRevenue', 'deferredRevenueMonths'],
  ]) {
    const enabled = raw[flag] === undefined ? previous?.[flag] : raw[flag];
    if (enabled === undefined) continue;
    if (typeof enabled !== 'boolean') fail('اختيار غير صالح');
    item[flag] = enabled;
    if (enabled) {
      const count = raw[months] === undefined ? previous?.[months] ?? 0 : raw[months];
      item[months] = scale(count === '' ? 0 : count, 0, 'عدد الأشهر');
    }
  }
  const rows = raw.itemDefaults === undefined ? previous?.itemDefaults : raw.itemDefaults;
  if (rows === undefined) return;
  if (!Array.isArray(rows) || rows.length > 1) invalid();
  item.itemDefaults = rows.map(row => itemDefault(row, data, item));
}
