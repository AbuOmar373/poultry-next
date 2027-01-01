import { baseCurrency, moneyScale } from '../../../../public/base-currency.js';
import { matchesSearch } from '../../../../public/search-text.js';
import { invoiceCutoff, invoiceYearStart, invoiceLabels, invoiceSide, partyDirectory, partyDocuments } from '../parties/statements.js';
import { draftTotals } from './sales-editor.js';
import { activePurchaseHolds } from '../parties/matching.js';
import {stockBillingIndex} from './order-returns.js';

export const salesStatuses = (tr,purchase=false) => ({
  ...invoiceLabels(tr), draft:tr('مسودة'), cancelled:tr('ملغاة'), posted:tr('معتمدة'),
  open:tr('غير مسددة بالكامل'), credit:tr('إشعار دائن'), debit:tr('إشعار مدين'),
  return:tr('مرتجع'),
  ...(purchase ? {hold:tr('معلّقة'),temporary:tr('معلّقة مؤقتًا'),debits:tr('المرتجعات وإشعارات الخصم'),
    delivered:tr('تم الاستلام'),pending:tr('بانتظار الاستلام')} :
    {financed:tr('مموّلة'),credits:tr('المرتجعات والإشعارات الدائنة'),
      delivered:tr('تم التسليم'),pending:tr('بانتظار التسليم')}),

});

export const salesSort = (tr,purchase=false) => ({
  ...(purchase && {supplierBill:tr('رقم فاتورة المورد'),supplierGroup:tr('مجموعة الموردين'),billDate:tr('تاريخ فاتورة المورد'),releaseDate:tr('تاريخ رفع التعليق')}),
  date:tr('تاريخ الترحيل'),dueDate:tr('تاريخ الاستحقاق'),ref:tr('رقم الفاتورة'),party:purchase?tr('اسم المورد'):tr('اسم العميل'),
  total:tr('الإجمالي'),balance:tr('الباقي'),status:tr('الحالة'),nextDueDate:tr('أقرب استحقاق مفتوح'),overdue:tr('المبلغ المتأخر'),
  discounted:tr('الخصم المطبق'),netPaid:tr('المسدد بعد الخصم'),
});

export function salesPreferences(purchase=false) {
  return {purchase,bill:'',supplierGroup:'',order:'',selection:new Set(),text:'',client:'',item:'',tag:'',assignee:'',currency:'',start:'',end:'',min:'',max:'',
    dueStart:'',dueEnd:'',onlyStarred:false,view:'list',sort:'date',desc:true,limit:20,size:20,
    advanced:false,columns:['party','status','date','dueDate',...(purchase?['supplierBill']:[]),'total','ref'],stars:[]};
}

function applies(row,status) {
  switch (status) {
    case 'open': return row.balance>0;
    case 'paid': case 'partial': case 'unpaid': return row.kind==='posted' && row.status===status;
    case 'posted': return row.kind==='posted' || row.kind==='adjustment';
    case 'financed': return !!row.loan;
    case 'credits': return row.status==='credit' || row.status==='return';
    case 'hold': return !!row.hold;
    case 'debits': return row.status==='return' || row.status==='credit';
    case 'overdue': return row.days>0;
    case 'returned': return row.returned>0;
    case 'credited': return row.adjusted<0 || row.status==='credited';
    case 'delivered': return row.stockBill?.complete ?? !!row.delivery;
    case 'pending': return row.stockBill?!row.stockBill.complete:
      row.kind==='posted' && ['sale','purchase'].includes(row.type) && !row.delivery && !row.returned;
    case 'temporary': return row.badge==='temporary';
    default: return !status || status===row.status;
  }
}

