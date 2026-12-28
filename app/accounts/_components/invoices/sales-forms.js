import { currencyPrecision } from '../../../../public/base-currency.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { accountLabel } from '../ledger/account-scope.js';
import { salesColumns } from './sales-list.js';
import { invoiceMoney } from './print.js';

const receivableKeys = ['customerGroup','territory','salesPerson','salesPartner'];
const payableKeys = ['supplierGroup'];

export function listSettings(ctx) {
  const {tr,E,sales:s,dialog,formHTML} = ctx;
  const fields = Object.entries(salesColumns(tr,s.purchase)).map(([key,label])=>
    '<label class="checkbox-row"><input type="checkbox" name="'+key+'"'+(s.columns.includes(key)?' checked':'')+
    (['party','ref'].includes(key)?' disabled':'')+'> '+E(label)+'</label>');
  dialog(tr('إعدادات القائمة'),tr('تُحفظ اختيارات العرض في هذا المتصفح لحسابك ومزرعتك فقط.'),
    formHTML('acc-sales-settings',[],'<fieldset class="si-columns"><legend>'+E(tr('الأعمدة الظاهرة'))+
      '</legend>'+fields.join('')+'</fieldset>'));
}

function paymentFields(ctx,rows) {
  const {state,tr,sf} = ctx;
  const cash = state.chartOfAccounts.filter(a=>a.cash && !a.disabled && !a.frozen).map(a=>[a.code,accountLabel(a)]);
  const modes = state.setup.filter(a=>a.type==='payment_mode').map(a=>[a.ref,a.name]);
  const wallets = state.fx?.accounts ?? [];
  const fields = [
    sf('cashAccount',tr('الحساب النقدي'),cash,state.accountingSettings.cashAccount),
    sf('paymentMode',tr('طريقة الدفع'),modes,'',false),
  ];
  if (wallets.length) fields.push(sf('fxAccount',tr('حساب العملة'),wallets.map(w=>[w.ref,w.currency+' · '+w.fxName]),'',false));
  const rates = (state.fx?.rates ?? []).filter(r=>r.purpose!==(ctx.sales.purchase?'sell':'buy')).reverse();
  const quote = r=>[r.ref,[r.date,r.currency,r.fxRate,r.ref].join(' · ')];
  if (rows[0].foreign) fields.push({...sf('settlementRateRef',tr('سعر الصرف'),
    rates.filter(r=>r.currency===rows[0].currency).map(quote),'',false),emptyLabel:tr('سعر كل فاتورة')});
  if (wallets.length) fields.push(sf('paymentRateRef',tr('سعر صرف عملة السداد'),rates.map(quote),'',false));
  return fields;
}

function preparePayment(ctx,form,rows) {
  const {state,F} = ctx;
  const {fxAccount,cashAccount,paymentRateRef} = form.elements;
  const precision = rows[0].foreign?.precision ?? currencyPrecision(state);
  const update = ()=>{
    const wallet = state.fx?.accounts.find(w=>w.ref===fxAccount?.value);
    cashAccount.disabled = !!wallet;
    if (paymentRateRef) {
      const other = wallet && wallet.currency!==rows[0].currency;
      paymentRateRef.closest('.field').hidden = paymentRateRef.disabled = !other;
      paymentRateRef.required = !!other;
      const available = new Set(state.fx.rates.filter(r=>r.currency===wallet?.currency && r.date<=form.elements.date.value).map(r=>r.ref));
      for (const option of paymentRateRef.options) if (option.value)
        option.hidden = option.disabled = !available.has(option.value);
      if (!available.has(paymentRateRef.value)) paymentRateRef.value = '';
    }
    const sum = rows.reduce((n,_,i)=>n+(minorUnits(form.elements['amount'+i].value,precision) ?? 0),0);
    form.querySelector('[data-sales-total]').textContent = F(sum/10**precision,precision)+' '+rows[0].currency;
  };
  for (const name of ['input','change','draft-restored']) form.addEventListener(name,update);
  update();
}

