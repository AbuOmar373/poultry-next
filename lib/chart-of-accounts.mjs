import { accountTypes, defaultGross, restrictedAccounts } from '../public/account-types.js';
import { periodicExpense } from '../public/periodic-inventory.js';
import { itemAccountFields } from '../public/item-accounting.js';
import { offsetAccount } from '../public/dimension-sources.js';
import { companyAccounts, companyAccountAllowed } from '../public/company-accounts.js';
import { ACCOUNTS, chart, code, fail, normalizeAccount, scale, txt } from './engine.mjs';

const parentTypes = new Set(['Direct Income','Indirect Income','Current Asset','Current Liability',
  'Direct Expense','Indirect Expense']);
const invalid = () => fail('راجع خصائص الحساب ونوعه.');

// Numbers are editable. The code on documents, bank feeds and journal lines
// is a stable key and must never be reassigned during a rename.
function availableCode(rows, number, parent, group) {
  const taken = new Set(rows.flatMap(a => [a.code,a.number]));
  if (/^\d{1,12}$/.test(number) && !taken.has(number)) return number;
  const prefix = parent && parent.length <= 8 ? parent :
    String(['asset','liability','equity','income','expense'].indexOf(group)+1);
  for (let n=1; ; n++) {
    const id = prefix + String(n).padStart(3,'0');
    if (!taken.has(id)) return id;
  }
}

function validateParent(rows, account, old) {
  const byCode = new Map(rows.map(a => [a.code,a]));
  const seen = new Set([account.code]);
  for (let id = account.parent; id; id = byCode.get(id).parent) {
    const parent = byCode.get(id);
    if (seen.has(id) || !parent?.isGroup || parent.group !== account.group ||
        (parent.disabled && old?.parent !== account.parent))
      fail('اختر مجموعة رئيسية من نفس نوع الحساب.');
    seen.add(id);
  }
  if (parentTypes.has(account.accountType) && (byCode.get(account.parent)?.accountType === account.accountType ||
      rows.some(a => a.parent === account.code && a.accountType === account.accountType))) invalid();
}

export function enabledCashAccount(rows, id) {
  const byCode = new Map(rows.map(row => [row.code,row]));
  if (!byCode.get(id)?.cash) return false;
  for (let row=byCode.get(id); row; row=byCode.get(row.parent)) {
    if (row.disabled) return false;
  }
  return true;
}

// Include configuration, payment methods and even voided records so removing
// an unused ledger cannot let a new account inherit somebody else's history.
function checkUnused(data, id) {
  const charges = template => template.rows.some(line => line.account === id);
  const referenced = row => row.offsettingAccount === id || row.postedDimensionOffsets?.some(d=>d.account===id) ||
    row.account === id || row.postedWithholding?.account === id || row.defaultAccount === id || row.cashAccount === id ||
    row.accounts?.includes(id) || row.lines?.some(l => l.account === id) ||
    (row.kind==='company' && companyAccounts.some(([key])=>row[key]===id)) ||
    (row.postedCompanyAccounts && companyAccounts.some(([key])=>row.postedCompanyAccounts[key]===id)) ||
    (['sales-tax-template','purchase-tax-template','item-tax-template'].includes(row.kind) && !row.deleted && charges(row)) ||
    row.postedSalesTax?.some(charges) || row.postedPurchaseTax?.some(charges) || row.postedItemTax?.some(charges);
  if (data.customAccounts.some(a => a.parent === id))
    fail('انقل الحسابات الفرعية أولًا.');
  const reserved = draft => draft.draftItemTax?.some(charges);
  if (data.events.some(referenced) || data.professional.some(referenced) ||
      data.items?.some(item => item.itemDefaults?.some(row => itemAccountFields.some(key => row[key] === id))) ||
      data.salesDrafts?.some(reserved) || data.purchaseDrafts?.some(reserved) ||
      data.budgets.some(referenced) || data.accountingSettings.cashAccount === id)
    fail('الحساب مرتبط بحركات أو إعدادات. لا يمكن حذفه أو تحويله.');
}

