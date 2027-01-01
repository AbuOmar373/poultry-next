import { baseCurrency } from '../../../../public/base-currency.js';
import { lineItem, invoicePrint } from './print.js';
import {stockBillLinks} from './order-returns.js';

function deliveryLines(ctx,events) {
  const {E,tr,table} = ctx;
  const rows = events.flatMap(event=>(event.lines ?? [event]).map(line=>{
    const [item,uom] = lineItem(ctx,{...event,...line});
    return [E(event.ref),E(item),E(line.qty || '—'),E(uom || '—'),E(line.location || line.flock || '—')];
  }));
  return table([tr('الفاتورة'),tr('الصنف'),tr('الكمية'),tr('الوحدة'),tr('الموقع')],rows);
}

export function deliveryDialog(ctx,action,ref) {
  const {E,state,tr,btn,table,dialog,formHTML,tf,list} = ctx;
  const purchase = ctx.sales.purchase;
  const records = (purchase?state.purchaseReceipts:state.salesDeliveries) ?? [];
  const partyLabel = purchase?tr('المورد'):tr('العميل');
  const cancelLabel = purchase?tr('إلغاء إشعار الاستلام'):tr('إلغاء إشعار التسليم');
  if (action==='deliveries') {
    return dialog(purchase?tr('إشعارات الاستلام'):tr('إشعارات التسليم'),state.name,
      table([tr('المرجع'),tr('تاريخ الحركة'),partyLabel,tr('الفواتير'),tr('الحالة')],
        records.map(d=>[btn(d.ref,'acc-sales-delivery-view',d.ref,'small ghost'),E(d.date),E(d.party),
          E(d.invoices.join(' · ')),E(d.cancelled ? tr('ملغاة') : tr('معتمدة'))]),
        {empty:purchase?tr('لا توجد إشعارات استلام.'):tr('لا توجد إشعارات تسليم.'),hint:''}));
  }
  const doc = records.find(d=>d.ref===ref);
  if (!doc) return;
  if (action==='delivery-cancel') {
    if (!doc.cancelled) dialog(cancelLabel,ref,formHTML('acc-sales-delivery-cancel',
      [{...tf('reason',tr('سبب الإلغاء')),type:'textarea',full:true,maxLength:500}],'','data-ref="'+E(ref)+'"'+(purchase?' data-purchase="yes"':'')));
    return;
  }
  const events = new Map(state.events.map(event=>[event.ref,event]));
  const sources = doc.invoices.map(id=>events.get(id)).filter(Boolean);
  const addresses = [...new Set(sources.map(e=>e.shippingAddress).filter(Boolean))];
  const body = list([[tr('الشركة'),E(sources[0]?.postedCompany?.name || state.name)],[partyLabel,E(doc.party)],
    [tr('رقم المستند'),E(ref)],[tr('التاريخ'),E(doc.date)],[tr('الفواتير'),E(doc.invoices.join(' · '))],
    ...(addresses.length?[[tr('عنوان التسليم'),E(addresses.join(' · '))]]:[]),
    ...(doc.note?[[tr('ملاحظة / سبب الحركة'),E(doc.note)]]:[]),
    ...(doc.cancelled?[[tr('سبب الإلغاء'),E(doc.reason)]]:[])]);
  const title = (purchase?tr('إشعار الاستلام'):tr('إشعار التسليم'))+(doc.cancelled?' · '+tr('ملغاة'):'');
  dialog(title,ref,'<article class="acc-invoice"><h2>'+E(title)+'</h2>'+body+
    (sources.length ? deliveryLines(ctx,sources):'')+'</article><div class="form-foot">'+
    btn(tr('طباعة'),'acc-print','','primary')+(doc.cancelled || ['receivables','payables','tax-templates'].includes(ctx.view)?'':btn(cancelLabel,'acc-sales-delivery-cancel',ref,'danger'))+'</div>');
}

