import { baseCurrency } from '../../../../public/base-currency.js';
import { dimensionKey } from '../../../../public/accounting-dimensions.js';
import { accountLabel } from '../ledger/account-scope.js';
import { setupFields } from '../ledger/templates.js';
import { paymentAccounts } from './bank-defaults.js';
import { paymentCategoryFields } from './withholding.js';

export const direction = type => type==='receive' ? 'ar' : type==='pay' ? 'ap' : '';

export function entryForm(ctx,type,source,party,action) {
  const {state,tr,E,field,formHTML,df,tf,nf,sf,newRef,noteField,defaultDate} = ctx;
  const base = baseCurrency(state);
  const draft = action==='draft', copy = action==='copy';
  const active = state.chartOfAccounts.filter(a=>!a.isGroup && !a.disabled && !a.frozen);
  const choice = a=>[a.code,accountLabel(a)];
  const cash = active.filter(a=>a.cash).map(choice);
  const expenses = active.filter(a=>a.group==='expense' && a.manual).map(choice);
  const setup = setupFields('pay',ctx);
  const tax = setup.find(f=>f.name==='taxTemplate');
  const mode = setup.find(f=>f.name==='paymentMode');
  const dimensions = setup.filter(f=>!['taxTemplate','paymentMode'].includes(f.name));
  const book = setupFields('journal',ctx).find(f=>f.name==='book');
  if (book) dimensions.push(book);
  const saved = {...source};
  for (const [key,value] of Object.entries(source.dimensions ?? {})) saved[dimensionKey(key)] = value;
  const preset = f=>({...f,value:saved[f.name] ?? f.value});
  const method = state.setup.find(row=>row.ref===(source.paymentMode ?? mode?.value));
  const date=!copy && source.date || defaultDate(type);
  const initial=paymentAccounts(state,type,source,method,action,date);
  const fields = [
    sf('type',tr('نوع السند'),[['receive',tr('قبض')],['pay',tr('دفع')],['transfer',tr('تحويل داخلي')]],type),
    {...tf('ref',tr('رقم المستند'),draft || action==='split' ? source.ref : newRef('PAY')),maxLength:80},
    df('date',tr('تاريخ الترحيل'),date),
    {...tf('party',tr('الطرف'),party?.name ?? source.party ?? ''),partyKey:party?.key ?? source.partyKey,partyType:'advance'},
    ...(mode ? [preset(mode)] : []),
    sf('cashAccount',tr('الحساب النقدي'),cash,initial.cashAccount,true,tr('الرصيد الدفتري')),
    sf('toAccount',tr('إلى حساب'),cash,source.toAccount,true,tr('الرصيد الدفتري')),
  ];
  const wallets = state.fx?.accounts ?? [];
  const rates = [...(state.fx?.rates ?? [])].sort((a,b)=>b.date.localeCompare(a.date))
    .map(r=>[r.ref,[r.currency,r.fxRate,r.date,r.ref].join(' · ')]);
  if (wallets.length || source.fxAccount) {
    fields.push({...sf('fxAccount',tr('حساب العملة'),wallets.map(a=>[a.ref,a.currency+' · '+a.fxName]),
      initial.fxAccount,false,tr('رصيد العملة')),emptyLabel:base});
    fields.push(sf('paymentRateRef',tr('سعر صرف عملة السداد'),rates,initial.paymentRateRef));
  }
  fields.push(nf('amount',tr('المبلغ'),source.amount),
    nf('receivedAmount',tr('المبلغ المستلم'),source.receivedAmount ?? source.amount),
    sf('feeAccount',tr('حساب رسوم التحويل'),expenses,source.feeAccount || state.professional?.find(r=>r.kind==='company')?.bankChargesAccount));
  const grid = items=>'<div class="form-grid">'+items.map(field).join('')+'</div>';
  const section = (title,content,open=false,attrs='')=>'<details class="pe-section" '+attrs+(open?' open':'')+'>'+
    '<summary>'+E(title)+'</summary>'+content+'</details>';
  const currency = new Set([base,...state.invoices.map(i=>i.foreign?.currency).filter(Boolean)]);
  const selector = [
    sf('invoiceCurrency',tr('عملة الفاتورة'),[...currency].map(code=>[code,code]),base),
    sf('settlementRateRef',tr('سعر صرف الفاتورة'),rates,source.settlementRateRef),
  ];
  const center = dimensions.find(f=>f.name==='center');
  const filters = [
    tf('invoiceSearch',tr('رقم الفاتورة')+' / '+tr('رقم فاتورة المورد'),'',false),
    df('from',tr('من تاريخ'),'',false),df('to',tr('إلى تاريخ'),'',false),
    df('dueFrom',tr('الاستحقاق من'),'',false),df('dueTo',tr('الاستحقاق إلى'),'',false),
    {...nf('minimum',tr('الحد الأدنى للرصيد')),required:false},
    {...nf('maximum',tr('الحد الأعلى للرصيد')),required:false},
    ...(center ? [{...center,name:'invoiceCenter',value:'',required:false}] : []),
  ];
  const references = '<fieldset class="pe-refs" data-pe-references>'+
    '<div class="pe-bar"><h3>'+E(tr('المراجع'))+'</h3>'+
    '<button class="btn small" type="button" data-pe-outstanding>'+E(tr('جلب الفواتير المستحقة'))+'</button>'+
    '<button class="btn small ghost" type="button" data-pe-clear>'+E(tr('مسح المراجع'))+'</button></div>'+
    '<div class="pe-tools">'+grid(selector)+
    '<label class="checkbox-row"><input type="checkbox" name="allocate" checked>'+E(tr('توزيع المبلغ تلقائيًا'))+'</label></div>'+
    section(tr('تصفية الفواتير'),grid(filters)+
      '<button class="btn small" type="button" data-pe-reset>'+E(tr('إعادة ضبط'))+'</button>')+
    '<div data-pe-rows></div><p class="caption" role="status" data-pe-hint></p></fieldset>';
  const amounts = '<div class="pe-summary" data-pe-summary aria-live="polite"></div>'+
    '<p class="caption" data-pe-info></p>';
  const taxes = section(tr('الاستقطاع'),grid([...paymentCategoryFields(ctx,source),...(tax?[preset(tax)]:[]),
    {...nf('withholdingRate',tr('نسبة الاستقطاع'),source.withholdingRate,'0.01'),max:99.99,required:false}]),
    !!source.withholdingRate || !!source.withholdingCategory,'data-pe-tax');
  const bank = grid([
    {...tf('referenceNo',tr('الرقم المرجعي'),copy?'':source.referenceNo,false),maxLength:140},
    df('referenceDate',tr('تاريخ المرجع'),copy?'':source.referenceDate,false),
  ]);
  const other = dimensions.length ? section(tr('الأبعاد المحاسبية'),grid(dimensions.map(preset)),
    dimensions.some(f=>f.required || saved[f.name])) : '';
  const controls = '<input hidden name="direction" value="'+direction(type)+'">'+
    '<textarea hidden name="allocationDraft"></textarea><p class="caption" data-pe-party-bank hidden></p>';
  return formHTML('acc-payments-entry',fields,controls+references+taxes+amounts+
    '<div class="pe-bank">'+bank+'</div>'+other+field({...noteField(),value:source.note || ''}));
}
