import { reportTitles } from './reports.js';
import { stockURL } from '../../../public/stock-routes.js';

export function stockMenu(tr, finance) {
  const report = reportTitles(tr);
  const section = (id,label,icon,entries) => ({
    id,label,icon,links:entries.filter(Boolean).map(([view,title,symbol]) =>
      ({view,label:title ?? report[view],icon:symbol})),
  });
  return [
    section('main',tr('العمليات'), 'stock', [
      ['',tr('الصفحة الرئيسية'),'home'], ['dashboard',tr('لوحة القيادة'),'chart'],
      ['item',tr('الأصناف'),'stock'], ['warehouse',tr('المستودعات'),'barn'],
      ['material-request',tr('طلب مواد'),'daily'], ['stock-entry',tr('قيد مخزون'),'convert'],
      ['stock-reconciliation',tr('جرد المخزون'),'calculator'],
      finance && ['purchase-order',tr('أوامر الشراء'),'purchase'], finance && ['sales-order',tr('أوامر البيع'),'sale'],
      ['purchase-receipt',tr('استلام المشتريات'),'purchase'], ['delivery-note',tr('إشعار التسليم'),'sale'],
      finance && ['approvals',tr('موافقات المخزون'),'check'],
      finance && ['work-order',tr('أوامر التصنيع'),'convert'],
      finance && ['workstation',tr('محطات التشغيل'),'settings'],
      finance && ['employee',tr('سجلات الموظفين'),'user'],
      finance && ['payroll',tr('تكامل الرواتب'),'wallet'],
      finance && ['job-card',tr('بطاقات العمل'),'list'],
      finance && ['subcontracting-order',tr('أوامر التعاقد من الباطن'),'purchase'],
      finance && ['subcontract-purchase',tr('أوامر شراء خدمات التعاقد'),'purchase'],
    ]),
    section('reports',tr('تقارير'),'table',[
      ['stock-ledger'],['stock-balance'],['stock-projected-qty'],['stock-ageing'],['stock-analytics'],
      ['warehouse-balance'],['item-shortage'],['warehouse-capacity',tr('سعة المستودعات')],
      ['warehouse-item-age',tr('رصيد وعمر وقيمة الصنف حسب المستودع')],
      ['total-stock-summary',tr('إجمالي المخزون')],
      ['stock-summary',tr('ملخص المخزون')],
      ['item-balance-simple',tr('رصيد الأصناف المبسّط')],
      ['recommended-reorder',tr('حد إعادة الطلب المقترح')],
      ['reserved-stock',tr('المخزون المحجوز')],
      ['product-bundle-balance',tr('رصيد حزم المنتجات')],
    ]),
    section('movement',tr('تقارير الحركة'),'convert',[
      ['transfer-requests',tr('الأصناف المطلوب نقلها')],
      ['items-to-request',tr('أصناف مطلوبة للشراء')],
      finance && ['unquoted-requests',tr('طلبات بلا عروض مورّدين')],
      ['delayed-items',tr('الأصناف المتأخرة')],
      ['purchase-trends'],['delivery-trends'],['consumption'],['delayed-orders',tr('الطلبات المتأخرة')],
      finance && ['landed-cost'], finance && ['cogs-by-group'],
    ]),
    section('items',tr('تقارير الأصناف'),'stock',[
      finance && ['item-prices',tr('أسعار الأصناف')],
      finance && ['item-price-stock',tr('الأسعار والأرصدة')],
      finance && ['price-list-rates',tr('أسعار القوائم حسب الصنف')],
      ['item-where-used',tr('استخدامات الصنف')],
      ['bom-search',tr('البحث في قوائم المواد')],
      ['product-bundle',tr('حزم المنتجات')],
    ]),
    finance && section('audit',tr('تدقيق المخزون'),'audit',[
      ['stock-audit'],
      ['cancelled-vouchers',tr('قيود المخزون للمستندات الملغاة')],
      ['stock-valuation-comparison',tr('مقارنة تقييم المخزون')],
      ['ledger-variance',tr('فروق دفتر المخزون')],
      ['ledger-invariants',tr('فحص اتساق دفتر المخزون')],
      ['balance-errors',tr('أخطاء الرصيد بعد الحركة')],
      ['value-errors',tr('أخطاء قيمة المخزون')],
      ['serial-valuation',tr('فروق تقييم الأرقام التسلسلية')],
      ['bundle-errors',tr('أخطاء حزم التسلسل والدفعات')],
      ['fifo-comparison',tr('مقارنة طابور الوارد أولًا بالرصيد')],
      ['batch-comparison',tr('مقارنة المخزون بالدفعات')],
      ['serial-comparison',tr('مقارنة المخزون بالأرقام التسلسلية')],
      ['negative-batches',tr('أرصدة الدفعات السالبة')],
    ]),
    section('tools',tr('أدوات'),'settings',[
      ['pick-list',tr('قائمة الانتقاء')],
      finance && ['landed-cost-voucher',tr('سند تكلفة الوصول')],
      finance && ['stock-closing-entry',tr('قيد إقفال المخزون')],
      finance && ['repost-item-valuation',tr('إعادة ترحيل تقييم الصنف')],
      finance && ['stock-reposting-settings',tr('إعدادات إعادة الترحيل')],
      ['quality-inspection',tr('فحص الجودة')], finance && ['packing-slip',tr('قائمة التعبئة')],
      ['stock-reservation',tr('حجز المخزون')], ['quick-stock-balance'],
      ['putaway-rule',tr('قواعد التخزين')],
      finance && ['shipment',tr('الشحنات')],finance && ['delivery-trip',tr('رحلات التسليم')],
    ]),
    section('trace',tr('الأرقام التسلسلية والدفعات'),'box',[
      ['serial-no',tr('الأرقام التسلسلية')],['batch',tr('الدفعات المخزنية')],
      ['serial-and-batch-bundle',tr('حزمة التسلسل والدفعة')],
      ['traceability',tr('تتبّع الحركات')],['batch-expiry',tr('صلاحية الدفعات')],
      ['stock-trace-balance',tr('مطابقة أرصدة التتبع')],
      ['serial-batch-balance',tr('رصيد كل دفعة ورقم تسلسلي')],
      ['batch-split-tree',tr('شجرة تقسيم الدفعات')],
      ['serial-batch-summary',tr('ملخص التسلسل والدفعات')],
      ['serial-status',tr('حالة الأرقام التسلسلية')],
      ['serial-ledger',tr('دفتر الأرقام التسلسلية')],
      ['serial-warranty',tr('انتهاء ضمان الأرقام التسلسلية')],
      ['serial-service',tr('انتهاء عقود الخدمة')],
      ['batch-history',tr('سجل أرصدة الدفعات')],
      ['available-batches',tr('الدفعات المتاحة')],
      ['available-serials',tr('الأرقام التسلسلية المتاحة')],
    ]),
    section('setup',tr('الإعدادات'),'database',[
      finance && ['custom-fields',tr('تخصيص النماذج'),'settings'],
      finance && ['/item-groups',tr('مجموعات الأصناف')],finance && ['item-attribute',tr('خصائص الأصناف')],
      finance && ['brand',tr('العلامات التجارية')],finance && ['item-variants',tr('متغيرات الأصناف')],
      ['item-alternative',tr('بدائل الأصناف')],
      finance && ['/units',tr('وحدات القياس')],finance && ['/unit-categories',tr('فئات وحدات القياس')],
      finance && ['/unit-conversions',tr('معاملات التحويل')], ['warehouse-type',tr('أنواع المستودعات')],
      ['reorder',tr('إعادة الطلب')],finance && ['stock-dimension',tr('أبعاد المخزون')],
      finance && ['dimension-valuation',tr('تقييم المخزون حسب الأبعاد'),'chart'],
      ['stock-settings',tr('إعدادات المخزون')],
      finance && ['manufacturer',tr('الشركات المصنّعة')],
      finance && ['item-standard-cost',tr('التكلفة المعيارية للصنف')],
      finance && ['item-manufacturer',tr('مصنّعو الأصناف')],
      finance && ['customs-tariff-number',tr('أرقام التعرفة الجمركية')],
      finance && ['stock-entry-type',tr('أنواع قيود المخزون')],
      finance && ['quality-inspection-parameter',tr('معايير فحص الجودة')],
      finance && ['quality-inspection-template',tr('قوالب فحص الجودة')],
      finance && ['shipping-rule',tr('قواعد الشحن')],
      finance && ['shipment-parcel-template',tr('قوالب طرود الشحن')],
      finance && ['delivery-settings',tr('إعدادات التسليم')],
      finance && ['item-variant-settings',tr('إعدادات متغيرات الأصناف')],
    ]),
  ].filter(Boolean);
}

