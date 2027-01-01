import { registerContent } from '../register-content.js';
import { baseCurrency, currencyPrecision, currencyStep, moneyScale } from '../../../../public/base-currency.js';
import { exportSales, salesRegister, salesSort, salesStatuses } from './sales-register.js';
import {stockBillLinks} from './order-returns.js';

export const salesColumns = (tr,purchase=false) => ({
  party:purchase?tr('اسم المورد'):tr('اسم العميل'), status:tr('الحالة'),date:tr('تاريخ الترحيل'),dueDate:tr('تاريخ الاستحقاق'),
  termRef:tr('شرط سداد'),nextDueDate:tr('أقرب استحقاق مفتوح'),overdue:tr('المبلغ المتأخر'),
  ...(purchase && {supplierBill:tr('رقم فاتورة المورد'),supplierGroup:tr('مجموعة الموردين')}),
  total:tr('الإجمالي'),ref:tr('رقم الفاتورة'),balance:tr('الباقي'),paid:tr('المسدد'),
  discounted:tr('الخصم المطبق'),netPaid:tr('المسدد بعد الخصم'),
  writtenOff:tr('المبلغ المشطوب'),
  net:tr('قبل الضريبة'),tax:tr('الضريبة'),currency:tr('العملة'),delivery:purchase?tr('إشعار الاستلام'):tr('إشعار التسليم'),
  ...(purchase?{billDate:tr('تاريخ فاتورة المورد'),purchaseOrder:tr('أمر الشراء'),
    releaseDate:tr('تاريخ رفع التعليق'),holdReason:tr('سبب التعليق')}:{customerOrder:tr('طلب العميل')}),
  assignee:tr('المكلّف'),tags:tr('الوسوم'),
});

const asOptions = (E,choices,value)=>choices.map(([id,text])=>
  '<option value="'+E(id)+'"'+(value===id?' selected':'')+'>'+E(text)+'</option>').join('');

