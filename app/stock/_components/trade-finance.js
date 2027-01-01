import {baseCurrency,currencyPrecision} from '../../../public/base-currency.js';
import {minorUnits,toHalalas} from '../../../public/invoice-currency.js';
import {invoicePriceField,syncPriceLists} from '../../../public/invoice-stock.js';
import {paymentDueDate,installmentRows} from '../../../public/stock-payment-terms.js';
import {stockPriceQuote} from '../../../public/stock-pricing.js';
import {invoiceMoney} from '../../accounts/_components/invoices/print.js';
import {discountColumns} from '../../accounts/_components/ledger/payment-terms.js';

// Unit prices have four decimals. Round each extended line once in the
// document currency, then translate the cumulative amount into book units.
export function tradeAmount(lines,state,precision=currencyPrecision(state)) {
  const divisor=10n**BigInt(7-precision);
  const sum=lines.reduce((n,line)=>{
    const q=minorUnits(line.qty,3) ?? 0,r=minorUnits(line.price,4) ?? 0;
    return n+(BigInt(q)*BigInt(r)+divisor/2n)/divisor;
  },0n);
  return sum<=BigInt(Number.MAX_SAFE_INTEGER)?Number(sum):null;
}

// A linked currency is read-only and absent from FormData. The server checks
// it against every selected source, and resolves the rate by reference only.
export function tradeTerms(form) {
  const {currency,invoiceRateRef,termRef,billDate,priceList}=form.elements;
  return {currency:currency.value,termRef:termRef.value,...(invoiceRateRef.value && {invoiceRateRef:invoiceRateRef.value}),
    ...(billDate?.value && {billDate:billDate.value}),...(priceList?.value && {priceList:priceList.value})};
}

