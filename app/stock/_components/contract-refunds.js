import {currencyPrecision,currencyStep,moneyScale} from '../../../public/base-currency.js';
import {activePurchaseHolds,matchesAdvance} from '../../accounts/_components/parties/matching.js';

const refundId='stock-production-refund-fee';
const matchId='stock-production-match-fee';
const amount=(state,n)=>(n/moneyScale(state)).toFixed(currencyPrecision(state));

// The same credit can be collected partly in cash and partly by offsetting
// subsequent supplier invoices. An unlinked match restores its own balance.
export function creditIndex(state) {
  const {advances,allocations,unlinks}=state.collections;
  const rows=new Map(advances.filter(a=>a.creditInvoice).map(a=>[a.ref,{...a,collected:0,history:[]}]));
  for (const row of allocations) {
    const credit=rows.get(row.source);
    if (!credit) continue;
    if (!row.invoice) credit.collected+=row.value;
    credit.history.push(row);
  }
  for (const row of unlinks) if (rows.has(row.advance))
    rows.get(row.advance).history.push({...row,unlink:true});
  return rows;
}

export function feeBalances(order,index) {
  const result={total:0,collected:0,matched:0,open:0};
  for (const op of order.operations ?? []) {
    const credit=!op.cancelled && index.get(op.creditRef);
    if (!credit) continue;
    result.total+=credit.total;
    result.collected+=credit.collected;
    result.matched+=credit.total-credit.collected-credit.balance;
    result.open+=credit.balance;
  }
  return result;
}

function invoices(state,credit) {
  const held=activePurchaseHolds(state);
  return state.invoices.filter(i=>!i.foreign && !held.has(i.ref) && matchesAdvance(credit,i));
}

export function feePanel(ui,order) {
  const {model:{state},format:{E,M},widgets:{table,btn,panel},i18n:{tr}}=ui;
  const index=creditIndex(state);
  const credits=order.operations.filter(op=>!op.cancelled).map(op=>index.get(op.creditRef)).filter(Boolean);
  if (!credits.length) return '';
  const detail=ref=>btn(ref,'detail',ref,'small ghost');
  const events=new Map(state.events.map(e=>[e.ref,e]));
  const summary=table([tr('مرجع استرداد الأجرة'),tr('رصيد لدى المقاول'),tr('المحصّل من المقاول'),
    tr('المطابق مع الفواتير'),tr('المتبقي'),tr('الإجراءات')],credits.map(c=>{
    const tools=c.balance && !order.futureActivity?btn(tr('تحصيل رصيد المقاول'),refundId,c.ref,'small primary')+
      (invoices(state,c).length?btn(tr('مطابقة بفاتورة'),matchId,c.ref,'small'):''):'';
    return [detail(c.ref),M(c.total),M(c.collected),M(c.total-c.balance-c.collected),M(c.balance),tools || '—'];
  }),{mobileLabels:true});
  const history=credits.flatMap(c=>c.history.map(row=>({...row,credit:c.ref}))).sort((a,b)=>b.date.localeCompare(a.date));
  const log=history.length?table([tr('التاريخ'),tr('المرجع'),tr('مرجع استرداد الأجرة'),tr('العملية'),
    tr('حساب التحصيل أو الفاتورة'),tr('المبلغ'),tr('الإجراءات')],history.map(row=>{
    const event=events.get(row.ref);
    const account=event?.cashAccount;
    const counter=row.invoice || [account,state.accounts[account]?.[0]].filter(Boolean).join(' · ');
    const label=row.unlink?tr('فك ارتباط سند'):row.invoice?tr('مطابقة بفاتورة'):tr('تحصيل رصيد المقاول');
    const cancel=!row.invoice && event && row.date>(state.closedThrough || '') &&
      !state.clearances.some(c=>c.transactionRef===row.ref)?btn(tr('إلغاء مستند'),'void',row.ref,'small danger'):'—';
    return [E(row.date),detail(row.ref),E(row.credit),E(label),E(counter),M(row.unlink?-row.value:row.value),cancel];
  }),{mobileLabels:true}):'';
  return panel(tr('أرصدة أجور المقاول'),state.baseCurrency,summary+log);
}

export function feeDialog(ui,name,id) {
  const {model:{state},format:{E,M,today},fields:{tf,df,nf,sf,noteField,newRef,formHTML,dialog,defaultDate},i18n:{tr}}=ui;
  const credit=creditIndex(state).get(id);
  const match=name===matchId;
  const bills=match && credit?.balance?invoices(state,credit):[];
  if (!credit?.balance || match && !bills.length) {
    const current=document.getElementById(name);
    if (current) {
      current.dataset.stale='yes';
      current.querySelector('button[type=submit]').disabled=true;
      current.querySelector('.form-error').textContent=tr('تغيّر المستند. انسخ مسودتك ثم أعد فتح المستند لمراجعة التعديلات.');
    }
    return;
  }
  const field=match?sf('invoice',tr('الفاتورة'),bills.map(i=>[i.ref,i.ref+' · '+M(i.balance)]),bills[0].ref):
    sf('cashAccount',tr('حساب التحصيل'),state.chartOfAccounts.filter(a=>a.cash && !a.isGroup && !a.disabled && !a.frozen)
      .map(a=>[a.code,a.code+' · '+a.name]),state.accountingSettings.cashAccount);
  const minimum=match && bills[0].date>credit.date?bills[0].date:credit.date;
  const day=defaultDate('receive');
  const max=amount(state,Math.min(credit.balance,bills[0]?.balance ?? credit.balance));
  const fields=[
    {...tf('ref',tr('رقم المستند'),newRef(match?'MATCH':'REFUND')),maxLength:72},
    {...df('date',tr('تاريخ الحركة'),day<minimum?minimum:day),min:minimum,max:today()},
    {...field,full:true},
    {...nf('amount',tr('المبلغ')+' · '+state.baseCurrency,max,currencyStep(state),currencyStep(state)),max,full:true},
    noteField(),
  ];
  dialog(match?tr('مطابقة بفاتورة'):tr('تحصيل رصيد المقاول'),[credit.party,id,M(credit.balance)].join(' · '),
    formHTML(name,fields,'',`data-original="${E(id)}" data-version="${credit.balance}"`));
  if (match) {
    const {invoice,date,amount:input}=document.getElementById(name).elements;
    const limits=()=>{
      const bill=bills.find(b=>b.ref===invoice.value);
      if (!bill) return;
      date.min=bill.date>credit.date?bill.date:credit.date;
      input.max=amount(state,Math.min(credit.balance,bill.balance));
    };
    invoice.onchange=()=>{
      limits();
      if (date.value<date.min) date.value=date.min;
      input.value=input.max;
    };
    invoice.form.addEventListener('draft-restored',limits);
  }
}

export async function submitFee(ui,form,{ref,date,amount,note,cashAccount,invoice}) {
  const match=form.id===matchId;
  const body={ref,date,amount,note,transactionRef:form.dataset.original,...(match?{invoice}:{cashAccount})};
  await ui.http.api(match?'collections/allocate-advance':'collections/refund-advance',{method:'POST',body});
  form.closest('dialog')?.close();
  await ui.workspace.refresh();
  ui.widgets.toast(ui.i18n.tr('تم الحفظ بنجاح'));
}