function filters(ctx,report) {
  const {tr,E,I,state,sales:s,month,monthName,btn} = ctx;
  const {customers,party,status,period,currencies} = report;
  const select = (key,label,choices,value,route=false)=>
    '<label><span>'+E(label)+'</span><select id="acc-'+key+'" class="select-top" '+
    (route?'data-acc-filter':'data-sales-filter')+'="'+key+'">'+asOptions(E,choices,value)+'</select></label>';
  const input = (key,title,type='search')=>'<label><span>'+E(title)+'</span><input type="'+type+'" '+
    (type==='number'?'step="'+currencyStep(state)+'"':'maxlength="160"')+
    ' data-sales-filter="'+key+'" value="'+E(s[key])+'"></label>';
  const names = [...customers.entries()].sort((a,b)=>a[1].localeCompare(b[1]));
  const statuses = salesStatuses(tr,ctx.sales.purchase);
  const quick = [
    ['',tr('الكل')],['draft',tr('المسودات')],['open',tr('الفواتير المفتوحة')],['overdue',tr('متأخرة')],
    ...(s.purchase?[['hold',statuses.hold],['debits',statuses.debits]]:[['credits',statuses.credits]]),['cancelled',tr('ملغاة')],
  ];
  return '<div class="si-controls"><div class="si-filters"><label class="si-search"><span>'+E(tr('بحث'))+'</span>'+
    I('search')+'<input type="search" maxlength="160" id="si-search" data-sales-filter="text" value="'+E(s.text)+
    '" placeholder="'+E(s.purchase?tr('رقم الفاتورة أو اسم المورد'):tr('رقم الفاتورة أو اسم العميل'))+'"></label>'+
    select('party',s.purchase?tr('المورد'):tr('العميل'),[['',tr('جميع الأطراف')],...names],party,true)+
    (s.purchase?input('bill',tr('رقم فاتورة المورد')):'')+
    select('period',tr('الفترة'),[['all',tr('من البداية حتى {date}',{date:report.cutoff})],
      ['month',monthName(month)],['year',tr('السنة المالية')]],period,true)+
    select('status',tr('الحالة'),[['',tr('جميع الحالات')],...Object.entries(statuses).filter(([key])=>key!=='returns')
      .map(([key,label])=>[key,key==='returned'?statuses.returns:key==='credited'?tr('أُصدر لها إشعار دائن'):key==='credit'?tr('الإشعارات الدائنة'):label])],status,true)+
    btn(tr('فلاتر إضافية'),'acc-sales-more','','small'+(s.advanced?' primary':''),'settings')+
    btn(tr('مسح الفلاتر'),'acc-sales-clear','','small ghost')+'</div>'+
    (s.advanced ? '<div class="si-filters si-advanced">'+input('client',s.purchase?tr('اسم المورد'):tr('اسم العميل'))+
      (s.purchase?input('order',tr('أمر الشراء'))+input('supplierGroup',tr('مجموعة الموردين')):'')+input('item',tr('الصنف أو الباركود'))+
      input('start',tr('من تاريخ'),'date')+input('end',tr('إلى تاريخ'),'date')+
      input('dueStart',tr('الاستحقاق من'),'date')+input('dueEnd',tr('الاستحقاق إلى'),'date')+
      select('currency',tr('عملة الفاتورة'),[['',tr('الكل')],...currencies.map(c=>[c,c])],s.currency)+
      input('min',tr('أقل إجمالي')+' · '+baseCurrency(state),'number')+input('max',tr('أعلى إجمالي')+' · '+baseCurrency(state),'number')+
      select('assignee',tr('المكلّف'),[['',tr('الكل')],...(state.salesAssignees ?? []).map(a=>[a.username,a.name])],s.assignee)+
      input('tag',tr('الوسوم'))+'</div>' : '')+
    '<div class="si-quick">'+quick.map(([key,label])=>btn(label,'acc-sales-filter',key,'small ghost'+(key===status?' chosen':''))).join('')+
    btn(tr('هذا الشهر'),'acc-sales-month','','small ghost'+(period==='month'?' chosen':''))+
    '<button class="btn small ghost" data-action="acc-sales-stars" aria-pressed="'+s.onlyStarred+'">'+
    (s.onlyStarred?'★':'☆')+' '+E(tr('المفضلة'))+'</button></div></div>';
}

function tools({btn,tr,E,link,sales:s,eventBtn}) {
  const menu = (title,children)=>'<details class="si-menu" data-dash-menu><summary class="btn small">'+
    E(title)+'</summary><div>'+children.join('')+'</div></details>';
  const views = {list:tr('عرض القائمة'),report:tr('عرض التقرير'),board:tr('عرض كانبان')};
  const create = s.purchase ?
    btn(tr('إضافة فاتورة شراء'),'acc-lines-purchase','','primary small','plus')+eventBtn('purchase',tr('شراء مواد'),'small','stock') :
    btn(tr('إضافة فاتورة مبيعات'),'acc-lines-sale','','primary small','plus')+eventBtn('sale',tr('فاتورة بيع'),'small','sale');
  return create+
    menu(views[s.view],[...Object.entries(views).map(([key,label])=>btn(label,'acc-sales-view',key,'small')),
      link('dashboard',tr('لوحة القيادة'),{},'btn small')])+
    btn(tr('تحديث'),'acc-sales-refresh','','small','refresh')+
    menu(tr('الخيارات'),[btn(tr('تصدير التقرير'),'acc-export','','small','download'),
      btn(tr('طباعة'),'acc-print','','small'),btn(tr('إعدادات القائمة'),'acc-sales-settings','','small','settings'),
      btn(s.purchase?tr('إشعارات الاستلام'):tr('إشعارات التسليم'),'acc-sales-deliveries','','small','stock'),
      link('invoice-notes',tr('الإشعارات الدائنة والمدينة'),{side:s.purchase?'ap':'ar'},'btn small'),
      link(s.purchase?'payables':'receivables',tr('الفواتير المفتوحة'),{},'btn small'),
      ...(s.purchase?[link('payment-order',tr('أمر دفع'),{},'btn small')]:[]),
      s.purchase?link('electronic-invoice-register',tr('تسجيل مرجع إلكتروني'),{},'btn small'):
        link('e-invoicing',tr('الفوترة الإلكترونية السعودية'),{},'btn small'),
      link('settings',tr('إعدادات المحاسبة'),{},'btn small')]);
}

