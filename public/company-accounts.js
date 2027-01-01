import { restrictedAccounts } from './account-types.js';

// Stored keys match Company. The same rules drive the editor and validation.
// Early charts have no accountType metadata on the original control accounts.
export function companyAccountLabels(tr) {
  return [
    ['defaultBankAccount',tr('الحساب البنكي الافتراضي'),'accounts','asset','Bank'],
    ['defaultCashAccount',tr('حساب الصندوق الافتراضي'),'accounts','asset','Cash'],
    ['defaultReceivableAccount',tr('حساب العملاء الافتراضي'),'accounts','asset','Receivable'],
    ['defaultPayableAccount',tr('حساب الموردين الافتراضي'),'accounts','liability','Payable'],
    ['writeOffAccount',tr('حساب الشطب'),'accounts','expense'],
    ['bankChargesAccount',tr('حساب الرسوم البنكية'),'accounts','expense'],
    ['unrealizedProfitLossAccount',tr('الأرباح والخسائر غير المحققة'),'accounts','asset liability'],
    ['defaultExpenseAccount',tr('حساب المصروفات الافتراضي'),'accounts','expense'],
    ['defaultIncomeAccount',tr('حساب الإيرادات الافتراضي'),'accounts','income'],
    ['defaultDiscountAccount',tr('حساب الخصم الافتراضي'),'accounts','expense income'],
    ['exchangeGainLossAccount',tr('أرباح وخسائر الصرف'),'exchange','expense income'],
    ['exchangeGainAccount',tr('أرباح الصرف'),'exchange','expense income'],
    ['exchangeLossAccount',tr('خسائر الصرف'),'exchange','expense income'],
    ['unrealizedExchangeGainLossAccount',tr('فروق الصرف غير المحققة'),'exchange','expense income equity liability'],
    ['roundOffAccount',tr('حساب التقريب'),'round','expense income'],
    ['roundOffForOpening',tr('تقريب الأرصدة الافتتاحية'),'round','liability','Round Off for Opening'],
    ['defaultDeferredRevenueAccount',tr('حساب الإيرادات المؤجلة'),'deferred','liability'],
    ['defaultDeferredExpenseAccount',tr('حساب المصروفات المؤجلة'),'deferred','asset'],
    ['defaultAdvanceReceivedAccount',tr('دفعات مقدمة من العملاء'),'advances','liability','Receivable'],
    ['defaultAdvancePaidAccount',tr('دفعات مقدمة للموردين'),'advances','asset','Payable'],
    ['accumulatedDepreciationAccount',tr('مجمع إهلاك الأصول'),'assets','asset','Accumulated Depreciation'],
    ['depreciationExpenseAccount',tr('حساب مصروف الإهلاك'),'assets','expense','Depreciation'],
    ['disposalAccount',tr('حساب استبعاد الأصول'),'assets','expense income'],
    ['capitalWorkInProgressAccount',tr('مشروعات تحت التنفيذ'),'assets','asset','Capital Work in Progress'],
    ['assetReceivedButNotBilled',tr('أصول مستلمة دون فاتورة'),'assets','liability','Asset Received But Not Billed'],
    ['purchaseExpenseAccount',tr('حساب مصروفات الشراء'),'purchase','expense'],
    ['serviceExpenseAccount',tr('حساب مصروفات الخدمات'),'purchase','expense'],
    ['purchaseExpenseContraAccount',tr('الحساب المقابل لمصروفات الشراء'),'purchase','expense'],
    ['expensesAddedToStockAccount',tr('مصروفات مضافة إلى المخزون'),'purchase','expense'],
    ['expensesAddedToStockContraAccount',tr('الحساب المقابل للمصروفات المضافة إلى المخزون'),'purchase','expense'],
    ['defaultInventoryAccount',tr('حساب المخزون الافتراضي'),'stock','asset','Stock'],
    ['stockAdjustmentAccount',tr('حساب تسوية المخزون'),'stock','expense','Stock Adjustment'],
    ['defaultPurchasePriceVarianceAccount',tr('حساب فروق أسعار الشراء'),'stock','expense income'],
    ['defaultManufacturingVarianceAccount',tr('حساب فروق التصنيع'),'stock','expense income'],
    ['stockReceivedButNotBilled',tr('مخزون مستلم دون فاتورة'),'stock','liability','Stock Received But Not Billed'],
    ['stockDeliveredButNotBilled',tr('مخزون مسلّم دون فاتورة'),'stock','asset','Stock Delivered But Not Billed'],
    ['defaultProvisionalAccount',tr('الحساب المؤقت الافتراضي'),'stock','asset liability'],
    ['defaultOperatingCostAccount',tr('حساب تكلفة التشغيل'),'stock','expense'],
  ];
}
export const companyAccounts=companyAccountLabels(String);
const definitions=new Map(companyAccounts.map(field=>[field[0],field]));
const originalTypes={
  GRNI:'Stock Received But Not Billed',SDNB:'Stock Delivered But Not Billed',
  '111':'Bank','112':'Receivable','211':'Payable','139':'Accumulated Depreciation','516':'Depreciation',
  '130':'Capital Work in Progress','515':'Stock Adjustment','121':'Stock','122':'Stock','123':'Stock',
  '124':'Stock','125':'Stock',AD1:'Payable',AD2:'Receivable',
};

export function companyAccountAllowed(key,account) {
  const rule=definitions.get(key);
  if (!rule || !account || account.isGroup || account.frozen || account.disabled) return false;
  const {accountType,group,cash,code,builtIn}=account;
  if (!rule[3].split(' ').includes(group)) return false;
  // FX controls are reconciled independently from the operating ledger.
  if (/^FX[2-5]$/.test(code) && (rule[2]!=='exchange' ||
      (key==='unrealizedExchangeGainLossAccount')!==['FX4','FX5'].includes(code))) return false;
  if (key==='unrealizedExchangeGainLossAccount' && ['Receivable','Payable','Tax'].includes(accountType)) return false;
  if (key==='unrealizedExchangeGainLossAccount' && builtIn && !['income','expense'].includes(group)) return false;
  if (account.manual===false && ['writeOffAccount','bankChargesAccount','disposalAccount'].includes(key)) return false;
  if (!!cash!==['Cash','Bank'].includes(rule[4])) return false;
  if (rule[4] && rule[4] !== (accountType || originalTypes[code])) return false;
  // Other built-in subledgers (wages, flock assets, tax etc.) cannot be
  // reclassified as control accounts by changing their visible type.
  if (builtIn && rule[4] && !cash && originalTypes[code]!==rule[4]) return false;
  if (rule[2]==='deferred' && ['Payable','Receivable','Accumulated Depreciation','Capital Work in Progress','Stock'].includes(accountType)) return false;
  if (key==='defaultDeferredRevenueAccount' && builtIn && code!=='AC2') return false;
  if (key==='defaultDeferredExpenseAccount' && builtIn && code!=='AC1') return false;
  return true;
}

export function companyAccountOptions(state,key) {
  const rows=state.chartOfAccounts ?? [];
  const blocked=restrictedAccounts(rows);
  return rows.filter(row=>!blocked.has(row.code) && companyAccountAllowed(key,row))
    .map(row=>[row.code,(row.number || row.code)+' · '+row.name]);
}

// Advances have a separate control from invoices. Include previous company
// defaults so a change never hides an outstanding advance from statements.
export function advanceControls(state,payable) {
  const side=payable?'ap':'ar';
  const ids=new Set([payable?'AD1':'AD2']);
  for (const row of state.collections?.advances ?? [])
    if (row.side===side && row.advanceAccount) ids.add(row.advanceAccount);
  return ids;
}