export function salesRows(ctx) {
  const {state,tr} = ctx;
  const purchase = ctx.view==='purchase-invoices';
  const cutoff = invoiceCutoff(ctx);
  const asOf = ctx.today();
  const activeHolds = activePurchaseHolds(state,asOf);
  const {events,invoices} = partyDocuments(ctx,cutoff);
  const stockBills=stockBillingIndex(state);
  const deliveries = new Map();
  for (const doc of (purchase?state.purchaseReceipts:state.salesDeliveries) ?? []) {
    if (!doc.cancelled) for (const ref of doc.invoices) deliveries.set(ref,doc);
  }
  const rows = invoices.filter(r=>invoiceSide(r.type)===(purchase?'ap':'ar')).map(r=>({
    ...r, kind:'posted',event:events.get(r.ref),delivery:deliveries.get(r.ref),stockBill:stockBills.get(r.ref),
  }));
  const posted = new Map(rows.map(row=>[row.ref,row]));
  // A return/adjustment has its own posting date. Keep the invoice at its
  // original amount; only the signed adjustment enters the period's net.
  for (const note of [...(state.returns ?? []),...(state.notes ?? [])]) {
    const original = posted.get(note.invoice);
    if (!original) continue;
    const event = events.get(note.ref);
    const type = event?.type ?? note.type;
    const status = type==='debit_note' ? 'debit' : type==='credit_note' ? 'credit' : 'return';
    const sign = status==='debit' ? 1 : -1;
    const foreign = note.foreign && {...note.foreign,total:sign*note.foreign.total,balance:0};
    rows.push({ref:note.ref, date:note.date, event, type, key:original.key,party:original.party,
      original:note.invoice,status,kind:'adjustment',net:sign*note.net,tax:sign*note.tax,
      total:sign*note.total,foreign});
  }
  const drafts = purchase ? state.purchaseDrafts : state.salesDrafts;
  const cancelled = purchase ? state.cancelledPurchases : state.cancelledSales;
  for (const [kind,entries] of [['draft',drafts],['cancelled',cancelled]]) {
    for (const event of entries ?? []) {
      const preview = draftTotals(state,event,kind==='cancelled');
      const key = event.partyKey || posted.get(event.partyRef)?.key || event.party || 'draft-unassigned';
      const foreign = preview && preview.currency!==baseCurrency(state) ? preview : null;
      rows.push({ref:event.ref,date:event.date,dueDate:event.dueDate,event,key,party:event.party || (purchase?tr('بدون مورد'):tr('بدون عميل')),
        type:purchase?'purchase':'sale',kind,status:kind,net:preview?.bookNet,tax:preview?.bookTax,
        total:preview ? preview.bookNet+preview.bookTax : null,foreign});
    }
  }
  const successors = new Map(rows.filter(r=>r.event?.amendedFrom).map(r=>[r.event.amendedFrom,r]));
  const assignments = new Map((purchase?state.purchaseOrganization:state.salesOrganization)?.map(o=>[o.ref,o]));
  const loans = new Map(state.collections?.loans?.filter(l=>l.balance).map(l=>[l.invoice,l]));
  const staff = new Map(state.salesAssignees?.map(a=>[a.username,a.name]));
  const labels = salesStatuses(tr,purchase);
  const customers = new Map(partyDirectory(rows).map(r=>[r.key,r.name]));
  const taxDocs = new Map(state.taxDocuments?.rows.filter(d=>d.status!=='rejected').map(d=>[d.ref,d]));
  for (const row of rows) {
    if (row.kind==='cancelled') row.successor = successors.get(row.ref);
    row.organization = assignments.get(row.ref);
    row.loan = loans.get(row.ref);
    row.assignee = staff.get(row.organization?.assignee) || row.organization?.assignee;
    row.currency = row.foreign?.currency || baseCurrency(state);
    if (row.kind==='posted') {
      row.discounted ??= 0;
      row.netPaid = row.paid-row.discounted;
      const f = row.foreign;
      if (f) row.foreign = {...f,discounted:f.discounted ?? 0,netPaid:(f.paid ?? 0)-(f.discounted ?? 0)};
    }
    row.party = customers.get(row.key);
    if (purchase) {
      row.supplierBill = row.event?.supplierBill;
      row.supplierGroup = assignments.get(row.original || row.ref)?.supplierGroup ?? row.event?.supplierGroup;
      row.billDate = row.event?.billDate;
      row.hold = row.balance ? activeHolds.get(row.ref) : undefined;
      row.releaseDate = row.hold?.releaseDate;
    }
    row.badge = row.hold ? (row.releaseDate?'temporary':'hold') : row.days ? 'overdue' : row.status;
    row.statusText = [labels[row.badge],row.hold && row.days && labels.overdue,row.days && row.status==='partial' && labels.partial,
      row.returned && row.status!=='returned' && labels.returns,row.loan && labels.financed].filter(Boolean).join(' · ');
    row.taxDocument = taxDocs.get(row.ref);
  }
  return {rows,customers,cutoff};
}

