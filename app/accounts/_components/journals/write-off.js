import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {matchesSearch} from '../../../../public/search-text.js';
import {activePurchaseHolds} from '../parties/matching.js';
import {decimal} from '../payments/allocation.js';

// Only receivables and payables originating in actual invoices can be settled here.
// The report carries the current residual, so a later payment rules out backdating.
export function writeOffInvoices(state,side,date,threshold='',party='') {
  const limit = minorUnits(threshold || '0',currencyPrecision(state));
  if (limit==null || !date || !['ar','ap'].includes(side)) return [];
  const held = activePurchaseHolds(state,date);
  const financed = new Set(state.collections?.loans?.filter(loan=>loan.balance).map(loan=>loan.invoice));
  const type = side==='ar'?'sale':'purchase';
  const sources = new Set(), later = new Set();
  for (const event of state.events) {
    if (event.voided) continue;
    if (event.type===type) sources.add(event.ref);
    if (event.invoice && event.date>date && event.type!=='electronic_record') later.add(event.invoice);
  }
  return state.invoices.filter(bill=>bill.side===side && (!bill.foreign || bill.foreign.balance>0) && bill.balance>0 && bill.date<=date &&
    sources.has(bill.ref) && !held.has(bill.ref) && !later.has(bill.ref) && !financed.has(bill.ref) &&
    (!limit || bill.balance<=limit) && matchesSearch(party,bill.party))
    .sort((a,b)=>(a.dueDate || a.date).localeCompare(b.dueDate || b.date) || a.ref.localeCompare(b.ref));
}

export function writeOffLines(invoices,side,offset,precision) {
  const total = invoices.reduce((sum,bill)=>sum+bill.balance,0);
  if (!Number.isSafeInteger(total) || !invoices.length || invoices.length>99 || !offset) return [];
  const ar = side==='ar';
  const lines = invoices.map(bill=>({account:bill.account || (ar?'112':'211'),reference:bill.ref,party:bill.party,
    ...(bill.foreign && {invoiceAmount:decimal(bill.foreign.balance,bill.foreign.precision)}),
    [ar?'credit':'debit']:decimal(bill.balance,precision)}));
  lines.push({account:offset,[ar?'debit':'credit']:decimal(total,precision)});
  return lines;
}

export function writeOffPanel({tr,E,sf,tf,nf,field,state}) {
  const fields = [
    sf('jeSide',tr('أساس الشطب'),[['ar',tr('الذمم المدينة')],['ap',tr('الذمم الدائنة')]],'ar',false),
    {...nf('jeThreshold',tr('أقصى متبقٍ لكل فاتورة')+' · '+baseCurrency(state)),required:false},
    {...tf('jeParty',tr('الطرف'),'',false),list:'je-parties'},
  ];
  return '<section class="je-write-off" hidden><fieldset disabled><div class="form-grid">'+fields.map(field).join('')+'</div>'+
    '<p class="caption">'+E(tr('اختر حتى 99 فاتورة بأي عملة. يُطبّق الحد على الرصيد الدفتري بالعملة الأساسية.'))+'</p>'+
    '<button type="button" class="btn small" data-je-outstanding>'+E(tr('جلب الفواتير المستحقة'))+'</button>'+
    '<div data-je-options></div></fieldset><div data-je-applied hidden><p role="status"></p>'+
    '<button type="button" class="btn small" data-je-clear>'+E(tr('إزالة بنود الشطب'))+'</button></div></section>';
}

