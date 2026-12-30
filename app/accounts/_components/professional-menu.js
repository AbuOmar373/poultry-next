// Order follows the Accounts sidebar. Related tools share a view, with a
// distinct section for each task so copied links reopen the same panel.
export function professionalMenu(tr) {
  const link = (view, label, icon) => ({ view, label, icon });
  const section = (view, section, label) => ({ view, section, label });
  const group = (id, label, icon, links) => ({ id, label, icon, links });
  const main = [
    link('professional', tr('الصفحة الرئيسية'), 'home'),
    link('dashboard', tr('لوحة القيادة'), 'chart'),
    link('chart-of-accounts', tr('الشجرة المحاسبية'), 'tree'),
    link('sales-invoices', tr('فاتورة مبيعات'), 'sale'),
    link('purchase-invoices', tr('فاتورة شراء'), 'purchase'),
    link('payments', tr('تدوينات المدفوعات'), 'cash'),
    link('journal-entry', tr('القيود اليومية'), 'journal'),
  ];
  const groups = [
    group('reports', tr('تقارير'), 'table', [
      link('general-ledger', tr('دفتر الأستاذ العام')),
      link('trial-balance', tr('ميزان المراجعة')),
      link('party-trial-balance', tr('ميزان المراجعة للأطراف')),
      link('profit-and-loss', tr('الربح والخسارة')),
      link('balance-sheet', tr('المركز المالي')),
      link('cash-flow', tr('التدفق النقدي')),
      link('consolidated-report', tr('تقرير موحّد')),
      link('profitability', tr('تحليل الربحية')),
      link('receivables', tr('الذمم المدينة')),
      link('payables', tr('الذمم الدائنة')),
      link('customers', tr('كشوف حساب العملاء')),
      link('suppliers', tr('كشوف حساب الموردين')),
    ]),
    group('banking', tr('الخدمات المصرفية'), 'bank', [
      link('bank-feed', tr('الخدمات المصرفية')),
      link('bank-accounts', tr('حساب مصرفي')),
      link('bank-reconciliation', tr('التسوية البنكية')),
      link('cheque-register', tr('سجل الشيكات')),
      link('cheque-templates', tr('قوالب طباعة الشيكات')),
      link('bank-clearance-summary', tr('ملخص المطابقة البنكية')),
    ]),
    group('taxes', tr('الضرائب'), 'percent', [
      section('tax-templates', 'sales-tax-template', tr('قالب ضريبة المبيعات')),
      section('tax-templates', 'purchase-tax-template', tr('قالب ضريبة المشتريات')),
      section('tax-templates', 'item-tax-template', tr('قالب ضريبة الصنف')),
      section('tax-templates', 'tax-rule', tr('القاعدة الضريبية')),
      section('tax-templates', 'tax-withholding-category', tr('فئة الاستقطاع الضريبي')),
    ]),
    group('budgeting', tr('الميزانية'), 'calculator', [
      link('budgets', tr('ميزانية')),
      section('budget', 'cost-center-allocation', tr('توزيع مركز التكلفة')),
      section('budget', 'monthly-distribution', tr('التوزيع الشهري')),
      section('budget', 'budget-variance', tr('انحراف الميزانية')),
    ]),
    group('setup', tr('الإعدادات'), 'database', [
      section('settings', 'company', tr('الشركة')),
      section('settings', 'fiscal-year', tr('السنة المالية')),
      link('cost-centers', tr('دليل مراكز التكلفة')),
      section('settings', 'accounting-dimension', tr('البعد المحاسبي')),
      section('settings', 'account-category', tr('تصنيف الحساب')),
      link('custom-financial-statement', tr('نموذج تقرير مالي')),
      link('payment-modes', tr('طريقة الدفع')),
      link('payment-terms', tr('نموذج شروط الدفع')),
      link('exchange-rates', tr('تصريف العملات')),
      link('settings', tr('إعدادات الحسابات')),
      link('subscription-plans', tr('إعدادات الاشتراك')),
      section('settings', 'currency-exchange-settings', tr('إعدادات صرف العملات')),
    ]),
  ];
  return { main, groups };
}

// Retain old bookmarks for monthly targets and distribution templates.
export const professionalSections = new Map(professionalMenu(key => key).groups
  .flatMap(group => group.links.filter(link => link.section).map(link => [link.section, link.view])));
professionalSections.set('budget-plan','budget');

export function isProfessional(path) {
  const [address, query] = path.split('?');
  return address === '/accounts/budgets' || address === '/accounts/professional' || address === '/accounts/dashboard' || address === '/accounts/chart-of-accounts' ||
    new URLSearchParams(query).get('desk') === 'professional';
}

export function professionalSelection(path, tr) {
  const [address, query] = path.split('?');
  const view = address.split('/')[2];
  const section = new URLSearchParams(query).get('section') || undefined;
  const { main, groups } = professionalMenu(tr);
  const matches = link => view==='budget' && section==='budget-plan' ? link.view==='budgets' : link.view === view && link.section === section;
  const group = groups.find(group => group.links.some(matches));
  const current = (group?.links ?? main).find(matches);
  return { main, groups, group, current };
}
