// Route validation also runs on the server. Keep labels independent of browser editors.

export function linesMenu(tr) {
  return [tr('تعديلات الفواتير'), 'sale', { 'invoice-notes': tr('الإشعارات الدائنة والمدينة') }];
}

export function taxMenu(tr) {
  return [tr('الفوترة الإلكترونية السعودية'), 'sale', {
    'e-invoicing':tr('إعداد الفواتير والإشعارات الدائنة والمدينة'),
    'zatca-archive':tr('سجل الاعتماد والإبلاغ'),
  }];
}

export function feedMenu(tr) {
  return [tr('الربط البنكي المباشر'), 'wallet', {
    'bank-feed': tr('مزامنة الحركات البنكية ومطابقتها'),
  }];
}

export function fxMenu(tr) {
  return [tr('العملات وفروق الصرف'), 'wallet', {
    currencies: tr('حسابات العملات الأجنبية'),
    'exchange-rates': tr('أسعار الصرف'),
    'foreign-invoices': tr('الفواتير بالعملات الأجنبية'),
    'currency-ledger': tr('دفتر العملات'),
    'exchange-rate-revaluation': tr('إعادة تقييم العملات'),
  }];
}

export function collectionsMenu(tr) {
  return [tr('التحصيل والتسوية'), 'wallet', {
    'payment-reconciliation': tr('الدفعات المقدمة والمطابقة'),
    'process-payment-reconciliation': tr('المطابقة الجماعية للدفعات'),
    'unreconcile-payment': tr('فك ارتباط السندات'),
    'payment-request': tr('طلبات التحصيل'),
    'payment-order': tr('أوامر الدفع'),
    dunning: tr('مطالبات المتأخرات'),
    'invoice-discounting': tr('تمويل الفواتير'),
    'bank-guarantees': tr('الضمانات البنكية'),
    'tax-withholding': tr('الاستقطاع وتوريده'),
    'electronic-invoice-register': tr('سجل الفواتير الإلكترونية'),
  }];
}

export function creditMenu(tr) {
  return [tr('أرصدة الأطراف وكشوف الحساب'), 'wallet', {
    'customer-credit-balance': tr('الأرصدة الدائنة للعملاء'),
    'supplier-withholding-summary': tr('ملخص استقطاع الموردين الشهري'),
    'statement-of-accounts': tr('طباعة كشوف حساب الأطراف'),
  }];
}

export function auditMenu(tr) {
  return [tr('مراجعة القيود والأصول'), 'audit', {
    'day-book': tr('دفتر اليومية'),
    'voucher-wise-balance': tr('توازن القيود حسب المستند'),
    'asset-depreciation-ledger': tr('دفتر إهلاك الأصول'),
    'asset-depreciations-and-balances': tr('أرصدة الأصول وإهلاكها'),
  }];
}

export function setupMenu(tr) {
  return [tr('التعريفات والقوالب'), 'settings', {
    'cost-centers':tr('مراكز التكلفة'), 'finance-books':tr('الدفاتر المالية'),
    'journal-templates':tr('قوالب القيود'), 'custom-financial-statement':tr('القوائم المالية المخصصة'),
    'payment-terms':tr('شروط السداد'), 'payment-modes':tr('طرق الدفع'),
    'tax-templates':tr('قوالب الضرائب والاستقطاع'), 'dunning-types':tr('أنواع المطالبات'),
  }];
}

export function performanceMenu(tr) {
  return [tr('تحليل التحصيل والربح'), 'chart', {
    'receivables-summary': tr('ملخص أعمار ذمم العملاء'),
    'payables-summary': tr('ملخص أعمار ذمم الموردين'),
    'payment-period': tr('مدة السداد من تاريخ الفاتورة'),
    'sales-payment-summary': tr('ملخص تحصيل المبيعات'),
    'gross-net-profit': tr('مجمل الربح وصافي النتيجة'),
  }];
}

export function accrualsMenu(tr) {
  return [tr('العقود والاشتراكات'), 'calendar', {
    'deferred-accounting': tr('الإيرادات المؤجلة والمصروفات المقدمة'),
    'recognition-schedule': tr('جدول إثبات العقود'),
    'subscription-plans': tr('خطط الاشتراك الدوري'),
    subscriptions: tr('اشتراكات العملاء والموردين'),
    'subscription-schedule': tr('دورات القبض والصرف'),
  }];
}

export function sharesMenu(tr) {
  return [tr('إدارة الأسهم'), 'user', {
    shareholders: tr('المساهمون'),
    'share-types': tr('أنواع الأسهم'),
    'share-transfer': tr('إصدار الأسهم ونقلها واستردادها'),
    'share-ledger': tr('دفتر حركة الأسهم'),
    'share-balance': tr('أرصدة الأسهم والملكية'),
  }];
}

export function bankingMenu(tr) {
  return [tr('الخدمات المصرفية والشيكات'), 'wallet', {
    'bank-profiles': tr('بيانات الحسابات المصرفية'),
    'cheque-templates': tr('قوالب طباعة الشيكات'),
    'cheque-register': tr('سجل الشيكات الصادرة'),
    'bank-clearance-summary': tr('ملخص المطابقة البنكية'),
  }];
}

export function consolidationMenu(tr) {
  return [tr('تجميع المزارع'), 'chart', {
    'consolidated-trial-balance': tr('ميزان المراجعة المجمّع'),
    'consolidated-report': tr('القوائم المالية المجمّعة'),
    'consolidated-receivables': tr('أعمار ذمم العملاء المجمّعة'),
    'consolidated-payables': tr('أعمار ذمم الموردين والأجور المجمّعة'),
  }];
}

export function importsMenu(tr) {
  return [tr('استيراد الدليل والذمم'), 'upload', {
    'chart-import': tr('استيراد دليل الحسابات'),
    'opening-invoice-tool': tr('استيراد الفواتير الافتتاحية'),
  }];
}

const menus = [
  linesMenu, taxMenu, feedMenu, fxMenu, collectionsMenu, creditMenu, auditMenu,
  setupMenu, performanceMenu, accrualsMenu, sharesMenu, bankingMenu, consolidationMenu, importsMenu,
];
export const extensionMenus = tr => menus.map(menu => menu(tr));