export function stockNavigation(ui) {
  const { E, I } = ui.format;
  const { tr } = ui.i18n;
  const { withPeriod } = ui.routing;
  const { finance, wh } = ui.permissions;
  const sections = () => stockMenu(tr,finance());
  const links = () => sections().flatMap(s=>s.links);
  const active = () => ui.model.stockPath.split('?')[0].split('/')[2] ?? '';
  const allowed = path => wh() && links().some(row=>stockURL(row.view) === path.split('?')[0]);
  function modules() {
    const accounts = ui.model.page === 'accounts';
    const tab = (account, label, icon) =>
      `<a class="${account === accounts ? 'selected' : ''}" href="${E(withPeriod(account ? '/accounts/professional' : '/stock'))}"
        data-action="${account ? 'nav' : 'stock-link'}" data-value="${account ? 'professional' : 'stock'}"
        aria-label="${E(label)}" ${account===accounts?'aria-current="true"':''}>${I(icon)}<span>${E(label)}</span></a>`;
    return `<nav class="pro-modules" aria-label="${E(tr('متقدم'))}">${finance()?tab(true,tr('المحاسبة'),'wallet'):''}${tab(false,tr('المخازن'),'stock')}</nav>`;
  }
  function navigation() {
    const [main,...groups] = sections();
    const view = active();
    const link = item => {
      const master = item.view.startsWith('/');
      const href = withPeriod(master ? item.view : stockURL(item.view));
      const action = master ? `data-action="nav" data-value="${item.view.slice(1)}"` : 'data-action="stock-link"';
      return `<a href="${E(href)}" ${action} aria-label="${E(item.label)}" ${item.view===view?'class="active" aria-current="page"':''}>
        ${item.icon?I(item.icon):''}<span>${E(item.label)}</span></a>`;
    };
    const nested = groups.map(group=>`<details class="acc-nav-group" data-group="stock-${group.id}" ${group.links.some(i=>i.view===view)?'open':''}>
      <summary aria-label="${E(group.label)}">${I(group.icon)}<span>${E(group.label)}</span>${I('arrow')}</summary>
      <div>${group.links.map(link).join('')}</div></details>`).join('');
    const back = E(tr('العودة للنظام العادي'));
    return {title:links().find(i=>i.view===view)?.label, html:`<nav class="nav professional-nav stock-nav" aria-label="${E(tr('المخازن'))}">
      ${main.links.map(link).join('')}${nested}
      <a class="acc-nav-back" href="${E(withPeriod('/'))}" data-action="nav" data-value="dashboard" aria-label="${back}">${I('back')}<span>${back}</span></a></nav>`};
  }
  const search = () => wh() ? links().filter(l=>l.view && !l.view.startsWith('/'))
    .map(l=>({page:'stock',code:l.view,label:l.label,icon:l.icon || 'stock',group:tr('المخازن')})) : [];
  return {active,allowed,modules,navigation,search,sections};
}