function statusButton({E},row) {
  return '<button class="si-status" data-status="'+row.badge+'" data-action="acc-sales-filter" data-value="'+
    row.badge+'">'+E(row.statusText)+'</button>';
}

function rowActions(ctx,row) {
  const {tr,E,I} = ctx;
  const action = (label,name,icon)=>'<button type="button" class="btn small ghost si-icon" data-action="'+name+
    '" data-value="'+E(row.ref)+'" title="'+E(label)+'" aria-label="'+E(label)+'">'+I(icon)+'</button>';
  const purchase = ctx.sales.purchase;
  if (row.kind==='draft') return action(tr('تعديل'),purchase?'acc-lines-purchase-draft':'acc-lines-draft','edit')+action(tr('اعتماد'),'acc-sales-submit','check')+
    action(tr('حذف المسودة'),'acc-sales-delete','close');
  if (row.kind==='cancelled') return (row.successor?'':action(tr('تعديل بعد الإلغاء'),purchase?'acc-lines-purchase-amend':'acc-lines-amend','edit'))+
    action(tr('عرض التفاصيل'),'acc-sales-open','list');
  if (row.kind==='adjustment') return (row.status==='return'?'':action(tr('طباعة'),'acc-lines-print','sale'))+
    action(tr('عرض التفاصيل'),'acc-sales-open','list');
  return (row.hold?action(tr('رفع التعليق'),'acc-sales-release','check'):
      row.balance?action(purchase?tr('سداد'):tr('قبض'),'settle','wallet'):'')+
    (row.returnable?action(tr('مرتجع'),row.lines?.length?'acc-lines-return':'acc-return','back'):'')+
    (['purchase','sale'].includes(row.type) && row.total && !row.writtenOff ? action(tr('إشعار دائن أو مدين'),'acc-lines-note','journal'):'')+
    action(tr('طباعة الفاتورة'),'acc-invoice','sale')+
    action(tr('عرض التفاصيل'),'acc-sales-open','list');
}

function value(ctx,row,key) {
  const {E,btn,M,state,F} = ctx;
  const tags = row.organization?.tags ?? '';
  const open = row.kind==='draft'?(ctx.sales.purchase?'acc-lines-purchase-draft':'acc-lines-draft'):'acc-sales-open';
  switch (key) {
    case 'party': return '<button class="si-customer" data-action="'+open+'" data-value="'+E(row.ref)+'">'+
      E(row.party)+'</button>'+(tags?'<small class="si-tag">'+E(tags)+'</small>':'');
    case 'status': return statusButton(ctx,row)+(row.releaseDate?'<small class="si-tag">'+E(row.releaseDate)+'</small>':'');
    case 'dueDate': return E(row.dueDate || '—') + (row.nextDueDate && row.nextDueDate!==row.dueDate ?
      '<small class="si-tag">'+E(ctx.tr('أقرب استحقاق مفتوح'))+' · '+E(row.nextDueDate)+'</small>' : '');
    case 'holdReason': return E(row.hold?.reason || '—');
    case 'purchaseOrder': return E(row.stockBill?.order || row.event?.purchaseOrder || '—');
    case 'ref': return btn(row.ref,['draft','cancelled'].includes(row.kind)?open:'detail',row.ref,'small ghost si-ref');
    case 'customerOrder': return E(row.stockBill?.order || row.event?.customerOrder || '—');
    case 'delivery': return row.stockBill ? stockBillLinks(ctx,row):
      row.delivery ? btn(row.delivery.ref,'acc-sales-delivery-view',row.delivery.ref,'small ghost'):'—';
    case 'tags': return E(tags || '—');
    case 'balance': case 'total': case 'paid': case 'discounted': case 'netPaid':
    case 'writtenOff': case 'net': case 'tax': case 'overdue': {
      const f = row.foreign;
      if (row[key]==null) return '—';
      const amount = f && f[key]!=null && ['balance','total','paid','discounted','netPaid','writtenOff'].includes(key) ?
        '<bdi dir="ltr">'+E(F(f[key]/10**f.precision,f.precision)+' '+f.currency)+'</bdi><br>' : '';
      return amount+'<bdi class="'+(amount?'caption':'')+'" dir="ltr">'+M(row[key])+' '+E(baseCurrency(state))+'</bdi>';
    }
    default: return E(row[key] || '—');
  }
}