export function salesBatchForm(ctx,action,rows) {
  const {tr,E,dialog,formHTML,field,nf,tf,df,table,defaultDate,newRef,noteField} = ctx;
  if (!rows.length) throw Error(tr('حدّد فاتورة أولًا.'));
  const {purchase} = ctx.sales;
  const payment = action==='payment', delivery = action==='delivery';
  const holdAction = ['hold','release','reschedule'].includes(action);
  const draft = action==='submit' || action==='delete';
  const tag = action==='tag', assign = action==='assign';
  const reportKeys = purchase && action==='payable' ? payableKeys :
    !purchase && action==='receivable' ? receivableKeys : null;
  const titles = {payment:tr('تسجيل دفعة'),delivery:purchase?tr('إشعار الاستلام'):tr('إشعار التسليم'),
    hold:tr('تعليق السداد'),reschedule:tr('تغيير تاريخ رفع التعليق'),release:tr('رفع التعليق'),cancel:tr('إلغاء الفواتير'),
    delete:tr('حذف المسودة'),assign:tr('تكليف'),submit:tr('اعتماد المسودات'),tag:tr('إضافة وسوم'),
    receivable:tr('بيانات الذمم المدينة'),payable:tr('بيانات الذمم الدائنة')};
  if (rows.length>(draft?50:100)) throw Error(draft ? tr('حدّد 50 مسودة كحد أقصى.') : tr('حدّد 100 فاتورة كحد أقصى.'));
  if (payment && rows.some(r=>r.key!==rows[0].key || r.currency!==rows[0].currency))
    throw Error(purchase?tr('اختر فواتير مفتوحة لمورد واحد وبعملة واحدة.'):tr('اختر فواتير مفتوحة لعميل واحد وبعملة واحدة.'));
  if (delivery && rows.some(r=>r.party!==rows[0].party))
    throw Error(purchase?tr('اختر فواتير لمورد واحد.'):tr('اختر فواتير لعميل واحد.'));
  const fields = [];
  let suggestions = '';
  if (payment || delivery) {
    const min = rows.reduce((last,r)=>r.date>last?r.date:last,ctx.state.start);
    const current = defaultDate(purchase?'pay':'receive');
    fields.push({...tf('ref',tr('رقم المستند'),newRef(payment?'PAY':purchase?'PR':'DEL')),maxLength:72},
      {...df('date',tr('تاريخ الحركة'),min>current?min:current),min});
    if (payment) fields.push(...paymentFields(ctx,rows));
    fields.push(noteField());
  } else if (reportKeys) {
    const labels = purchase ? [tr('مجموعة الموردين')] :
      [tr('مجموعة العملاء'),tr('المنطقة'),tr('مندوب المبيعات'),tr('شريك المبيعات')];
    const assignments = purchase ? ctx.state.purchaseOrganization : ctx.state.salesOrganization;
    for (const [i,key] of reportKeys.entries()) {
      const choices = new Set((assignments ?? []).map(o=>o[key]).filter(Boolean));
      const list = choices.size ? 'si-'+key : '';
      if (list) suggestions += '<datalist id="'+list+'">'+
        [...choices].sort().map(value=>'<option value="'+E(value)+'"></option>').join('')+'</datalist>';
      const current = rows.length===1 ? rows[0].organization?.[key] : '';
      const help = purchase ? tr('افصل بين مستويات المجموعة بعلامة /') : '';
      fields.push({...tf(key,labels[i],current,false,help),maxLength:120,list,full:purchase});
    }
    if (purchase && rows.length===1)
      fields.push({...tf('supplierTaxId',tr('الرقم الضريبي للمورد'),rows[0].organization?.supplierTaxId || '',false),maxLength:32,full:true});
  } else if (action==='hold' || action==='reschedule') {
    const selectedDate = rows.length===1 ? rows[0].releaseDate : '';
    const current = ctx.state.mode==='live'?ctx.today():new Date(Date.UTC(...ctx.month.split('-').map(Number),0)).toISOString().slice(0,10);
    const min = new Date(Date.parse(current)+86400000).toISOString().slice(0,10);
    fields.push({...df('releaseDate',tr('تاريخ رفع التعليق'),selectedDate || '',false),min,
      hint:tr('اترك التاريخ فارغًا لإبقاء الفاتورة معلّقة حتى رفع التعليق يدويًا.'),full:true});
    if (action==='hold') fields.push({...tf('reason',tr('سبب التعليق')),type:'textarea',maxLength:500,full:true});
  } else if (action==='cancel') fields.push({...tf('reason',tr('سبب الإلغاء')),type:'textarea',maxLength:500,full:true});
  else if (assign) fields.push({...ctx.sf('assignee',tr('المكلّف'),
    (ctx.state.salesAssignees ?? []).map(a=>[a.username,a.name+' · '+a.username]),
    rows.length===1 ? rows[0].organization?.assignee : '',false),emptyLabel:tr('إلغاء التكليف'),full:true});
  else if (tag) fields.push({...tf('tags',tr('الوسوم'),rows.length===1 ? rows[0].organization?.tags : '',false,tr('افصل الوسوم بفاصلة أو اترك الحقل فارغًا لإزالتها.')),full:true});
  const review = table([tr('الفاتورة'),purchase?tr('المورد'):tr('العميل'),tr('التاريخ'),
    ...(holdAction?[tr('الباقي'),tr('سبب التعليق'),tr('تاريخ رفع التعليق')]:[]),...(payment?[tr('الباقي'),tr('المبلغ')]:[])],
    rows.map((row,i)=>{
      const line = [E(row.ref),E(row.party),E(row.date)];
      if (holdAction) line.push(ctx.M(row.balance),E(row.hold?.reason || '—'),E(row.releaseDate || '—'));
      if (payment) {
        const precision = row.foreign?.precision ?? currencyPrecision(ctx.state);
        const amount = ((row.foreign ?? row).balance/10**precision).toFixed(precision);
        const step = 10**(-precision);
        line.push(invoiceMoney(ctx,row.foreign)((row.foreign ?? row).balance),
          field({...nf('amount'+i,row.ref,amount,String(step),step),max:amount}));
      }
      return line;
    }),{compact:true});
  const hint = draft ? (action==='delete'?tr('سيتم حذف المسودات المحددة.'):tr('يؤثر الاعتماد في المخزون والذمم.')) :
    holdAction ? (action==='release'?tr('سيُتاح السداد مجددًا للفواتير المحددة.'):tr('يُمنع السداد ومطابقة الدفعات المقدمة أثناء التعليق.')) :
    delivery ? (purchase?tr('يوثّق الإشعار الاستلام دون إضافة الكميات إلى المخزون مرة أخرى.'):
      tr('يرتبط الإشعار بالفواتير دون خصم الكميات من المخزون مرة أخرى.')) :
    reportKeys ? rows.length===1 ? rows[0].ref : tr('عند تحديد عدة فواتير، تُحدّث الحقول المعبأة فقط.') :
    tag || assign ? tr('تُطبّق التغييرات على جميع الفواتير المحددة.') :
    payment ? (purchase?tr('تُسجّل المبالغ بعملة الفاتورة ويُنشأ سند صرف لكل فاتورة.'):
      tr('تُسجّل المبالغ بعملة الفاتورة ويُنشأ سند قبض لكل فاتورة.')) : tr('ستُعكس آثار الفواتير المحددة بعد التحقق من ارتباطاتها.');
  const id = 'acc-sales-'+action;
  dialog(titles[action],hint,formHTML(id,fields,suggestions+'<div class="si-review">'+review+'</div>'+
    (payment ? '<p class="si-sum">'+E(tr('الإجمالي'))+' <bdi dir="ltr" data-sales-total></bdi></p>':'')));
  const form = document.getElementById(id);
  const submit = form.querySelector('[type=submit]');
  submit.textContent = reportKeys ? tr('حفظ') : titles[action];
  if (purchase) form.dataset.purchase = 'yes';
  form.salesRows = rows.map(r=>({ref:r.ref,version:tag || assign || reportKeys ? r.organization?.version ?? 0 : r.event?.version}));
  if (reportKeys && rows.length>1) {
    const update = ()=>{submit.disabled=!reportKeys.some(key=>form.elements[key].value.trim());};
    for (const event of ['input','change','draft-restored']) form.addEventListener(event,update);
    update();
  }
  if (payment) preparePayment(ctx,form,rows);
}

