import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {partyDirectory} from '../parties/statements.js';
import {payableAdvanceSources} from '../parties/receivable-ledger.js';
import {decimal,distributePayment,installmentLimit,outstanding,outstandingInvoices,paymentSequence} from '../payments/allocation.js';
import {addPaymentPart,automaticLabel,fillOpenParts,fillPaymentLines,installmentOptions,openParts,partSelections,paymentLine} from '../payments/installments.js';

// Invoices keep their own currency. The bank row fixes the gross cash amount
// and any residual is an advance only after explicit confirmation.
export function bankPayment(ctx,source,defaults,total) {
  const {state,tr,E,sf,tf,nf,field,F}=ctx;
  const {date,fxAccount}=source;
  const incoming=source.amount>0;
  const side=incoming?'ar':'ap';
  const base=baseCurrency(state),basePrecision=currencyPrecision(state);
  const wallet=state.fx?.accounts?.find(a=>a.ref===fxAccount);
  const advance=payableAdvanceSources(state,date);
  const parties=[];
  const entries=[...state.invoices,...state.collections?.advances ?? []]
    .filter(row=>row.side===side && row.date<=date);
  // A supplier and an employee may share the same name and opaque party
  // key. Keep their invoices and suggested payment rules distinct.
  const wageRefs=new Set(incoming?[]:entries.filter(row=>row.account==='212' ||
    !row.account && advance({account:'AD1',ref:row.ref})?.employee).map(row=>row.ref));
  for (const employee of [false,true]) {
    const directory=partyDirectory(entries.filter(row=>wageRefs.has(row.ref)===employee));
    for (const row of directory) parties.push({...row,employee});
  }
  parties.sort((a,b)=>a.name.localeCompare(b.name));
  const selected=parties.find(p=>defaults.partyKey?p.key===defaults.partyKey && p.employee===(defaults.partyType==='other'):
    defaults.partyRef?p.ref===defaults.partyRef:p.name===defaults.party &&
      (!defaults.partyType || p.employee===(defaults.partyType==='other')));
  const currency=row=>row.foreign?.currency || base;
  const currencies=[...new Set([base,...state.invoices.filter(i=>i.side===side).map(currency)])];
  const html='<fieldset class="pe-refs" data-entry-part="payment"><div class="form-grid">'+
    field({...sf('partyRef',incoming?tr('العميل'):tr('الطرف'),parties.map(p=>[p.ref,p.employee?
      p.name+' · '+tr('موظف أو طرف آخر'):p.name]),selected?.ref,false),
      emptyLabel:tr('طرف جديد')})+
    field(tf('party',tr('الطرف'),selected || defaults.partyKey || defaults.partyRef?'':defaults.party || ''))+
    field(sf('invoiceCurrency',tr('عملة الفاتورة'),currencies.map(c=>[c,c]),base))+
    field(sf('settlementRateRef',tr('سعر صرف الفاتورة'),[],undefined,false))+
    '</div><div class="pe-bar"><h3>'+E(tr('الفواتير المفتوحة'))+'</h3>'+
    '<button class="btn small" type="button" data-entry-distribute>'+E(tr('توزيع حسب الاستحقاق'))+'</button></div>'+
    '<div data-entry-invoices></div><label class="checkbox-row"><input name="asAdvance" type="checkbox"> '+
    E(tr('ترحيل المتبقي دفعة مقدمة'))+'</label></fieldset>';

  const rates=(state.fx?.rates ?? []).filter(r=>r.date<=date).sort((a,b)=>b.date.localeCompare(a.date));
  function setRate(input,code,purpose,prior) {
    const cutoff=input.form.elements.postingDate.value;
    const eligible=rates.filter(r=>r.date<=cutoff && r.currency===code && (r.purpose==='market' || r.purpose===purpose));
    input.replaceChildren(new Option(tr('— اختر —'),''),...eligible.map(r=>
      new Option([r.currency,r.fxRate,r.date,r.ref].join(' · '),r.ref)));
    input.value=prior ?? eligible[0]?.ref ?? '';
    input.closest('.field').hidden=input.disabled=!code;
  }

  function mount(form) {
    const f=form.elements;
    const target=form.querySelector('[data-entry-invoices]');
    const distribute=form.querySelector('[data-entry-distribute]');
    let bills=[],places=basePrecision;
    const key=i=>'invoiceAmount'+i;
    const part=i=>'installmentNo'+i;
    const rate=id=>minorUnits(rates.find(r=>r.ref===id)?.fxRate ?? '',6);
    const purpose=incoming?'sell':'buy';
    function terms() {
      const price=rate(f.paymentRateRef.value);
      const same=wallet && wallet.currency===f.invoiceCurrency.value;
      return {basePrecision,wallet,rate:price,withholding:0,date:f.referenceDate.value || f.postingDate.value,
        settlement:same?price:rate(f.settlementRateRef.value)};
    }
    function render(preferred,restored) {
      const party=parties.find(p=>p.ref===f.partyRef.value);
      const choices=outstandingInvoices(state,party,f.postingDate.value).filter(row=>wageRefs.has(row.ref)===party.employee);
      // The regular payment-entry advance is a supplier advance. Employee
      // advances have their own dedicated workflow and explicit designation.
      f.asAdvance.closest('label').hidden=f.asAdvance.disabled=!!party?.employee;
      const allowed=new Set(choices.map(currency));
      for (const option of f.invoiceCurrency.options) option.hidden=option.disabled=!allowed.has(option.value);
      f.party.closest('.field').hidden=f.party.disabled=!!party;
      f.invoiceCurrency.closest('.field').hidden=f.invoiceCurrency.disabled=!allowed.size;
      const code=allowed.has(preferred)?preferred:allowed.has(wallet?.currency)?wallet.currency:
        choices.length?currency(choices[0]):'';
      f.invoiceCurrency.value=code;
      setRate(f.settlementRateRef,code!==base && code!==wallet?.currency?code:'',purpose,restored?.settlementRateRef);
      const saved=new Map();
      for (const entry of restored?.entries ?? []) {
        if (!saved.has(entry.invoice)) saved.set(entry.invoice,[]);
        saved.get(entry.invoice).push(entry);
      }
      bills=choices.filter(bill=>currency(bill)===code).flatMap(bill=>
        (saved.get(bill.ref) ?? [undefined]).map(entry=>paymentLine(bill,entry)));
      places=bills[0]?.foreign?.precision ?? basePrecision;
      distribute.disabled=!bills.length;
      draw();
      f.asAdvance.checked=!!restored?.asAdvance;
    }
    function draw() {
      const selections=partSelections(bills);
      target.innerHTML=bills.length?'<div class="form-grid">'+bills.map((bill,i)=>{
        const max=installmentLimit(bill,bill.installmentNo);
        const label=[bill.ref,bill.nextDueDate || bill.dueDate || bill.date,F(outstanding(bill)/10**places,places),currency(bill)].join(' · ');
        const options=installmentOptions(ctx,bill,bill.installmentNo);
        const selector=options.length?field({...sf(part(i),tr('القسط')+' · '+bill.ref,options,bill.installmentNo,false),
          emptyLabel:automaticLabel(tr)}):'';
        const last=bills[i+1]?.ref!==bill.ref;
        const add=last && selections.canAdd(bill)?'<button class="btn small ghost" type="button" data-entry-add-part="'+i+'">'+
          E(tr('إضافة قسط'))+'</button>':'';
        const all=last && openParts(bill).length>1?'<button class="btn small ghost" type="button" data-entry-all-parts="'+i+'">'+
          E(tr('تعبئة جميع الأقساط المفتوحة'))+'</button>':'';
        const remove=!last || bills[i-1]?.ref===bill.ref?'<button class="btn small ghost" type="button" data-entry-remove-part="'+i+'">'+
          E(tr('إزالة'))+'</button>':'';
        return '<div>'+selector+field({...nf(key(i),label,bill.entryAmount,String(10**-places)),
          max:decimal(max,places),required:false})+'<small class="caption" data-entry-discount></small>'+add+all+remove+'</div>';
      }).join('')+'</div>':'<p class="caption">'+E(tr('لا توجد ذمم مفتوحة ضمن الفلاتر المحددة.'))+'</p>';
    }
    target.addEventListener('click',event=>{
      const add=event.target.closest('[data-entry-add-part]');
      const all=event.target.closest('[data-entry-all-parts]');
      const remove=event.target.closest('[data-entry-remove-part]');
      if (!add && !remove && !all) return;
      const i=Number(add?.dataset.entryAddPart ?? all?.dataset.entryAllParts ?? remove.dataset.entryRemovePart);
      if (add && !addPaymentPart(bills,i,places)) return f[key(i)].reportValidity();
      if (all) bills=fillOpenParts(bills,i,places);
      if (remove) bills.splice(i,1);
      draw();
      f.asAdvance.checked=false;
      const input=f[key(Math.min(add?i+1:i,bills.length-1))];
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.focus();
    });
    target.addEventListener('input',event=>{
      const select=event.target;
      if (!select.name.startsWith('installmentNo')) return;
      const i=Number(select.name.slice('installmentNo'.length));
      const input=f[key(i)];
      bills[i].installmentNo=Number(select.value) || undefined;
      input.max=decimal(installmentLimit(bills[i],select.value),places);
      input.value=input.max;
      f.asAdvance.checked=false;
    });
    function update(kind,restored) {
      // A deposit into a wallet buys currency, but a customer receipt sells
      // it for the purpose of pricing the related invoice.
      setRate(f.paymentRateRef,wallet?.currency,kind==='transfer'?(incoming?'buy':'sell'):purpose,restored?.paymentRateRef);
      if (kind==='payment') render(restored?.invoiceCurrency,restored);
    }
    function allocate() {
      const prices=terms();
      if ((wallet && !prices.rate) || (bills[0]?.foreign && !prices.settlement)) return;
      const {entries}=distributePayment(bills.slice(0,100),prices,total);
      fillPaymentLines(bills,entries);
      bills.forEach((bill,i)=>{f[key(i)].value=bill.entryAmount;});
      f.asAdvance.checked=false;
    }
    function read() {
      const entries=[];
      const prices=terms();
      const sequence=paymentSequence(prices),selections=partSelections(bills);
      let spent=0,invalid=!selections.valid || !!wallet && !prices.rate;
      bills.forEach((bill,i)=>{
        const amount=bill.entryAmount=f[key(i)].value;
        if (f[part(i)]) selections.options(bill,f[part(i)]);
        const preview=f[key(i)].closest('.field').parentElement.querySelector('[data-entry-discount]');
        preview.textContent='';
        if (!amount || Number(amount)===0) return;
        const {installmentNo}=bill;
        entries.push({invoice:bill.ref,amount,...(installmentNo && {installmentNo})});
        if (invalid || (bill.foreign && !prices.settlement)) {invalid=true;return;}
        const quote=sequence.quote(bill,minorUnits(amount,places));
        if (!quote) invalid=true;
        else {
          spent+=quote.paymentAmount;
          if (quote.discounted) preview.textContent=tr('خصم السداد المبكر')+' · '+
            F(quote.discounted/10**places,places)+' '+currency(bill);
          if (installmentNo) preview.textContent+=(preview.textContent?' · ':'')+tr('صافي السداد')+' '+
            F(quote.paymentNet/10**(wallet?.precision ?? basePrecision),wallet?.precision ?? basePrecision)+' '+(wallet?.currency || base);
        }
      });
      const advanceAmount=total-spent;
      invalid ||= entries.length>100 || advanceAmount<0 ||
        (advanceAmount>0 && (!f.asAdvance.checked || f.asAdvance.disabled));
      const details={entries,advanceAmount,...(f.partyRef.value?{partyRef:f.partyRef.value}:{party:f.party.value})};
      if (entries.length && bills[0].foreign)
        details.settlementRateRef=f.invoiceCurrency.value===wallet?.currency?f.paymentRateRef.value:f.settlementRateRef.value;
      return {invalid,spent,details};
    }
    return {render,update,allocate,read};
  }
  return {html,mount};
}
