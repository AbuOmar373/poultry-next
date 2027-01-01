import {customTargets} from '../../../public/stock-custom-fields.js';
import {tradeTargets} from '../../../public/stock-field-access.js';
import {stockForms,stockChildName} from '../../../public/stock-form-catalog.js';
import {matchesSearch} from '../../../public/search-text.js';

const commercial=new Set(tradeTargets);
export function targetLabels(tr) {
  const titles={
    'Sales Order':tr('أمر بيع'),
    'Delivery Note':tr('إشعار تسليم'),
    'Sales Invoice':tr('فاتورة بيع'),
    'Purchase Order':tr('أمر شراء'),
    'Purchase Receipt':tr('إشعار استلام'),
    'Purchase Invoice':tr('فاتورة شراء'),
    'Batch':tr('الدفعة المخزنية'),
    'Bin':tr('رصيد الصنف بالمستودع'),
    'Company Restriction':tr('قيد الشركة'),
    'Customs Tariff Number':tr('رقم التعرفة الجمركية'),
    'Delivery Settings':tr('إعدادات التسليم'),
    'Delivery Trip':tr('رحلة التسليم'),
    'Inventory Dimension':tr('بُعد المخزون'),
    'Item':tr('الصنف'),
    'Item Alternative':tr('بديل الصنف'),
    'Item Attribute':tr('خاصية الصنف'),
    'Item Barcode':tr('باركود الصنف'),
    'Item Customer Detail':tr('بيانات العميل للصنف'),
    'Item Default':tr('إعدادات الصنف الافتراضية'),
    'Item Lead Time':tr('مهلة توريد الصنف'),
    'Item Manufacturer':tr('مصنّع الصنف'),
    'Item Price':tr('سعر الصنف'),
    'Item Reorder':tr('إعادة طلب الصنف'),
    'Item Standard Cost':tr('التكلفة المعيارية للصنف'),
    'Item Supplier':tr('مورد الصنف'),
    'Item Tax':tr('ضريبة الصنف'),
    'Item Variant':tr('متغيّر الصنف'),
    'Item Variant Attribute':tr('خاصية متغيّر الصنف'),
    'Item Variant Settings':tr('إعدادات متغيرات الأصناف'),
    'Item Website Specification':tr('مواصفات الصنف على الموقع'),
    'Landed Cost Purchase Receipt':tr('استلام مشتريات تكلفة الوصول'),
    'Landed Cost Taxes and Charges':tr('ضرائب ورسوم تكلفة الوصول'),
    'Landed Cost Vendor Invoice':tr('فاتورة مورد تكلفة الوصول'),
    'Landed Cost Voucher':tr('سند تكلفة الوصول'),
    'Manufacturer':tr('الشركة المصنّعة'),
    'Material Request':tr('طلب مواد'),
    'Packed Item':tr('الصنف المعبأ'),
    'Packing Slip':tr('قائمة التعبئة'),
    'Pick List':tr('قائمة الانتقاء'),
    'Price List':tr('قائمة الأسعار'),
    'Putaway Rule':tr('قاعدة التخزين'),
    'Quality Inspection':tr('فحص الجودة'),
    'Quality Inspection Parameter':tr('معيار فحص الجودة'),
    'Quality Inspection Parameter Group':tr('مجموعة معايير فحص الجودة'),
    'Quality Inspection Template':tr('قالب فحص الجودة'),
    'Quick Stock Balance':tr('رصيد المخزون السريع'),
    'Repost Item Valuation':tr('إعادة ترحيل تقييم الصنف'),
    'Serial and Batch Bundle':tr('حزمة التسلسل والدفعة'),
    'Serial No':tr('الرقم التسلسلي'),
    'Shipment':tr('الشحنة'),
    'Shipment Delivery Note':tr('إشعار تسليم الشحنة'),
    'Shipment Parcel Template':tr('قالب طرد الشحنة'),
    'Stock Closing Balance':tr('رصيد إقفال المخزون'),
    'Stock Closing Entry':tr('قيد إقفال المخزون'),
    'Stock Entry':tr('قيد مخزون'),
    'Stock Entry Type':tr('نوع قيد المخزون'),
    'Stock Ledger Entry':tr('قيد دفتر المخزون'),
    'Stock Reconciliation':tr('جرد المخزون'),
    'Stock Reposting Settings':tr('إعدادات إعادة الترحيل'),
    'Stock Reservation Entry':tr('قيد حجز المخزون'),
    'Stock Settings':tr('إعدادات المخزون'),
    'UOM Category':tr('فئة وحدة القياس'),
    'UOM Conversion Detail':tr('تفاصيل تحويل الوحدة'),
    'Warehouse':tr('المستودع'),
    'Warehouse Type':tr('نوع المستودع'),
    'Brand':tr('العلامة التجارية'),
    'UOM':tr('وحدة القياس'),
    'Item Group':tr('مجموعة الأصناف'),
    'Product Bundle':tr('حزمة المنتجات'),
    'Subcontracting Order':tr('أمر تعاقد من الباطن'),
    'Supplier Quotation':tr('عرض سعر المورد'),
    'Work Order':tr('أمر تصنيع'),
    'Workstation':tr('محطة التشغيل'),
    'Job Card':tr('بطاقة العمل'),
    'Employee':tr('الموظف'),
    'Shipping Rule':tr('قاعدة الشحن'),
    'BOM':tr('قائمة المواد'),
    'Routing':tr('مسار التصنيع'),
    'UOM Conversion Factor':tr('معامل تحويل الوحدة'),
  };
  return Object.fromEntries(Object.entries(customTargets).map(([code,name])=>[code,titles[name] || name]));
}

