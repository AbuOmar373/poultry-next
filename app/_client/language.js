import { extensionTypes } from '../accounts/_components/index.js';

export function createI18n(ui) {
  const { model } = ui;

  const languages = { ar: 'العربية', en: 'English', hi: 'हिन्दी' };
  let messages;
  const tr = (key, params, currency = model.state?.baseCurrency) => {
    let text = model.language === 'ar' ? key : (messages?.[key]?.[model.language === 'en' ? 0 : 1] ?? key);
    // Localize the ledger unit in translation templates only. Never replace
    // currency codes in interpolated data, including foreign SAR transactions.
    if (currency && currency !== 'SAR' && /ريال|ر\.س/.test(key)) {
      text = text.replace(/بالريال(?: السعودي)?/g, 'بعملة ' + currency)
        .replace(/(?:ال)?ريال(?: سعودي| السعودي)?|ر\.س|(?:Saudi )?riyals?|\bSAR\b|(?:सऊदी )?रियाल/gi, currency);
    }
    return params ? text.replace(/\{(\w+)\}/g, (_, name) => params[name]) : text;
  };
  const locale = () => ({ ar: 'ar-SA-u-ca-gregory-nu-latn', en: 'en-GB', hi: 'hi-IN' })[model.language];
  async function loadMessages(target) {
    if (target === 'ar' || messages) return;
    const files = await Promise.all(
      ['main', 'reports', 'forms', 'units', 'accounting'].map(async (name) => {
        const url = new URL('i18n/' + name + '.json' + ui.entry.search, ui.entry);
        const r = await fetch(url, { signal: ui.signal });
        if (!r.ok) throw Error('Dictionary unavailable');
        return r.json();
      }),
    );
    messages = Object.assign({}, ...files);
  }
  function languageOptions(selected) {
    return Object.entries(languages)
      .map(
        ([code, name]) =>
          `<option value="${code}" lang="${code}" dir="${code === 'ar' ? 'rtl' : 'ltr'}" ${code === selected ? 'selected' : ''}>${name}</option>`,
      )
      .join('');
  }
  function languagePicker() {
    return `<label class="language-picker">
 <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>
 <select id="language" aria-label="${tr('اللغة')}" class="select-top">${languageOptions(model.language)}</select></label>`;
  }
  const entryLanguage = () => tr('لغة الإدخال') + ' · ' + languages[model.language];
  const translationHint = () =>
    tr('يُحدّث تعديل النص الأصلي الترجمات الآلية فقط. تحفظ التصحيحات اليدوية للغة المختارة.');
  function originLabel(origin) {
    if (origin === 'source') return tr('نص أصلي');
    if (origin === 'auto') return tr('ترجمة آلية قابلة للتعديل');
    if (origin === 'manual') return tr('نص محفوظ يدويًا');
    return '';
  }

  function rememberLanguage(target) {
    setLanguage(target);
    document.cookie = 'farmLanguage=' + model.language + '; Path=/; Max-Age=31536000; SameSite=Lax';
  }

  function setLanguage(next) {
    model.language = next;
    document.documentElement.lang = model.language;
    document.documentElement.dir = model.language === 'ar' ? 'rtl' : 'ltr';
    document.title = tr('بيّاض') + ' | ' + tr('إدارة وتكاليف المزرعة');
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', tr('إدارة مزارع الدجاج البياض ومتابعة الإنتاج والتكاليف'));
    model.TYPE = {
      ...extensionTypes(tr),
      journal: tr('قيد يومية'),
      reverse_journal: tr('عكس قيد يومية'),
      clearance: tr('مطابقة بنكية'),
      return_item: tr('مرتجع صنف'),
      capital: tr('تمويل المالك'),
      draw: tr('مسحوبات المالك'),
      asset: tr('شراء أصل / إنشاء'),
      asset_edit: tr('تعديل أصل'),
      asset_add: tr('تكلفة إنشاء إضافية'),
      asset_ready: tr('اعتماد أصل جاهز'),
      flock: tr('استلام قطيع'),
      ready: tr('بدء الإنتاج'),
      mortality: tr('نفوق في التربية'),
      daily: tr('إنتاج يومي ونفوق'),
      purchase: tr('شراء مواد'),
      consume: tr('استهلاك فعلي'),
      transfer: tr('نقل مخزني'),
      waste: tr('تلف مواد'),
      stock_issue: tr('صرف مواد'),
      stock_receipt: tr('استلام مواد'),
      adjust: tr('جرد مادة'),
      egg_waste: tr('تلف بيض مخزن'),
      expense: tr('استحقاق مصروف'),
      sale: tr('فاتورة بيع'),
      dispose: tr('استبعاد كامل القطيع'),
      pay: tr('سداد مستحق'),
      receive: tr('قبض فاتورة'),
      open_cash: tr('افتتاح النقدية'),
      open_stock: tr('افتتاح مادة'),
      open_flock: tr('افتتاح قطيع'),
      open_egg: tr('افتتاح بيض'),
      open_asset: tr('افتتاح أصل'),
      open_due: tr('افتتاح ذمة'),
    };
    model.COST = {
      feed: tr('الأعلاف'),
      medicine: tr('الأدوية'),
      packing: tr('التعبئة'),
      other: tr('مواد أخرى'),
      wages: tr('الأجور'),
      services: tr('الخدمات'),
      depreciation: tr('إهلاك الأصول'),
      flockLoad: tr('تحميل تهيئة القطيع'),
      chicks: tr('شراء الصيصان ونقلها'),
      opening: tr('رصيد تربية افتتاحي'),
    };
    model.GROUP = { feed: tr('أعلاف'), medicine: tr('أدوية'), packing: tr('تعبئة'), other: tr('مواد أخرى') };
    model.ROLE = {
      owner: tr('مالك / مدير'),
      accountant: tr('محاسب'),
      warehouse: tr('أمين مستودع'),
      worker: tr('عامل حظيرة'),
    };
    model.navigation = [
      ['dashboard', tr('لوحة التحكم'), 'dashboard'],
      ['assets', tr('الحظائر والأصول'), 'barn'],
      ['flocks', tr('القطعان'), 'bird'],
      ['inventory', tr('المشتريات والمخزون'), 'stock'],
      ['items', tr('الأصناف'), 'box'],
      ['item-groups', tr('مجموعات الأصناف'), 'tree'],
      ['units', tr('وحدات القياس'), 'ruler'],
      ['unit-categories', tr('فئات وحدات القياس'), 'categories'],
      ['unit-conversions', tr('معاملات التحويل'), 'convert'],
      ['daily', tr('الإنتاج اليومي'), 'daily'],
      ['sales', tr('المبيعات'), 'sale'],
      ['stock', tr('المخازن'), 'stock'],
      ['accounts', tr('المحاسبة'), 'wallet'],
      ['reports', tr('التقارير والإقفال'), 'chart'],
      ['audit', tr('السجل والتدقيق'), 'audit'],
      ['subscription', tr('اشتراك المزرعة'), 'calendar'],
      ['settings', tr('الإعدادات'), 'settings'],
    ];
  }

  return {
    locale, tr, loadMessages, rememberLanguage, languagePicker, setLanguage, languages,
    originLabel, entryLanguage, translationHint, languageOptions,
  };
}