export function salesRequest(form,raw) {
  const command = form.id.slice('acc-sales-'.length);
  const {ref,date,note,reason,cashAccount,fxAccount,paymentMode,settlementRateRef,paymentRateRef} = raw;
  const invoices = form.salesRows?.map(r=>r.ref);
  const purchase = form.dataset.purchase==='yes';
  const prefix = purchase?'accounting/purchase-':'accounting/sales-';
  const receipt = prefix+(purchase?'receipt':'delivery');
  switch (command) {
    case 'hold': case 'release': case 'reschedule':
      return ['accounting/purchase-hold',{invoices,action:command,reason,releaseDate:raw.releaseDate}];
    case 'submit': case 'delete': return [prefix+'draft',{action:command,
      drafts:form.salesRows.map(({ref,version})=>({originalRef:ref,version}))}];
    case 'payment': return [prefix+'payment',{ref,date,note,cashAccount,fxAccount:fxAccount || undefined,
      paymentMode:paymentMode || undefined,settlementRateRef:settlementRateRef || undefined,paymentRateRef:paymentRateRef || undefined,
      entries:invoices.map((invoice,i)=>({invoice,amount:raw['amount'+i]}))}];
    case 'tag': case 'assign': return [prefix+'organize',{entries:form.salesRows,
      ...(command==='tag'?{tags:raw.tags}:{assignee:raw.assignee})}];
    case 'payable': case 'receivable': {
      if (purchase !== (command==='payable')) throw Error(form.id);
      const entries = form.salesRows;
      const changes = (purchase?payableKeys:receivableKeys).filter(key=>entries.length===1 || raw[key]?.trim());
      if (purchase && entries.length===1 && raw.supplierTaxId!==undefined) changes.push('supplierTaxId');
      return [prefix+'organize',{entries,...Object.fromEntries(changes.map(key=>[key,raw[key]]))}];
    }
    case 'delivery': return [receipt,{ref,date,invoices,note}];
    case 'cancel': return [prefix+'cancel',{invoices,reason}];
    case 'delivery-cancel': return [receipt+'-cancel',{ref:form.dataset.ref,reason}];
    default: throw Error(form.id);
  }
}