function groupOf(code) {
  if (commercial.has(code)) return 'trade';
  const form=stockForms[code];
  if (form?.child) return 'child';
  if (form?.single) return 'settings';
  if (/^stock-(shipment|trip|shipping|packing|customs)/.test(code)) return 'shipping';
  if (/^stock-(quality|serial-no|batch|bundle)/.test(code)) return 'quality';
  if (/^stock-(bom|work|job-card|routing|employee|subcontract)/.test(code)) return 'production';
  if (/^stock-(landed-cost|closing|ledger|standard-cost|repost|bin)/.test(code)) return 'valuation';
  if (/^stock-(item|brand|uom|alternative|attribute|product|price|manufacturer)/.test(code)) return 'catalogue';
  return 'stock';
}

export function formTargets(ui,{target,counts,selected}) {
  const {i18n:{tr},format:{E,F}}=ui;
  const labels=targetLabels(tr),sync=Array.isArray(selected);
  const groups={
    all:tr('كل النماذج'),trade:tr('المبيعات والمشتريات'),stock:tr('حركات المخزون والمستودعات'),
    catalogue:tr('الأصناف والأسعار'),quality:tr('الجودة والتتبع'),shipping:tr('الشحن والتسليم'),
    valuation:tr('التقييم والتكاليف'),production:tr('التصنيع'),settings:tr('الإعدادات'),child:tr('الجداول الفرعية'),
    ...(sync?{selected:tr('النماذج المحددة')}:{custom:tr('النماذج المخصصة')}),
  };
  // Keep the selected form near its editor on small screens. A primary
  // child DocType is configured through its parent and is searchable too.
  const codes=[...new Set([target,...commercial,...Object.keys(customTargets)])].filter(key=>Object.hasOwn(customTargets,key));
  const options=codes.map(code=>{
    const name=customTargets[code],label=labels[code],number=counts?.get(code) ?? 0;
    const heading=sync?'<input type="checkbox" name="targets" value="'+E(code)+'" '+
      (selected.includes(code)?'checked':'')+'><span>'+E(label)+'</span>':
      ui.stock.link('custom-fields',label+' · '+F(number),{type:code},'btn small'+(target===code?' primary':''));
    const tag=sync?'label':'div';
    return '<'+tag+' data-target-code="'+E(code)+'" data-target-group="'+groupOf(code)+'" data-count="'+number+'">'+
      heading+(label===name?'':'<bdi dir="ltr">'+E(name)+'</bdi>')+'</'+tag+'>';
  }).join('');
  const action=(key,text)=>'<button type="button" class="btn small" data-target-select="'+key+'">'+E(text)+'</button>';
  return '<section data-stock-targets aria-label="'+E(tr('النماذج'))+'"><div data-target-controls>'+
    '<label>'+E(tr('بحث عن نموذج'))+'<input type="search" autocomplete="off" data-target-search></label>'+
    '<label>'+E(tr('مجموعة النماذج'))+'<select data-target-filter>'+Object.entries(groups).map(([value,label])=>
      '<option value="'+value+'">'+E(label)+'</option>').join('')+'</select></label></div>'+
    (sync?'<div class="actions">'+action('all',tr('تحديد كل نماذج المخزون'))+
      action('filtered',tr('تحديد نتائج البحث'))+action('trade',tr('النماذج التجارية فقط'))+
      action('none',tr('إلغاء التحديد'))+'</div>':'')+
    '<p class="caption" data-target-status role="status"></p>'+
    '<div class="stock-form-grid '+(sync?'frappe-targets':'stock-custom-tabs')+'">'+options+'</div></section>';
}

export function bindFormTargets(root,ui) {
  if (!root || root.dataset.bound) return;
  root.dataset.bound='yes';
  const {i18n:{tr},format:{F}}=ui;
  const search=root.querySelector('[data-target-search]'),filter=root.querySelector('[data-target-filter]');
  const rows=[...root.querySelectorAll('[data-target-code]')].map(el=>{
    const code=el.dataset.targetCode;
    return {el,code,check:el.querySelector('input'),text:[el.textContent,code,customTargets[code],stockChildName(code)]};
  });
  const grid=root.querySelector('.stock-form-grid');
  const sync=grid.classList.contains('frappe-targets');
  function refresh(reset=false) {
    const group=filter.value;
    let visible=0,total=0;
    for (const {el,text,check} of rows) {
      const match=group==='all' || group===el.dataset.targetGroup || group==='custom' && Number(el.dataset.count)>0 ||
        group==='selected' && check?.checked;
      el.hidden=!match || !matchesSearch(search.value,text);
      if (!el.hidden) visible++;
      if (check?.checked) total++;
    }
    if (reset) grid.scrollTop=0;
    root.querySelector('[data-target-status]').textContent=(visible?tr('نتائج البحث')+' · '+F(visible):tr('لا توجد نتائج'))+
      (sync?'    '+tr('النماذج المحددة')+' · '+F(total)+' / '+F(rows.length):'');
    const filtered=root.querySelector('[data-target-select="filtered"]');
    if (filtered) filtered.disabled=!visible;
  }
  search.onkeydown=e=>{if (e.key==='Enter') e.preventDefault();};
  search.oninput=filter.onchange=()=>refresh(true);
  if (sync) {
    grid.onchange=()=>refresh();
    for (const button of root.querySelectorAll('[data-target-select]')) button.onclick=()=>{
      const action=button.dataset.targetSelect;
      for (const {el,code,check} of rows)
        check.checked=action==='all' || action==='trade' && commercial.has(code) ||
          action==='filtered' && (!el.hidden || check.checked);
      refresh();
      grid.dispatchEvent(new Event('input',{bubbles:true}));
    };
  }
  refresh();
}
