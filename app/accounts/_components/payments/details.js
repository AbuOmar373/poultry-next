import { baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';
import { cashMovementKey } from '../../../../public/bank-fx.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { matchableAdvances } from '../parties/matching.js';
import { paymentAmount } from './list.js';
import { paymentColumns } from './register.js';
import { printTemplates } from '../banking/cheque-templates.js';
import { preview } from '../banking/cheque-print.js';

function receipt(ctx,row,print) {
  const {state,tr,E,F,M,list,table,btn} = ctx;
  const {event,kind,ref,parts} = row;
  const company = state.professional?.find(d=>d.kind==='company')?.name || state.name;
  const base = baseCurrency(state);
  const baseValue = n=>M(n)+' '+E(base);
  const item = (value,currency=row.currency)=>'<bdi dir="ltr">'+E(value+' '+currency)+'</bdi>';
  const document = id=>print?E(id):btn(id,'detail',id,'small ghost');
  const summary = [[tr('رقم المستند'),E(ref)],[tr('تاريخ الترحيل'),E(row.date)],
    [tr('الحالة'),E(row.statusText)],...(!row.transfer?[[row.partyType,E(row.party)]]:[]),
    [tr('مدفوع من'),E(row.from || '—')],[tr('مدفوع إلى'),E(row.to || '—')],
    [tr('المبلغ المدفوع'),paymentAmount(ctx,row)]];
  if (row.transfer && event.receivedAmount) summary.push([tr('المبلغ المستلم'),item(event.receivedAmount)]);
  if (event.feeAccount) {
    const received = minorUnits(event.receivedAmount,row.digits);
    summary.push([tr('حساب الرسوم'),E(event.feeAccount)]);
    if (received!=null && row.amount!=null) summary.push([tr('الرسوم'),baseValue(row.amount-received)]);
  }
  if (kind==='posted' && !row.transfer) {
    if (row.discount) summary.push([tr('خصم السداد المبكر'),baseValue(row.discount)]);
    if (row.tax) summary.push([tr('الاستقطاع'),baseValue(row.tax)]);
    summary.push([tr('صافي السداد'),baseValue(row.net)]);
    if (event.allocatedAmount) summary.push([tr('المبلغ المخصص عند الاعتماد'),item(event.allocatedAmount)]);
    if (row.unallocated || Number(event.unallocatedAmount)) summary.push([tr('غير مخصص'),baseValue(row.unallocated)]);
  }
  const metadata = [[tr('طريقة الدفع'),row.mode],[tr('رقم الشيك أو المرجع'),row.referenceNo],[tr('تاريخ المرجع'),row.referenceDate],
    [tr('مركز التكلفة'),event.center],[tr('الدفتر المالي'),event.book],...Object.entries(event.dimensions ?? {}),
    [tr('ملاحظة / سبب الحركة'),row.note],[tr('أُنشئ من'),event.amendedFrom],[tr('سبب الإلغاء'),event.voidReason],
    [tr('أنشأه'),event.author],[tr('آخر تعديل'),event.modified]];
  if (!print) metadata.push([tr('المكلّف'),row.assignee],[tr('الوسوم'),row.tags]);
  for (const [label,value] of metadata) if (value) summary.push([label,E(value)]);
  let content = '<h2>'+E(company)+'</h2><h3>'+E(row.type)+' · '+E(ref)+'</h3>'+list(summary);
  if (row.entries.length) {
    const bills = new Map(state.invoices.map(d=>[d.ref,d]));
    const scheduled=row.entries.some(r=>r.installmentNo || bills.get(r.invoice)?.paymentSchedule?.length);
    const showNet=scheduled && kind==='posted';
    const legs=new Map(parts.map(part=>[part.e.ref,part]));
    content += table([tr('الفاتورة'),...(scheduled?[tr('القسط')]:[]),tr('المبلغ بعملة الفاتورة'),
      ...(row.discount?[tr('الخصم المطبق')]:[]),...(showNet?[tr('صافي السداد')]:[]),tr('سعر الصرف'),tr('المرجع'),tr('الحالة')],
      row.entries.map(({invoice,amount,installmentNo},i)=>{
        const part = legs.get(row.refs[i]),bill = bills.get(invoice);
        const currency=bill?.foreign?.currency ?? base, digits=bill?.foreign?.precision ?? currencyPrecision(state);
        const allocations=bill?.paymentAllocations?.filter(a=>a.ref===part?.e.ref);
        const indexes=installmentNo || allocations?.map(a=>a.installmentNo).join('، ');
        const discount=part?.e.postedAllocation?.discounted ?? part?.fx?.discounted ?? 0;
        const payment=part?.e.postedAllocation;
        const net=payment?.paymentAmount!=null?payment.paymentAmount-(payment.paymentTax ?? 0):part?.fx?.paymentNet ?? part?.value;
        return [bill ? document(invoice) : E(invoice || '—'),...(scheduled?[E(indexes ||
          (bill?.paymentSchedule?.length?tr('تلقائي حسب أقدم استحقاق'):'—'))]:[]),item(amount || '—',currency),
          ...(row.discount?[item(F(discount/10**digits,digits),currency)]:[]),
          ...(showNet?[net==null?'—':item(F(net/10**row.digits,row.digits))]:[]),
          E(part?.fx?.fxRate || '—'),part ? document(part.e.ref) : '—',
          part ? E(part.detached?tr('فُك الارتباط'):tr('مرتبط')) : E(row.statusText)];
      }),{compact:true});
  }
  const advances = parts.filter(p=>p.advance);
  if (advances.length) content += table([tr('دفعة مقدمة'),tr('الإجمالي'),tr('الباقي'),tr('المطابقة')],
    advances.map(({advance:a,allocations})=>{
      const f = a.foreign || a;
      const digits = f.precision ?? currencyPrecision(state);
      const value = n=>item(F(n/10**digits,digits),f.currency || base);
      return [document(a.ref),value(f.total),value(f.balance),allocations.map(link=>document(link.invoice || link.ref)+
        (state.collections.detached?.includes(link.ref)?' · '+E(tr('فُك الارتباط')):'')).join('، ') || '—'];
    }),{compact:true});
  const exchanges = parts.filter(p=>p.fx || p.movement);
  if (exchanges.length) content += table([tr('المرجع'),tr('سعر صرف حساب السداد'),tr('فرق صرف الفاتورة'),tr('فرق صرف المحفظة')],
    exchanges.map(p=>[document(p.e.ref),E(p.fx?.paymentFxRate || state.fx.rates.find(r=>r.ref===p.movement?.rateRef)?.fxRate || '1'),
      baseValue(p.detached?0:p.fx?.realized || 0),baseValue(p.fx?.walletRealized ?? p.movement?.realized ?? 0)]),{compact:true});
  return '<article class="acc-invoice pe-receipt">'+content+'</article>';
}

function banking(ctx,row) {
  const {tr,table,btn,E,M,F,state} = ctx;
  if (!row.bank.length) return '';
  const lines = row.bank.map(m=>{
    const cheque = row.parts.find(p=>p.e.ref===m.ref)?.cheque;
    const wallet = m.fxAccount && state.fx.accounts.find(w=>w.ref===m.fxAccount);
    const amount = wallet ? Math.abs(m.units)/10**(3-wallet.precision) : Math.abs(m.credit-m.debit);
    const remaining = m.clearance ? 0 : amount-(m.allocatedAmount || 0);
    const value = n=>wallet?E(F(n/10**wallet.precision,wallet.precision)+' '+wallet.currency):M(n);
    const action = m.clearance ? btn(m.clearance.ref,'detail',m.clearance.ref,'small ghost')+' · '+E(m.clearance.date) :
      cheque && ctx.today()<cheque.chequeDate ? E(tr('قيد المطابقة')) :
      wallet ? cheque ? btn(tr('مطابقة'),'acc-banking-clear',cheque.ref,'small') : btn(tr('مطابقة'),'acc-fx-clear',m.ref,'small') :
        btn(tr('مطابقة'),'acc-clear',cashMovementKey(m.account,m.ref,m.lineNo),'small');
    return [btn(m.ref,'detail',m.ref,'small ghost'),E(m.fxAccount || m.account),value(amount),value(remaining),action];
  });
  return '<h3>'+E(tr('المطابقة البنكية'))+'</h3>'+table([tr('المرجع'),tr('الحساب'),tr('المبلغ'),tr('الباقي'),tr('المطابقة')],lines,{compact:true});
}

// Print the single bank side of a posted receipt or disbursement. Invoice
// equivalents are in the base currency and must not be used for FX cheques.
export function paymentCheque(r) {
  if (r.kind!=='posted' || r.transfer || !r.party || r.party==='—' || !r.parts.length ||
      r.parts.length!==r.refs.length || r.parts.some(p=>p.cheque || p.bank.length!==1)) return;
  const {fxAccount,cashAccount}=r.event;
  const payee=r.event.party || r.parts[0].doc?.party || r.party;
  if (r.parts.some(p=>p.doc?.party && p.doc.party!==payee)) return;
  const account=fxAccount || cashAccount || '111';
  let net=0;
  for (const {bank:[m]} of r.parts) {
    if ((fxAccount ? m.fxAccount : m.account)!==account) return;
    const signed=fxAccount ? m.units/10**(3-r.digits) : m.debit-m.credit;
    if (!Number.isSafeInteger(signed) || (r.side==='ar'?signed<=0:signed>=0)) return;
    net+=Math.abs(signed);
  }
  if (!Number.isSafeInteger(net)) return;
  return {payee,chequeNo:r.referenceNo || r.ref,chequeDate:r.referenceDate || '',
    net,paymentCurrency:r.currency,paymentPrecision:r.digits,...(fxAccount?{fxAccount}:{cashAccount:account})};
}

export function paymentChequePreview(ctx,row) {
  const cheque=row && paymentCheque(row);
  const template=printTemplates(ctx.state,true).at(-1);
  if (template && cheque) return preview(ctx,template,cheque,true);
}

export function paymentDetails(ctx,r) {
  const {tr,state,dialog,btn,link} = ctx;
  const tools = [];
  const action = (label,name,css='small')=>btn(label,'acc-payments-'+name,r.ref,css);
  if (r.kind==='draft') tools.push(action(tr('تعديل'),'draft'),action(tr('اعتماد'),'submit','small primary'));
  if (r.canCopy) tools.push(action(tr('تكرار'),'copy'));
  if (r.kind==='cancelled' && r.canCopy && !r.successor) tools.push(action(tr('تعديل بعد الإلغاء'),'amend','small primary'));
  if (r.successor) tools.push(btn(r.successor,'acc-payments-open',r.successor,'small'));
  if (r.kind==='posted') {
    if (state.chequeTemplates?.some(t=>t.format) && paymentCheque(r))
      tools.push(action(tr('طباعة شيك'),'cheque'));
    for (const {cheque} of r.parts) if (cheque)
      tools.push(btn(tr('طباعة شيك')+' · '+cheque.chequeNo,'acc-banking-print',cheque.ref,'small'));
    const available = r.unallocated ? matchableAdvances(state) : new Set();
    const invoices = new Set(r.entries.map(e=>e.invoice));
    for (const notice of state.collections.reminders ?? []) if (invoices.has(notice.invoice))
      tools.push(btn((ctx.TYPE[notice.type] || tr('معاينة'))+' · '+notice.ref,'acc-collections-preview',notice.ref,'small'));
    for (const p of r.parts) {
      if (p.unlink) tools.push(btn(tr('فك ارتباط سند')+' · '+p.e.invoice+
        (p.e.installmentNo?' · '+tr('القسط')+' '+p.e.installmentNo:''),'acc-collections-unlink_payment',p.e.ref,'small'));
      const a = p.advance;
      if (a?.balance) {
        if (available.has(a.ref)) tools.push(btn(tr('مطابقة دفعة')+' · '+a.ref,'acc-collections-allocate_advance',a.ref,'small primary'));
        tools.push(btn(tr('رد دفعة مقدمة')+' · '+a.ref,'acc-collections-refund_advance',a.ref,'small'));
      }
      if (p.tax) tools.push(btn(tr('شهادة استقطاع')+' · '+p.e.ref,'acc-collections-certificate',p.e.ref,'small'));
    }
    if (r.key) tools.push(link(r.partySide==='ap'?'suppliers':'customers',r.partySide==='ap'?tr('كشف حساب المورد'):tr('كشف حساب العميل'),
      {party:r.key,period:'all',...(r.partySide==='ap'?{csType:r.partyKind}:{})},'btn small'));
    for (const ref of r.refs) tools.push(link('day-book',tr('عرض القيود')+(r.refs.length>1?' · '+ref:''),{day:r.date,voucher:ref},'btn small'));
  }
  if (r.canCancel) tools.push(action(tr('إلغاء السند'),'cancel','small danger'));
  tools.push(action(tr('طباعة'),'print'));
  dialog(r.statusText,r.ref,'<div class="actions si-document-tools">'+tools.join('')+'</div>'+receipt(ctx,r,false)+banking(ctx,r));
}

export function paymentPrint(ctx,rows) {
  const {tr,dialog,btn} = ctx;
  dialog(tr('طباعة'),tr('عدد السندات')+' · '+rows.length,
    '<div class="si-print">'+rows.map(r=>receipt(ctx,r,true)).join('')+'</div><div class="form-foot">'+btn(tr('طباعة'),'acc-print','','primary')+'</div>');
}

export function paymentSettings({E,tr,dialog,formHTML,payments:s}) {
  const choices = Object.entries(paymentColumns(tr)).map(([key,label])=>
    '<label class="checkbox-row"><input type="checkbox" name="'+key+'"'+(s.columns.includes(key)?' checked':'')+
    (['ref','party'].includes(key)?' disabled':'')+'> '+E(label)+'</label>').join('');
  dialog(tr('إعدادات القائمة'),tr('تُحفظ اختيارات العرض في هذا المتصفح لحسابك ومزرعتك فقط.'),
    formHTML('acc-payments-settings',[],'<fieldset class="si-columns"><legend>'+E(tr('الأعمدة الظاهرة'))+'</legend>'+choices+'</fieldset>'));
}

export function paymentBatch(ctx,action,rows) {
  const {tr,dialog,E,state,formHTML,table,tf,sf} = ctx;
  const names = {submit:tr('اعتماد'),delete:tr('حذف المسودة'),cancel:tr('إلغاء السند'),assign:tr('تكليف'),tag:tr('إضافة وسوم')};
  const details = table([tr('المرجع'),tr('الطرف'),tr('تاريخ الترحيل'),tr('المبلغ')],
    rows.map(r=>[E(r.ref),E(r.party),E(r.date),paymentAmount(ctx,r)]),{compact:true});
  const fields = [];
  if (action==='cancel') fields.push({...tf('reason',tr('سبب الإلغاء')),type:'textarea',maxLength:500,full:true});
  if (action==='assign') fields.push({...sf('assignee',tr('المكلّف'),(state.salesAssignees ?? []).map(a=>[a.username,a.name+' · '+a.username]),
    rows.length===1?rows[0].organization?.assignee:'',false),emptyLabel:tr('إلغاء التكليف'),full:true});
  if (action==='tag') fields.push({...tf('tags',tr('الوسوم'),rows.length===1?rows[0].tags:'',false,
    tr('افصل الوسوم بفاصلة أو اترك الحقل فارغًا لإزالتها.')),full:true});
  const id = 'acc-payments-'+action;
  const hint = action==='delete'?tr('سيتم حذف المسودات المحددة.'):action==='cancel'?tr('سيُعكس أثر السند وكل توزيعاته بعد التحقق من الارتباطات.'):
    action==='submit'?tr('يؤثر الاعتماد في الأرصدة والقيود.'):tr('المحدد')+' · '+rows.length;
  dialog(names[action],hint,formHTML(id,fields,'<div class="si-review">'+details+'</div>'));
  const form = document.getElementById(id);
  form.querySelector('[type=submit]').textContent = names[action];
  form.payments = rows.map(r=>({ref:r.ref,version:['tag','assign'].includes(action)?r.organization?.version ?? 0:r.event.version}));
}

export function paymentBatchRequest(form,raw) {
  const action = form.id.slice('acc-payments-'.length);
  const rows = form.payments;
  const path = 'accounting/payment-entry';
  if (action==='cancel') return [path,{action,refs:rows.map(r=>r.ref),reason:raw.reason}];
  if (action==='tag' || action==='assign') return [path,{action:'organize',entries:rows,
    ...(action==='tag'?{tags:raw.tags}:{assignee:raw.assignee})}];
  return [path,{action,drafts:rows.map(({ref,version})=>({originalRef:ref,version}))}];
}