export function salesRegister(ctx) {
  const {state,month,params,sales:s} = ctx;
  const {rows,customers,cutoff} = salesRows(ctx);
  const period = params.get('period') || 'all';
  const status = params.get('status') || '';
  const party = params.get('party') || '';
  const template=params.get('stRef');
  const itemTemplate=params.get('itRef');
  const rule=params.get('trRef');
  const from = period==='year' ? invoiceYearStart(state,cutoff) : '';
  const scale = moneyScale(state);
  const items = new Map(state.items?.map(i=>[i.code,i]));
  const filtered = rows.filter(r=>{
    if (rule && !(r.event?.lines ?? [r.event]).some(l=>l?.taxRule===rule ||
      (r.kind==='draft' && l?.taxRevision?.startsWith('tax-rule/'+rule+'/')))) return false;
    if (itemTemplate && !(r.event?.lines ?? [r.event]).some(l=>l?.itemTaxTemplate===itemTemplate)) return false;
    if (template && !(r.event?.lines ?? [r.event]).some(l=>l?.taxTemplate===template)) return false;
    if (period==='month' && r.date.slice(0,7)!==month || from && (r.date<from || r.date>cutoff)) return false;
    if (party && party!==r.key || !applies(r,status)) return false;
    if (s.start && r.date<s.start || s.end && r.date>s.end) return false;
    if ((s.dueStart || s.dueEnd) && !(r.paymentSchedule ?? [{date:r.dueDate}]).some(p=>p.date &&
      (!s.dueStart || p.date>=s.dueStart) && (!s.dueEnd || p.date<=s.dueEnd))) return false;
    if (s.currency && r.currency!==s.currency || s.onlyStarred && !s.stars.includes(r.ref)) return false;
    if (s.min && (r.total==null || r.total<Math.round(Number(s.min)*scale)) ||
        s.max && (r.total==null || r.total>Math.round(Number(s.max)*scale))) return false;
    const tags = r.organization?.tags ?? '';
    if (s.assignee && s.assignee!==r.organization?.assignee) return false;
    if (s.tag && !matchesSearch(s.tag,tags)) return false;
    if (s.text && !matchesSearch(s.text,r.ref,r.party,r.event?.customerOrder,r.event?.purchaseOrder,r.supplierBill,r.supplierGroup,tags,
      r.delivery?.ref,r.original,r.stockBill?.order,r.stockBill?.notes.join(' '))) return false;
    if (s.bill && !matchesSearch(s.bill,r.supplierBill)) return false;
    if (s.supplierGroup && !matchesSearch(s.supplierGroup,r.supplierGroup)) return false;
    if (s.order && !matchesSearch(s.order,r.event?.purchaseOrder,r.stockBill?.order)) return false;
    if (s.client && !matchesSearch(s.client,r.party)) return false;
    if (s.item && !(r.event?.lines ?? [r.event]).some(line=>{
      const item = items.get(line?.item);
      return matchesSearch(s.item,line?.item,item?.name,item?.barcode,line?.flock);
    })) return false;
    return true;
  });
  const collator = new Intl.Collator(globalThis.document?.documentElement.lang || 'ar',{numeric:true});
  const sort = s.sort==='status' ? 'statusText' : s.sort;
  filtered.sort((a,b)=>{
    const diff = ['total','balance','overdue','discounted','netPaid'].includes(sort) ? (a[sort]??0)-(b[sort]??0)
      : collator.compare(a[sort]??'',b[sort]??'');
    return (s.desc?-1:1)*(diff || collator.compare(a.ref,b.ref));
  });
  const totals = {net:0,total:0,tax:0,paid:0,balance:0,overdue:0};
  for (const row of filtered) if (row.kind==='posted' || row.kind==='adjustment') {
    for (const key of Object.keys(totals)) totals[key] += row[key] ?? 0;
  }
  const selected = filtered.filter(r=>s.selection.has(r.ref));
  return {rows:filtered,all:rows,customers,cutoff,period,status,party,totals,selected,
    visible:filtered.slice(0,s.limit),currencies:[...new Set(rows.map(r=>r.currency))]};
}

