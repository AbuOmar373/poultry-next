import { extensionMenus } from './extension-menus.js';
export { professionalSections } from './professional-menu.js';

// Keep the server route allowlist, quick search and the workspace in sync.
export function accountingMenu(tr) {
  return [
    [tr('القوائم المالية'), 'chart', {
      'profit-and-loss': tr('الأرباح والخسائر'),
      'balance-sheet': tr('المركز المالي'),
      'cash-flow': tr('التدفقات النقدية'),
      'trial-balance': tr('ميزان المراجعة'),
      'general-ledger': tr('دفتر الأستاذ العام'),
      'financial-ratios': tr('النسب المالية'),
      comparison: tr('مقارنة الفترات'),
    }],
    [tr('الفوترة والمدفوعات'), 'sale', {
      'sales-invoices': tr('فواتير المبيعات'),
      'purchase-invoices': tr('فواتير المشتريات'),
      expenses: tr('المصروفات المستحقة'),
      'cost-items': tr('بنود التكلفة'),
      payments: tr('سندات القبض والصرف'),
      'tax-register': tr('سجل ضريبة القيمة المضافة'),
    }],
    [tr('الذمم المدينة والدائنة'), 'user', {
      receivables: tr('الذمم المدينة وأعمار الديون'),
      payables: tr('الذمم الدائنة وأعمار الديون'),
      customers: tr('كشوف حساب العملاء'),
      suppliers: tr('كشوف حساب الموردين'),
      'party-trial-balance': tr('ميزان المراجعة للأطراف'),
    }],
    [tr('الدفاتر والإقفال'), 'audit', {
      'chart-of-accounts': tr('دليل الحسابات'),
      'journal-entry': tr('قيود اليومية'),
      'opening-balances': tr('الأرصدة الافتتاحية'),
      'ledger-health': tr('فحص تطابق الأرصدة'),
      'period-closing': tr('إقفال الشهر'),
      settings: tr('إعدادات المحاسبة'),
    }],
    [tr('البنوك والنقدية'), 'wallet', {
      'bank-accounts': tr('الحسابات البنكية والصناديق'),
      'bank-transactions': tr('حركة البنك والصندوق'),
      'bank-reconciliation': tr('التسوية البنكية'),
      'owner-equity': tr('تمويل المالك ومسحوباته'),
    }],
    [tr('الموازنات والربحية'), 'calculator', {
      budgets: tr('ميزانية'),
      budget: tr('الموازنة والانحرافات'),
      profitability: tr('تحليل ربحية القطعان'),
      'item-sales': tr('المبيعات حسب الصنف'),
      'item-purchases': tr('المشتريات حسب الصنف'),
      'invoice-trends': tr('اتجاهات الفواتير'),
    }],
    ...extensionMenus(tr),
  ];
}

export const reportViews = new Set(accountingMenu(key => key).flatMap(([, , items]) => Object.keys(items)));
export const accountingViews = new Set(['professional', 'dashboard', ...reportViews]);