export function salesDetail(ctx,row) {
  if (!row) return;
  const {state,tr,E,link,dialog,btn,list} = ctx;
  const {ref,event} = row;
  const purchase = ctx.sales.purchase;
  const partyLabel = purchase?tr('المورد'):tr('العميل');
  const receipt = purchase?tr('إشعار الاستلام'):tr('إشعار التسليم');
  const editor = purchase?'acc-lines-purchase-':'acc-lines-';
  const tools = [];
  let body;
  if (row.kind==='cancelled') {
    const amended = row.successor;
    if (amended) tools.push(btn(amended.ref,amended.kind==='draft'?editor+'draft':'acc-sales-open',amended.ref,'small'));
    else tools.push(btn(tr('تعديل بعد الإلغاء'),editor+'amend',ref,'small primary'));
    body = list([[tr('الفاتورة'),E(ref)],[partyLabel,E(row.party)],[tr('تاريخ الترحيل'),E(row.date)],
      [tr('سبب الإلغاء'),E(event.voidReason || '—')],[tr('المستخدم'),E(event.cancelledBy || '—')]])+
      deliveryLines(ctx,[event]);
  } else if (row.kind==='adjustment') {
    tools.push(btn(tr('الفاتورة الأصلية'),'acc-sales-open',row.original,'small'),
      btn(tr('عرض التفاصيل'),'detail',ref,'small'));
    if (row.status!=='return') tools.push(btn(tr('طباعة'),'acc-lines-print',ref,'small'));
    body = list([[partyLabel,E(row.party)],[tr('المرجع'),E(ref)],[tr('التاريخ'),E(row.date)],
      [tr('الفاتورة الأصلية'),E(row.original)],[tr('الإجمالي'),ctx.M(row.total)],[tr('ملاحظة / سبب الحركة'),E(event?.note||'—')]]);
  } else {
    body = invoicePrint(ctx,ref);
    if (row.hold) {
      tools.push(btn(tr('رفع التعليق'),'acc-sales-release',ref,'small primary'),
        btn(tr('تغيير تاريخ رفع التعليق'),'acc-sales-reschedule',ref,'small'));
      body = '<div class="si-hold">'+list([[tr('سبب التعليق'),E(row.hold.reason || '—')],
        [tr('تاريخ رفع التعليق'),E(row.releaseDate || tr('يدويًا'))],[tr('المستخدم'),E(row.hold.author)]])+'</div>'+body;
    } else if (purchase && row.balance) {
      tools.push(btn(tr('سداد'),'settle',ref,'small primary','wallet'),
        btn(tr('أمر دفع'),'acc-collections-payment_order',ref,'small'));
      if (row.type==='purchase') tools.push(btn(tr('تعليق السداد'),'acc-sales-hold',ref,'small'));
    } else if (row.balance) {
      tools.push(btn(tr('قبض'),'settle',ref,'small primary','wallet'),
        btn(tr('طلب تحصيل'),'acc-collections-payment_request',ref,'small'));
      if (row.days) tools.push(btn(tr('مطالبة متأخرة'),'acc-collections-dunning',ref,'small'));
      if (!row.loan) tools.push(btn(tr('تمويل فاتورة'),'acc-collections-invoice_finance',ref,'small'));
    }
    if (row.loan) tools.push(btn(tr('سداد تمويل')+' · '+row.loan.ref,'acc-collections-finance_repay',row.loan.ref,'small'));
    for (const note of state.collections.reminders.filter(r=>r.invoice===ref))
      tools.push(btn(ctx.TYPE[note.type]+' · '+note.ref,'acc-collections-preview',note.ref,'small'));
    if (row.type==='sale' || row.type==='purchase') {
      tools.push(btn(tr('تكرار الفاتورة'),editor+'copy',ref,'small'));
      tools.push(purchase ? btn(tr('بيانات الذمم الدائنة'),'acc-sales-payable',ref,'small') :
        btn(tr('بيانات الذمم المدينة'),'acc-sales-receivable',ref,'small'));
      if (row.returnable) tools.push(btn(tr('مرتجع'),row.lines?.length?'acc-lines-return':'acc-return',ref,'small'));
      if (row.total && !row.writtenOff) tools.push(btn(tr('إشعار دائن أو مدين'),'acc-lines-note',ref,'small'));
      if (row.writeOffRef) tools.push(link('general-ledger',tr('قيد شطب')+' · '+row.writeOffRef,
        {voucher:row.writeOffRef,from:row.date.slice(0,7)},'btn small'));
      if (row.stockBill) tools.push(stockBillLinks(ctx,row,true));
      else if (row.delivery) tools.push(btn(receipt+' · '+row.delivery.ref,'acc-sales-delivery-view',row.delivery.ref,'small'));
      else if (!row.returned) tools.push(btn(receipt,'acc-sales-delivery',ref,'small'));
      if (purchase && row.total && !row.taxDocument && !state.collections.electronic.some(e=>e.invoice===ref))
        tools.push(btn(tr('تسجيل مرجع إلكتروني'),'acc-collections-electronic_record',ref,'small'));
      if (!purchase && row.total && !row.taxDocument && baseCurrency(state)==='SAR' &&
          !state.collections?.electronic?.some(e=>e.invoice===ref))
        tools.push(btn(tr('فاتورة ضريبية'),'acc-tax-standard',ref,'small'),
          btn(tr('مبسطة'),'acc-tax-simplified',ref,'small'));
      if (event.amendedFrom) tools.push(btn(tr('الفاتورة الأصلية')+' · '+event.amendedFrom,'acc-sales-open',event.amendedFrom,'small'));
      if (!row.stockBill && !row.delivery && !row.taxDocument && !row.loan && !row.paid && !row.writtenOff && !row.returned && !row.adjusted && row.date>(state.closedThrough || ''))
        tools.push(btn(tr('إلغاء الفاتورة'),'acc-sales-cancel',ref,'small danger'));
    }
    if (row.total) tools.push(link(purchase?'suppliers':'customers',purchase?tr('كشف حساب المورد'):tr('كشف حساب العميل'),
      {party:row.key,period:'all'},'btn small'));
    tools.push(btn(tr('طباعة'),'acc-print','','small','sale'));
  }
  if (row.taxDocument) tools.push(btn(tr('الفوترة الإلكترونية السعودية'),'acc-tax-view',row.taxDocument.uuid,'small'));
  if (row.kind!=='cancelled') tools.push(link('day-book',tr('عرض القيود'),{day:row.date,voucher:ref},'btn small'));
  dialog(row.statusText,ref,'<div class="actions si-document-tools">'+tools.join('')+'</div>'+body);
}

export function printSelection(ctx,rows) {
  const {dialog,tr,state,btn} = ctx;
  if (!rows.length || rows.some(row=>row.kind!=='posted')) return;
  dialog(tr('طباعة الفواتير'),state.name,'<div class="si-print">'+
    rows.map(row=>invoicePrint(ctx,row.ref)).join('')+'</div><div class="form-foot">'+
    btn(tr('طباعة'),'acc-print','','primary')+'</div>');
}