export function exportSales(ctx,report) {
  const {tr,state,csv} = ctx;
  const rows = report.selected.length ? report.selected : report.rows;
  const writeOff = rows.some(r=>r.writtenOff);
  const foreignWriteOff = rows.some(r=>r.foreign?.writtenOff);
  const terms = rows.some(r=>r.termRef);
  const discounts = rows.some(r=>r.discounted || r.paymentSchedule?.some(p=>p.discountType)) ||
    ctx.sales?.columns?.some(key=>['discounted','netPaid'].includes(key));
  const original = discounts && rows.some(r=>r.foreign);
  const discountLabels = [tr('الخصم المطبق'),tr('المسدد بعد الخصم')];
  const discountedAmounts = (row,scale) => row.netPaid==null ? ['',''] : [row.discounted/scale,row.netPaid/scale];
  const scale = moneyScale(state);
  const amount = n=>n==null ? '' : n/scale;
  const purchase = ctx.view==='purchase-invoices';
  return csv(ctx.view,[tr('الفاتورة'),purchase?tr('المورد'):tr('العميل'),tr('الحالة'),tr('تاريخ الترحيل'),tr('تاريخ الاستحقاق'),
    tr('العملة'),tr('المبلغ بعملة الفاتورة'),tr('العملة الأساسية'),tr('قبل الضريبة'),tr('الضريبة'),tr('الإجمالي'),
    tr('المرتجعات'),tr('صافي الإشعارات'),tr('المسدد'),tr('الباقي'),tr('المبلغ المتأخر'),purchase?tr('إشعار الاستلام'):tr('إشعار التسليم'),tr('المكلّف'),tr('الوسوم'),
    ...(writeOff?[tr('المبلغ المشطوب'),tr('قيد شطب')]:[]),
    ...(foreignWriteOff?[tr('المبلغ المشطوب بعملة الفاتورة')]:[]),
    ...(terms?[tr('شرط سداد'),tr('أقرب استحقاق مفتوح')]:[]),
    ...(discounts?discountLabels:[]),
    ...(original?discountLabels.map(label=>label+' · '+tr('بعملة الفاتورة')):[]),
    ...(purchase?[tr('رقم فاتورة المورد'),tr('تاريخ فاتورة المورد'),tr('أمر الشراء'),tr('سبب التعليق'),tr('تاريخ رفع التعليق'),tr('مجموعة الموردين')]:[])],
    rows.map(r=>[r.ref,r.party,r.statusText,r.date,r.dueDate??'',r.currency,
      r.foreign ? r.foreign.total/10**r.foreign.precision : amount(r.total),baseCurrency(state),
      ...['net','tax','total','returned','adjusted','paid','balance','overdue'].map(key=>amount(r[key])),
      r.stockBill?.notes.join(' · ') ?? r.delivery?.ref ?? '',r.assignee??'',r.organization?.tags ?? '',
      ...(writeOff?[amount(r.writtenOff),r.writeOffRef ?? '']:[]),
      ...(foreignWriteOff?[r.foreign ? (r.foreign.writtenOff || 0)/10**r.foreign.precision : amount(r.writtenOff)]:[]),
      ...(terms?[r.termRef ?? '',r.nextDueDate ?? '']:[]),
      ...(discounts?discountedAmounts(r,scale):[]),
      ...(original?discountedAmounts(r.foreign ?? r,r.foreign ? 10**r.foreign.precision : scale):[]),
      ...(purchase?[r.supplierBill??'',r.billDate??'',r.stockBill?.order??r.event?.purchaseOrder??'',r.hold?.reason??'',r.releaseDate??'',r.supplierGroup??'']:[])]));
}