function accountFields(value, account) {
  const {group,isGroup,cash} = account;
  const {accountType = '', frozen = false, disabled = false, balanceMustBe = '', includeInGross = defaultGross(account.code)} = value;
  if ([isGroup,cash,frozen,disabled,includeInGross].some(v => typeof v !== 'boolean') ||
      (cash && (isGroup || group !== 'asset')) || (accountType && !accountTypes.includes(accountType)) ||
      typeof accountType !== 'string' || (['Bank','Cash'].includes(accountType) && group !== 'asset') ||
      !['','Debit','Credit'].includes(balanceMustBe) || (balanceMustBe && isGroup) ||
      (includeInGross && (isGroup || !['income','expense'].includes(group)))) invalid();
  const taxRate = !isGroup && accountType === 'Tax' && value.taxRate != null && value.taxRate !== ''
    ? (scale(value.taxRate,2,'نسبة الضريبة',true,10000)/100).toFixed(2) : '';
  return {accountType,taxRate,frozen,disabled,balanceMustBe,includeInGross};
}

// Only provision these in a new dataset. An older farm can already own 1001
// and its original 111 may still represent both cash and bank transactions.
export function starterCashAccounts(data) {
  const bank = accountChange(data, { version: 0, name: 'البنك', accountType: 'Bank' }, '111');
  const cash = accountChange(data, { code: '1001', name: 'الصندوق', group: 'asset', accountType: 'Cash' });
  return [bank, cash].map(({ account }) => ({ ...account, starterName: true }));
}

export function accountChange(data, raw, originalCode) {
  const rows = chart(data.customAccounts);
  const edit = originalCode !== undefined;
  const old = edit && rows.find(row => row.code === originalCode);
  if (edit && (!old || raw.version !== (old.version ?? 0))) return null;
  if (edit && ((raw.code !== undefined && raw.code !== originalCode) ||
      (raw.group !== undefined && raw.group !== old.group))) invalid();
  if (raw.remove === true) {
    if (!old || old.builtIn) invalid();
    checkUnused(data,originalCode);
    return {account:old,remove:true,checkBank:true};
  }
  const value = {...old,...raw};
  const {parent = '', group, isGroup = false} = value;
  if (typeof parent !== 'string' || (raw.currency && raw.currency !== data.baseCurrency) ||
      (raw.number !== undefined && typeof raw.number !== 'string') ||
      (raw.cash !== undefined && typeof raw.cash !== 'boolean')) invalid();
  const number = value.number ? code(value.number,'رقم الحساب') : '';
  const id = edit ? originalCode : (raw.code === undefined || raw.code === '' ?
    availableCode(rows,number,parent,group) : raw.code);
  const cash = !isGroup && ['Bank','Cash'].includes(value.accountType) ? true :
    (raw.cash ?? (isGroup ? false : old?.cash ?? false));
  // An inferred Bank/Cash type must not mask an explicit change to a built-in account.
  if (old?.builtIn && (isGroup || value.cash !== old.cash || cash !== old.cash)) invalid();
  if (old && old.isGroup !== isGroup && isGroup && (old.accountType || raw.accountType))
    fail('أزل نوع الحساب قبل تحويله إلى مجموعة.');
  const account = edit ? {code:id,name:txt(value.name,'الاسم'),group,parent,isGroup,cash} :
    normalizeAccount({code:id,name:value.name,group,parent,isGroup,cash},data.customAccounts);
  account.number = number || id;
  if (rows.some(a => a.code !== id && (a.code === account.number || a.number === account.number)))
    fail('الرمز مستخدم');
  Object.assign(account,accountFields(value,account),{version:(old?.version ?? 0)+1});
  if (old?.starterName && account.name === old.name) account.starterName = true;
  if (old?.builtIn && account.name === ACCOUNTS[id][0]) delete account.name;
  validateParent(rows,account,old);
  if (account.disabled && !enabledCashAccount(rows.map(a => a.code === id ? account : a),
      data.accountingSettings.cashAccount))
    fail('غيّر الحساب النقدي الافتراضي قبل تعطيل هذا الحساب.');
  if (data.accountingSettings?.periodicFrom && old && !restrictedAccounts(rows).has(periodicExpense))
    checkPeriodicExpense(rows.map(row=>row.code===id?account:row));
  if (old) {
    const defaults=data.professional?.find(r=>r.kind==='company');
    const next=rows.map(row=>row.code===id?{...row,...account}:row);
    const blocked=restrictedAccounts(next);
    if (data.professional?.some(r=>r.kind==='custom-dimension' && r.autoBalance && !r.disabled &&
        (blocked.has(r.offsettingAccount) || !offsetAccount(next.find(a=>a.code===r.offsettingAccount)))))
      fail('الحساب مرتبط بحركات أو إعدادات. لا يمكن حذفه أو تحويله.');
    if (defaults && companyAccounts.some(([key])=>defaults[key] && (blocked.has(defaults[key]) ||
        (defaults[key]===id && !companyAccountAllowed(key,next.find(row=>row.code===id))))))
      fail('الحساب مرتبط بحركات أو إعدادات. لا يمكن حذفه أو تحويله.');
    if (old.accountType!==account.accountType && data.events?.some(e=>e.postedCompanyAccounts &&
        companyAccounts.some(([key])=>e.postedCompanyAccounts[key]===id)))
      fail('الحساب مرتبط بحركات أو إعدادات. لا يمكن حذفه أو تحويله.');
  }
  const checkBank = !!old && (old.isGroup !== isGroup || old.cash !== cash);
  if (checkBank) checkUnused(data,id);
  return {account,checkBank};
}