export function tradeFinance(ui) {
  const {model,format:{E},i18n:{tr},fields:{sf},widgets:{table}}=ui;
  const base=()=>baseCurrency(model.state);
  const terms=()=>model.state.setup?.filter(t=>t.type==='payment_term') ?? [];
  const template=row=>row.termRef && terms().find(t=>t.ref===row.termRef);
  const amount=(row,value)=>value==null?'—':invoiceMoney(ui.format,{
    currency:row.currency || base(),precision:row.precision ?? currencyPrecision(model.state),
  })(value);
  const money=(row,value,book)=>amount(row,value)+(book!=null && row.currency && row.currency!==base()?
    ' <small>≈ '+amount({},book)+'</small>':'');
  function caption(row) {
    const term=template(row);
    const details=[row.currency || base()];
    if (row.invoiceRateRef) details.push('× '+row.fxRate+' '+base(),row.invoiceRateRef);
    if (row.termRef) details.push(term?.name || row.termRef);
    return details.join(' · ');
  }
  function schedule(row,value,bill,estimate=false) {
    const term=template(row);
    if (!term || !row.date || value==null) return '';
    const rows=installmentRows(bill || {date:row.billDate || row.date,balance:value,paid:0},term);
    if (!rows.length) return '';
    const label=estimate?tr('جدول سداد تقديري قبل الضريبة'):tr('جدول الأقساط');
    const discounts=discountColumns({tr,E},rows,row.currency || base(),value=>amount(row,value));
    return '<section class="acc-installments"><h3>'+E(label)+' · '+E(term.name)+'</h3>'+
      table([tr('تاريخ الاستحقاق'),tr('النسبة المئوية'),tr('المبلغ'),...(bill?[tr('المسدد')]:[]),
        ...discounts.heads,...(bill?[tr('الباقي')]:[])],
        rows.map(line=>[E(line.date),E(line.percent)+'%',amount(row,line.due),
          ...(bill?[amount(row,line.paid)]:[]),...discounts.cells(line),...(bill?[amount(row,line.balance)]:[])]),
        {mobileLabels:true})+'</section>';
  }
  function invoiceInfo(event,bill) {
    const row={...event,...(bill?.foreign && {currency:bill.foreign.currency,precision:bill.foreign.precision})};
    if (!row.termRef && !row.invoiceRateRef) return '';
    const summary='<small>'+E(caption(row))+'</small>';
    if (!bill || !row.termRef) return summary;
    return summary+'<details><summary>'+E(tr('جدول الأقساط'))+'</summary>'+
      schedule(row,(bill.foreign ?? bill).total,bill)+'</details>';
  }
  function editor(type,saved,sources=[],billing=false) {
    const state=model.state;
    const policy=state.professional?.find(r=>r.kind==='policy' && !r.disabled);
    const source=saved ?? sources[0];
    const settings=state.stockRecords.find(r=>r.kind==='stock-settings');
    const matchReceipt=billing && source?.kind==='stock-purchase-receipt' && !settings?.allowReceiptRateChange;
    const atPosting=billing && source?.kind==='stock-purchase-order' && settings?.purchaseInvoiceDateRate;
    const currency=source?.currency || base();
    const wallets=state.fx?.accounts ?? [];
    const currencies=[...new Set([base(),...wallets.map(a=>a.currency)])];
    const purpose=type==='purchase'?'buy':'sell';
    const rates=(state.fx?.rates ?? []).filter(r=>r.purpose==='market' || r.purpose===purpose)
      .sort((a,b)=>b.date.localeCompare(a.date) || Number(b.purpose===purpose)-Number(a.purpose===purpose));
    const definitions=terms();
    const mixed=key=>sources.some(s=>(s[key] ?? '')!==(sources[0][key] ?? ''));
    const mixedTerms=mixed('termRef'),mixedRates=mixed('invoiceRateRef');
    const term=source?source.termRef:policy?.[type+'Term'];
    const controls=[
      {...sf('currency',tr('العملة'),currencies.map(c=>[c,c]),currency),disabled:!!sources.length},
      sf('invoiceRateRef',tr('مرجع سعر الصرف'),rates.map(r=>[r.ref,
        [r.fxRate+' '+base(),r.date,r.ref].join(' · ')]),mixedRates?'':source?.invoiceRateRef),
      {...sf('termRef',tr('نموذج شروط الدفع'),definitions.map(t=>[t.ref,t.name+' · '+t.ref]),mixedTerms?'':term,false),
        emptyLabel:tr('دون شرط سداد')},
      ...(!sources.length?invoicePriceField(state,type,tr,sf,saved?.priceList):[]),
    ];
    const link=(path,label)=>'<a class="stock-text" target="_blank" rel="noopener" href="/accounts/'+path+
      '?desk=professional&amp;month='+E(model.month)+'">'+E(label)+'</a>';
    const links='<p class="caption">'+[link('currencies',tr('حسابات العملات الأجنبية')),
      link('exchange-rates',tr('أسعار الصرف')),link('payment-terms',tr('نموذج شروط الدفع'))].join(' · ')+'</p>'+
      (mixedTerms || mixedRates?'<p class="stock-fulfil-hint">'+E(tr('تختلف شروط السداد أو أسعار الصرف بين الإشعارات. راجع اختيار الفاتورة المجمّعة.'))+'</p>':'')+
      '<p data-trade-fx class="caption" aria-live="polite"></p>';
    const scheduleSlot='<div data-trade-schedule></div>';
    let selected;
    function mount(form) {
      const {date,currency:choice,invoiceRateRef:rate,termRef:payment,dueDate,billDate}=form.elements;
      const status=form.querySelector('[data-trade-fx]');
      if (mixedTerms) payment.selectedIndex=-1;
      let automatic=atPosting || !source?.invoiceRateRef && !mixedRates;
      function sync(event) {
        const key=event?.target.name;
        if (event?.type==='input' && !['date','billDate','currency','invoiceRateRef','termRef','priceList'].includes(key)) return;
        if (key==='currency') automatic=true;
        if (key==='invoiceRateRef' || event?.type==='draft-restored') automatic=false;
        const day=date.value,code=choice.value;
        syncPriceLists(state,type,form.elements.priceList,code,key==='currency');
        const foreign=code!==base();
        const active=wallets.filter(a=>a.date<=day);
        for (const option of choice.options)
          option.disabled=!!option.value && option.value!==base() && !active.some(a=>a.currency===option.value);
        const wallet=active.find(a=>a.currency===code);
        const valid=r=>wallet && r.currency===code && r.date<=day && (!policy?.enforceFreshRates ||
          Date.parse(day)-Date.parse(r.sourceDate || r.date)<=policy.staleDays*86400000);
        const available=rates.filter(r=>valid(r) && (!matchReceipt ||
          sources.every(s=>Number(s.fxRate)===Number(r.fxRate))));
        const refs=new Set(available.map(r=>r.ref));
        for (const option of rate.options) option.hidden=option.disabled=!!option.value && !refs.has(option.value);
        rate.disabled=rate.closest('.field').hidden=!foreign;
        rate.required=foreign;
        if (!foreign) rate.value='';
        else if (automatic) rate.value=available[0]?.ref ?? '';
        else if (!refs.has(rate.value)) rate.value='';
        const quote=available.find(r=>r.ref===rate.value);
        const error=foreign && !quote?(matchReceipt?tr('يجب أن يطابق سعر صرف الفاتورة جميع إشعارات الاستلام المحددة.'):
          tr('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.')):'';
        rate.setCustomValidity(error);
        status.textContent=error || (quote?'1 '+code+' = '+quote.fxRate+' '+base():'');
        status.hidden=!status.textContent;
        const eligible=new Set(definitions.filter(t=>t.date<=day).map(t=>t.ref));
        for (const option of payment.options) option.hidden=option.disabled=!!option.value && !eligible.has(option.value);
        const selectedTerm=definitions.find(t=>t.ref===payment.value);
        const origin=billDate?.value || day;
        const deadline=paymentDueDate(selectedTerm,origin);
        const invalidTerm=payment.selectedIndex<0 || payment.value && (!eligible.has(payment.value) || !deadline);
        payment.setCustomValidity(payment.selectedIndex<0?tr('راجع شرط السداد للفاتورة المجمّعة.'):
          invalidTerm?tr('التعريف غير متاح بتاريخ المستند.'):'');
        if (billing) {
          dueDate.min=origin;
          if (selectedTerm) dueDate.value=deadline;
          else if (dueDate.readOnly) dueDate.value='';
          dueDate.readOnly=!!selectedTerm;
        }
        selected=error || invalidTerm || !day?null:{date:day,...tradeTerms(form),precision:wallet?.precision ?? currencyPrecision(state),
          fxRate:quote?.fxRate ?? '1'};
      }
      form.addEventListener('input',sync);
      form.addEventListener('draft-restored',sync);
      sync();
    }
    function quote(line) {
      if (selected) return stockPriceQuote(state,{type,...selected,...line});
    }
    function preview(form,output,data) {
      const slot=form.querySelector('[data-trade-schedule]');
      if (!selected || !data) {output.textContent='—';slot.replaceChildren();return;}
      const row=selected;
      const net=billing?data.net:tradeAmount(data,state,row.precision);
      const book=billing?data.bookNet:net==null?null:
        toHalalas(net,row.precision,minorUnits(row.fxRate,6),currencyPrecision(state));
      const parts=[E(tr('قبل الضريبة'))+' · '+money(row,net,book)];
      if (billing) parts.push(E(tr('الضريبة'))+' · '+money(row,data.tax,data.bookTax),
        E(tr('الإجمالي'))+' · '+money(row,data.total,data.bookNet+data.bookTax));
      output.innerHTML=parts.join(' &nbsp; ');
      slot.innerHTML=schedule(row,billing?data.total:net,null,!billing);
    }
    return {controls,links,scheduleSlot,mount,quote,preview};
  }
  return {money,caption,schedule,invoiceInfo,editor};
}