export function attachWriteOff(ctx,form,side,replaceLines) {
  const {state,tr,E,M,sf,field,table} = ctx;
  const precision = currencyPrecision(state);
  const f = form.elements, panel = form.querySelector('.je-write-off');
  const picker = panel.querySelector('fieldset'), options = panel.querySelector('[data-je-options]');
  const applied = panel.querySelector('[data-je-applied]');
  const template = f.journalTemplate;
  f.jeSide.options[0].disabled = true;
  let offers = [], selected = [];
  function lock(value) {
    form.dataset.writeOffSide = value;
    if (value) f.voucherType.value = 'write_off';
    for (const option of f.voucherType.options) option.disabled = !!value && option.value!=='write_off';
    if (template) template.disabled = !!value;
    applied.hidden = !value;
    picker.hidden = !!value;
    options.replaceChildren();
  }
  lock(side);

  function selection() {
    const choices = [...options.querySelectorAll('[data-je-invoice]')];
    selected = offers.filter((_,i)=>choices[i].checked);
    for (const choice of choices) choice.disabled = !choice.checked && selected.length>=99;
    const total = selected.reduce((n,row)=>n+row.balance,0);
    options.querySelector('output').textContent = tr('المحدد')+' · '+selected.length+' / 99 · '+M(total)+' '+baseCurrency(state);
    options.querySelector('[data-je-apply]').disabled = !selected.length || !f.jeOffset.value || !Number.isSafeInteger(total);
  }
  function fetchInvoices() {
    if (!f.date.reportValidity() || !f.jeSide.value || !f.jeThreshold.reportValidity()) return;
    const basis = f.jeSide.value;
    offers = writeOffInvoices(state,basis,f.date.value,f.jeThreshold.value,f.jeParty.value);
    if (!offers.length) {
      options.textContent = tr('لا توجد فواتير متاحة للشطب بهذه الشروط.');
      return;
    }
    const rows = offers.map(bill=>[
      '<input type="checkbox" data-je-invoice="'+E(bill.ref)+'" aria-label="'+E(tr('تحديد')+' '+bill.ref)+'">',
      E(bill.ref),E(bill.party),E(bill.dueDate || bill.date),
      bill.foreign ? '<bdi dir="ltr">'+E(decimal(bill.foreign.balance,bill.foreign.precision)+' '+bill.foreign.currency)+'</bdi>' : '—',
      M(bill.balance)]);
    const heads = [tr('تحديد'),tr('رقم الفاتورة'),tr('الطرف'),tr('تاريخ الاستحقاق'),tr('المبلغ بالعملة الأجنبية'),
      tr('الرصيد الدفتري')+' · '+baseCurrency(state)];
    const defaultAccount=state.professional?.find(r=>r.kind==='company')?.writeOffAccount;
    const expense=ctx.offsets.ar.some(([id])=>id===defaultAccount)?defaultAccount:'519';
    options.innerHTML = '<div class="je-bills">'+table(heads,rows,{compact:true})+'</div>'+
      field(sf('jeOffset',tr('حساب الشطب'),ctx.offsets[basis],basis==='ar'?expense:'406',false))+
      '<p class="caption">'+E(tr('ستحل البنود المحددة محل البنود الحالية. عند الاعتماد يُشطب كامل المتبقي من كل فاتورة.'))+'</p>'+
      '<div class="je-footer"><output aria-live="polite"></output><button type="button" class="btn small primary" data-je-apply>'+
      E(tr('إدراج بنود الشطب'))+'</button></div>';
    selection();
  }
  panel.querySelector('[data-je-outstanding]').addEventListener('click',fetchInvoices);
  options.addEventListener('change',selection);
  panel.addEventListener('click',event=>{
    if (event.target.closest('[data-je-clear]')) {
      lock('');
      replaceLines([{},{}]);
    }
    if (event.target.closest('[data-je-apply]')) {
      const lines = writeOffLines(selected,f.jeSide.value,f.jeOffset.value,precision);
      if (!lines.length) return;
      if (template) template.value = '';
      lock(f.jeSide.value);
      replaceLines(lines);
      form.querySelector('.je-preview').open = true;
    }
  });
  return function update(changed,indices) {
    const active = form.dataset.writeOffSide;
    panel.hidden = f.voucherType.value!=='write_off';
    picker.disabled = panel.hidden || !!active;
    if (['date','voucherType','jeSide','jeParty','jeThreshold'].includes(changed)) options.replaceChildren();
    if (!active || changed && changed!=='date') return;
    const balances = new Map(writeOffInvoices(state,active,f.date.value).map(b=>[b.ref,b]));
    const stale = indices.slice(0,-1).some(i=>{
      const bill = balances.get(f['reference'+i].value);
      const original = f['invoiceAmount'+i]?.value;
      return !bill || bill.balance!==minorUnits(f[(active==='ar'?'credit':'debit')+i].value,precision) ||
        !!bill.foreign!==!!original || bill.foreign && bill.foreign.balance!==minorUnits(original,bill.foreign.precision);
    });
    const notice = applied.querySelector('p');
    notice.classList.toggle('bad',stale);
    notice.textContent = stale ? tr('تغيّر الرصيد أو لم تعد الفاتورة متاحة. أزل البنود واجلب الفواتير مجددًا.') :
      (active==='ar'?tr('الذمم المدينة'):tr('الذمم الدائنة'))+' · '+tr('يُشطب الرصيد المتبقي عند اعتماد القيد.');
    f['account'+indices.at(-1)].setCustomValidity(stale?notice.textContent:'');
  };
}