// The professional account category is the sole owner of membership. Both
// edits go through the normal category validator in the same transaction.
export function accountCategoryChanges(data, account, category) {
  if (category === undefined) return [];
  const categories = data.professional.filter(r => r.kind === 'account-category' && !r.disabled && !r.deleted);
  const old = categories.find(r => r.accounts.includes(account.code));
  const next = categories.find(r => r.code === category);
  if (category !== '' && (!next || next.group && next.group !== account.group || account.isGroup))
    fail('راجع حسابات التصنيف ونوعها.');
  if (next === old) return [];
  return [old,next].filter(Boolean).map(({kind,code,version,accounts}) => ({
    kind,code,version,values:{accounts:code === category ?
      [...accounts,account.code] : accounts.filter(id => id !== account.code)},
  }));
}

export function checkBalanceSide(account, balance) {
  if ((account.balanceMustBe === 'Debit' && balance < 0) ||
      (account.balanceMustBe === 'Credit' && balance > 0))
    fail('الرصيد يخالف طبيعة الحساب {number}.',{number:account.number ?? account.code});
}

// The material posting account is separate from the offset the user can
// select on a periodic entry. A frozen ancestor also blocks every purchase.
export function checkPeriodicExpense(rows) {
  if (restrictedAccounts(rows).has(periodicExpense))
    fail('لا يمكن تغيير قيود حساب مجمّد أو معطّل. راجع الشجرة المحاسبية.');
}

// Restrictions apply to changes, never to replay. Comparing actual posted
// lines also covers automatic entries, reversals and backdated cost changes.
export function checkAccountPostings(ledger, previous) {
  for (const row of ledger.chartOfAccounts) checkBalanceSide(row,ledger.balances[row.code]);
  if (!ledger.chartOfAccounts.some(a => a.frozen || a.disabled)) return;
  const blocked = restrictedAccounts(ledger.chartOfAccounts);
  if (!blocked.size) return;
  const movements = report => report.journal.flatMap(entry => entry.lines
    .filter(line => blocked.has(line.account))
    .map(line => [entry.date,entry.ref,line.account,line.debit,line.credit]));
  if (JSON.stringify(movements(previous())) !== JSON.stringify(movements(ledger)))
    fail('لا يمكن تغيير قيود حساب مجمّد أو معطّل. راجع الشجرة المحاسبية.');
}