function batch(ctx,selected) {
  const {btn,tr,E,sales:{purchase}} = ctx;
  const type = purchase?'purchase':'sale';
  if (!selected.length) return '';
  const only = kind=>selected.every(r=>r.kind===kind);
  const result = [];
  if (only('draft')) result.push(btn(tr('اعتماد'),'acc-sales-submit','','small primary','check'),
    btn(tr('حذف المسودة'),'acc-sales-delete','','small danger'));
  if (only('posted') && selected.every(r=>r.type===type)) {
    if (purchase && selected.every(r=>r.hold)) result.push(btn(tr('رفع التعليق'),'acc-sales-release','','small'),
      btn(tr('تغيير تاريخ رفع التعليق'),'acc-sales-reschedule','','small'));
    if (purchase && selected.every(r=>r.balance && !r.hold))
      result.push(btn(tr('تعليق السداد'),'acc-sales-hold','','small'));
    if (selected.every(r=>r.balance && !r.hold)) result.push(btn(tr('تسجيل دفعة'),'acc-sales-payment','','small primary','wallet'));
    if (selected.every(r=>!r.returned && !r.delivery && !r.stockBill)) result.push(btn(purchase?tr('إشعار الاستلام'):tr('إشعار التسليم'),'acc-sales-delivery','','small','stock'));
    if (!selected.some(r=>r.writtenOff || r.stockBill)) result.push(btn(tr('إلغاء الفواتير'),'acc-sales-cancel','','small danger'));
  }
  if (only('posted')) result.push(btn(tr('طباعة'),'acc-sales-print','','small'));
  if (selected.every(r=>r.type===type && ['draft','posted'].includes(r.kind))) {
    result.push(purchase ? btn(tr('بيانات الذمم الدائنة'),'acc-sales-payable','','small') :
      btn(tr('بيانات الذمم المدينة'),'acc-sales-receivable','','small'));
    result.push(btn(tr('تكليف'),'acc-sales-assign','','small','user'),btn(tr('إضافة وسوم'),'acc-sales-tag','','small'));
  }
  result.push(btn(tr('نسخ المراجع'),'acc-sales-copy','','small'),
    btn(tr('تصدير التقرير'),'acc-export','','small','download'),btn(tr('إلغاء التحديد'),'acc-sales-none','','small ghost'));
  return '<div class="si-batch actions"><strong>'+E(tr('المحدد'))+' · '+selected.length+'</strong>'+result.join('')+'</div>';
}

export function salesResults(ctx,report=salesRegister(ctx)) {
  const {sales:s,E,tr,btn,state,F,metrics,empty} = ctx;
  const card = (label,key,icon)=>[label,F(report.totals[key]/moneyScale(state),currencyPrecision(state)),baseCurrency(state),icon];
  const summary = metrics([card(s.purchase?tr('صافي المشتريات'):tr('صافي المبيعات'),'net','chart'),card(tr('الإجمالي'),'total','sale'),
    card(tr('المسدد'),'paid','cash'),card(tr('الباقي'),'balance','wallet')]);
  const sort = asOptions(E,Object.entries(salesSort(tr,s.purchase)),s.sort);
  const sizes = [20,100,500,2500].map(n=>[String(n),String(n)]);
  const top = '<div class="si-sortbar"><strong>'+report.visible.length+' '+E(tr('من'))+' '+report.rows.length+'</strong>'+
    '<select class="select-top" data-sales-filter="sort" aria-label="'+E(tr('ترتيب حسب'))+'">'+sort+'</select>'+
    btn(s.desc?tr('تنازلي'):tr('تصاعدي'),'acc-sales-direction','','small ghost',s.desc?'sortDown':'sortUp')+
    '<select class="select-top" data-sales-filter="size" aria-label="'+E(tr('حجم الصفحة'))+'">'+asOptions(E,sizes,String(s.size))+'</select></div>';
  const content = !report.rows.length ? empty(tr('لا توجد فواتير مطابقة'),s.purchase?tr('غيّر الفلاتر أو أضف فاتورة شراء.'):tr('غيّر الفلاتر أو أضف فاتورة مبيعات.'))
    : registerContent(ctx,report,{s,scope:'sales',prefix:'sales',labels:salesColumns(tr,s.purchase),
      sort:salesSort(tr,s.purchase),states:salesStatuses(tr,s.purchase),value,rowActions,total:'total'});
  return summary+'<section class="panel si-panel">'+top+batch(ctx,report.selected)+content+
    (report.rows.length>report.visible.length?'<div class="si-load">'+btn(tr('تحميل المزيد'),'acc-sales-load','','small')+'</div>':'')+
    '<p class="caption si-foot">'+E(tr('تُستبعد المسودات والفواتير الملغاة من الإجماليات وتُحتسب الإشعارات والمرتجعات بتاريخ ترحيلها.'))+'</p></section>';
}

export function salesList(ctx,exporting=false) {
  const data = salesRegister(ctx);
  if (exporting) return exportSales(ctx,data);
  const {header,tr,state,month,monthName} = ctx;
  const company = state.professional?.find(r=>r.kind==='company')?.name || state.name;
  return '<div class="si-desk">'+header(ctx.sales.purchase?tr('فواتير المشتريات'):tr('فواتير المبيعات'),[company,monthName(month),baseCurrency(state)].join(' · '),tools(ctx))+
    '<section class="panel si-filter-panel">'+
    (ctx.params.has('trRef') ? '<div class="actions">'+ctx.link('tax-templates',tr('القاعدة الضريبية')+' · '+ctx.params.get('trRef'),
      {section:'tax-rule',trRef:ctx.params.get('trRef')})+ctx.link(ctx.sales.purchase?'purchase-invoices':'sales-invoices',tr('مسح الفلاتر'),{},'btn small')+'</div>' : '')+
    (ctx.params.has('itRef') ? '<div class="actions">'+ctx.link('tax-templates',tr('قالب ضريبة الصنف')+' · '+ctx.params.get('itRef'),
      {section:'item-tax-template',stRef:ctx.params.get('itRef')})+ctx.link(ctx.sales.purchase?'purchase-invoices':'sales-invoices',tr('مسح الفلاتر'),{},'btn small')+'</div>' : '')+
    (ctx.params.has('stRef') ? '<div class="actions">'+ctx.link('tax-templates',(ctx.sales.purchase?tr('قالب ضريبة المشتريات'):tr('قالب ضريبة المبيعات'))+' · '+ctx.params.get('stRef'),
      {section:ctx.sales.purchase?'purchase-tax-template':'sales-tax-template',stRef:ctx.params.get('stRef')})+ctx.link(ctx.sales.purchase?'purchase-invoices':'sales-invoices',tr('مسح الفلاتر'),{},'btn small')+'</div>' : '')+
    filters(ctx,data)+'</section><div class="si-results">'+salesResults(ctx,data)+'</div></div>';
}
