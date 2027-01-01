import { baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { collectDimensions } from '../../../../public/accounting-dimensions.js';
import { invoiceParties } from '../parties/statements.js';
import { draftSubmit } from '../invoices/sales-editor.js';
import { direction, entryForm } from './form.js';
import { paymentAccounts, paymentBankHints } from './bank-defaults.js';
import { applyPaymentCategory, paymentCategory } from './withholding.js';
import { decimal, distributePayment, installmentLimit, outstandingInvoices, paymentSequence } from './allocation.js';
import { addPaymentPart, automaticLabel, fillOpenParts, fillPaymentLines, installmentOptions, openParts, partSelections, paymentLine } from './installments.js';

const optional = ['cashAccount','toAccount','receivedAmount','feeAccount','fxAccount','paymentRateRef',
  'party','partyRef','paymentMode','referenceNo','referenceDate','center','book','note'];
export function paymentPayload(form,raw) {
  const {savingDraft,originalRef,version,amendedFrom} = form.dataset;
  const {type,ref,date,amount} = raw;
  const submit = savingDraft!=='yes';
  const entries = type==='transfer' ? [] : form.paymentAllocations(submit);
  const event = {type,ref,date,amount,entries,...collectDimensions(raw)};
  for (const name of optional) if (raw[name]) event[name] = raw[name];
  // The same-currency wallet shares one quote. The redundant selector is
  // disabled, so it is deliberately absent from FormData.
  const settlement = raw.settlementRateRef || (raw.fxAccount && form.elements.settlementRateRef.value);
  if (entries.length && settlement) event.settlementRateRef = settlement;
  if (type==='pay' && raw.withholdingCategory) {
    event.withholdingCategory = raw.withholdingCategory;
    if (raw.withholdingGroup) event.withholdingGroup = raw.withholdingGroup;
  } else if (type==='pay') {
    if (raw.taxTemplate) event.taxTemplate = raw.taxTemplate;
    if (raw.withholdingRate) event.withholdingRate = raw.withholdingRate;
  }
  if (amendedFrom) event.amendedFrom = amendedFrom;
  return ['accounting/payment-entry',{action:submit?'submit':'save',originalRef,version:Number(version || 0),event}];
}

function show(input,visible,label) {
  if (!input) return;
  const field = input.closest('.field');
  input.disabled = field.hidden = !visible;
  if (label) field.querySelector('label').textContent = label+(input.required?' *':'');
}

function setRate(input,rates,currency,initial) {
  show(input,!!currency);
  if (!input || !currency) return;
  let latest;
  for (const option of input.options) {
    const rate = rates.get(option.value);
    const eligible = rate?.currency===currency;
    option.disabled = option.hidden = !!option.value && !eligible;
    if (eligible && !latest) latest = rate.ref;
  }
  if (initial!==undefined) input.value = initial || latest || '';
  if (rates.get(input.value)?.currency!==currency) input.value = '';
  if (input.value) return minorUnits(rates.get(input.value).fxRate,6);
}

function referenceTable(ctx,rows,precision) {
  if (!rows.length) return '';
  const {tr,E,F,state}=ctx;
  const money = n=>'<bdi dir="ltr">'+E(F(n/10**precision,precision))+'</bdi>';
  const bills = new Map((state.events ?? []).filter(e=>e.supplierBill).map(e=>[e.ref,e.supplierBill]));
  const selections=partSelections(rows);
  const columns = [tr('الفاتورة'),tr('تاريخ الترحيل'),tr('تاريخ الاستحقاق'),tr('الإجمالي'),tr('الباقي'),tr('المبلغ المخصص'),tr('إزالة')];
  return '<div class="pe-grid"><table><thead><tr>'+columns.map(c=>'<th>'+E(c)+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map((row,i)=>{
      const ref = E(row.ref);
      const bill = row.supplierBill || bills.get(row.ref);
      const part=row.installmentNo;
      const choices=installmentOptions(ctx,row,part);
      const selector=choices.length?'<br><select data-pe-installment="'+ref+'" aria-label="'+E(tr('القسط'))+' · '+ref+'">'+
        '<option value="">'+E(automaticLabel(tr))+'</option>'+choices.map(([key,label])=>
          '<option value="'+E(key)+'"'+(part===Number(key)?' selected':'')+'>'+E(label)+'</option>').join('')+
        '</select>'+(openParts(row).length>1 && rows[i+1]?.ref!==row.ref?'<div class="pe-part-actions">'+
          (selections.canAdd(row)?'<button class="btn small ghost" type="button" data-pe-add="'+ref+'">'+E(tr('إضافة قسط'))+'</button>':'')+
          '<button class="btn small ghost" type="button" data-pe-all-parts="'+ref+'">'+E(tr('تعبئة جميع الأقساط المفتوحة'))+'</button></div>':'')+
        '<small class="caption" data-pe-discount></small>':'';
      return '<tr data-pe-line="'+i+'"><td><bdi>'+ref+'</bdi>'+(bill?'<br><small><bdi>'+E(bill)+'</bdi></small>':'')+
        selector+'</td><td>'+E(row.date)+'</td><td data-pe-due-date>'+E(row.nextDueDate || row.dueDate || row.date)+
        '</td><td>'+money((row.foreign ?? row).total)+'</td><td data-pe-limit>'+money(installmentLimit(row,part))+'</td>'+
        '<td><input type="number" dir="ltr" min="0" step="'+10**-precision+'" max="'+decimal(installmentLimit(row,part),precision)+
        '" aria-label="'+E(tr('المبلغ المخصص'))+' · '+ref+'" data-pe-invoice="'+ref+
        '" value="'+E(row.entryAmount)+'"><small class="caption" data-pe-payment></small></td><td><button type="button" class="btn small ghost" '+
        'aria-label="'+E(tr('إزالة'))+' · '+ref+'" data-pe-remove="'+ref+'">'+E(tr('إزالة'))+'</button></td></tr>';
    }).join('')+'</tbody></table></div>';
}

export function paymentEditor(ctx,action,row) {
  const {state,tr,E,F,dialog,params} = ctx;
  const source = row?.event ?? {};
  const type = source.type || (['receive','pay','transfer'].includes(action) ? action :
    params?.get('side')==='ap'?'pay':'receive');
  const entries = source.entries ?? [];
  const byRef = new Map(state.invoices.map(i=>[i.ref,i]));
  const first = byRef.get(entries[0]?.invoice);
  const key = source.partyKey ?? first?.partyKey ?? row?.key ?? params?.get('party');
  const party = invoiceParties(state,direction(type)).find(p=>key ? p.key===key : p.party===source.party);
  const draft = action==='draft';
  const amendedFrom = action==='amend' ? source.ref : draft && source.amendedFrom;
  const label = draft ? tr('مسودة') : action==='amend' ? tr('تعديل سند ملغى') :
    action==='copy' ? tr('نسخة من') : tr('إضافة سند دفع');
  dialog(label+(source.ref ? ' · '+source.ref : ''),
    state.name,
    entryForm(ctx,type,source,party,action));
  const form = document.getElementById('acc-payments-entry');
  if (draft) {
    form.dataset.originalRef = source.ref;
    form.dataset.version = source.version;
  }
  if (amendedFrom) form.dataset.amendedFrom = amendedFrom;
  form.querySelector('[type=submit]').insertAdjacentHTML('afterend',
    '<button type="button" class="btn" data-pe-draft>'+E(tr('حفظ كمسودة'))+'</button>');
  const f = form.elements;
  const bankHints=paymentBankHints(ctx,form,action);
  let suggestedWallet=!!f.fxAccount?.value && !source.fxAccount;
  const base = baseCurrency(state), basePrecision = currencyPrecision(state);
  const wallets = new Map(state.fx?.accounts.map(a=>[a.ref,a]));
  const currency = bill=>bill?.foreign?.currency ?? base;
  const selected = ()=>form.partyPicker?.selected();
  let lastParty, lastDate, invoices;
  const available = ()=>{
    const party = selected();
    if (!invoices || lastParty!==party || lastDate!==f.date.value) {
      invoices = outstandingInvoices(state,party,f.date.value);
      lastDate = f.date.value;
      lastParty = party;
    }
    return invoices;
  };
  const get = selector=>form.querySelector('[data-pe-'+selector+']');
  const info = text=>{ get('hint').textContent = text; };
  let rows = [], autoAmount = !f.amount.value, autoSplit = false, unresolved = [];
  let adjustedDraft = false;
  let currentParty = selected()?.key, receivedEdited = !!source.feeAccount;
  let currentType = type;

  function accountBalances(wallet) {
    const month = ctx.month && ctx.monthName?.(ctx.month);
    const balance = (label,value,digits,code)=>[label,month,F(value,digits)+' '+code].filter(Boolean).join(' · ');
    for (const input of [f.cashAccount,f.toAccount]) {
      const value = state.balances?.[input.value];
      input.closest('.field').querySelector('small').textContent = value==null ? '' :
        balance(tr('الرصيد الدفتري'),value/10**basePrecision,basePrecision,base);
    }
    if (f.fxAccount) f.fxAccount.closest('.field').querySelector('small').textContent =
      wallet?.units!=null ? balance(tr('رصيد العملة'),wallet.units/1000,wallet.precision,wallet.currency) : '';
  }

  function setCurrency(preferred) {
    const choices = available();
    const currencies = new Set(choices.map(currency));
    const code = preferred || (currencies.has(base) ? base : currency(choices[0]));
    f.invoiceCurrency.value = code;
    for (const option of f.invoiceCurrency.options) option.disabled = !currencies.has(option.value) && option.value!==code;
    show(f.invoiceCurrency,currencies.size>1 || code!==base);
  }
  function updateHeader(changed) {
    const pay = f.type.value==='pay', transfer = f.type.value==='transfer';
    const mode = state.setup.find(r=>r.ref===f.paymentMode?.value);
    if (changed==='fxAccount') suggestedWallet=false;
    if (changed==='paymentMode' && suggestedWallet && (mode?.defaultAccount || mode?.modeType==='cash')) {
      f.fxAccount.value='';
      suggestedWallet=false;
    }
    if (changed==='paymentMode' && !f.fxAccount?.value)
      f.cashAccount.value=paymentAccounts(state,f.type.value,{},mode,action,f.date.value).cashAccount;
    bankHints(mode,selected());
    const bankRequired = mode?.modeType==='bank' || !!(f.referenceNo.value.trim() || f.referenceDate.value);
    f.referenceNo.required = f.referenceDate.required = bankRequired;
    show(f.referenceNo,true,tr('الرقم المرجعي'));
    show(f.referenceDate,true,tr('تاريخ المرجع'));
    show(f.party,!transfer,pay?tr('المورد'):tr('العميل'));
    show(f.fxAccount,!transfer);
    const wallet = !transfer && wallets.get(f.fxAccount?.value);
    show(f.cashAccount,!wallet,pay || transfer?tr('من حساب'):tr('إلى حساب'));
    const code = wallet?.currency ?? base;
    const precision = wallet?.precision ?? basePrecision;
    const amountLabel = pay || transfer?tr('المبلغ المدفوع'):tr('المبلغ المستلم');
    show(f.amount,true,amountLabel+' · '+code);
    f.amount.step = f.amount.min = String(10**-precision);
    show(f.toAccount,transfer);
    show(f.receivedAmount,transfer);
    if (transfer) {
      for (const option of f.toAccount.options)
        option.disabled = option.hidden || !!option.value && option.value===f.cashAccount.value;
      if (f.toAccount.value===f.cashAccount.value) f.toAccount.value = '';
      if (changed==='receivedAmount') receivedEdited = !!f.receivedAmount.value;
      if (!receivedEdited && changed!=='receivedAmount') f.receivedAmount.value = f.amount.value;
      f.receivedAmount.max = f.amount.value;
      f.receivedAmount.min = f.amount.min;
    }
    accountBalances(wallet);
    show(f.feeAccount,transfer && Number(f.amount.value)>Number(f.receivedAmount.value));
    get('references').hidden = get('references').disabled = transfer;
    get('tax').hidden = !pay;
    show(f.taxTemplate,pay);
    show(f.withholdingRate,pay);
    if (changed==='taxTemplate') f.withholdingRate.value = state.setup.find(r=>r.ref===f.taxTemplate.value)?.percent ?? '';
    if (changed==='withholdingRate' && f.taxTemplate) f.taxTemplate.value = '';
    const category = paymentCategory(form,state,tr,selected()?.party ?? f.party.value,changed,
      !(changed==='restore' && source.ref));
    const withholding = pay ? minorUnits(f.withholdingRate.value || '0',2) : 0;
    const rates = new Map((state.fx?.rates ?? []).filter(r=>r.date<=f.date.value &&
      (r.purpose==='market' || r.purpose===(pay?'buy':'sell'))).map(r=>[r.ref,r]));
    const choose = ['type','fxAccount','party','invoiceCurrency'].includes(changed);
    const rate = setRate(f.paymentRateRef,rates,wallet?.currency,choose?'':undefined);
    const invoiceCurrency = !transfer && f.invoiceCurrency.value;
    const same = wallet && wallet.currency===invoiceCurrency;
    const different = invoiceCurrency && invoiceCurrency!==base && !same;
    const settlement = setRate(f.settlementRateRef,rates,different && invoiceCurrency,choose?'':undefined);
    if (!different) f.settlementRateRef.value = same ? f.paymentRateRef.value : '';
    // An advance may have no invoice reference, even for a party that
    // happens to have foreign invoices. Only their allocation needs a quote.
    f.settlementRateRef.required = !!different && rows.length>0;
    const foreignBill = available().find(i=>currency(i)===invoiceCurrency) ?? rows[0];
    const invoicePrecision = foreignBill?.foreign?.precision ?? basePrecision;
    f.minimum.step = f.maximum.step = String(10**-invoicePrecision);
    return {wallet,rate,settlement:same?rate:settlement,withholding,category,code,precision,basePrecision,invoicePrecision,
      date:f.referenceDate.value || f.date.value};
  }
  const inputs = ()=>[...form.querySelectorAll('[data-pe-invoice]')];
  function render(terms) {
    get('rows').innerHTML = referenceTable(ctx,rows,terms.invoicePrecision)+unresolved.map(ref=>
      '<button type="button" class="btn small" data-pe-remove="'+E(ref)+'">'+E(tr('إزالة'))+' · '+E(ref)+'</button>').join('');
    get('clear').hidden = !rows.length && !unresolved.length;
  }
  function clear() {
    rows = [];
    unresolved = [];
    autoSplit = false;
    f.settlementRateRef.required = false;
    if (autoAmount) f.amount.value = '';
    get('rows').replaceChildren();
    get('clear').hidden = true;
    info('');
  }
  function allocate(terms) {
    const limit = autoAmount ? Infinity : minorUnits(f.amount.value,terms.precision);
    const result = distributePayment(rows,terms,limit ?? 0);
    fillPaymentLines(rows,result.entries);
    inputs().forEach((el,index)=>{el.value=rows[index].entryAmount;});
  }
  function load(terms) {
    if (!selected()) return info(tr('اختر طرفًا من القائمة لجلب فواتيره المفتوحة.'));
    const filter = {currency:f.invoiceCurrency.value,center:f.invoiceCenter?.value};
    for (const name of ['invoiceSearch','from','to','dueFrom','dueTo','minimum','maximum']) {
      if (!f[name].reportValidity()) return;
      filter[name] = f[name].value;
    }
    if ((filter.from && filter.to && filter.from>filter.to) ||
      (filter.dueFrom && filter.dueTo && filter.dueFrom>filter.dueTo) ||
      (filter.minimum && filter.maximum && Number(filter.minimum)>Number(filter.maximum)))
      return info(tr('راجع نطاق التواريخ والمبالغ.'));
    const matches = outstandingInvoices(state,selected(),f.date.value,filter);
    if (!matches.length) return info(tr('لا توجد فواتير مستحقة تطابق الاختيار.'));
    if (matches.length>100) return info(tr('حدّد 100 فاتورة كحد أقصى.'));
    rows = matches.map(bill=>paymentLine(bill));
    unresolved = [];
    f.settlementRateRef.required = !f.settlementRateRef.disabled;
    render(terms);
    autoSplit = f.allocate.checked;
    if (autoSplit) allocate(terms);
    info(autoSplit?tr('يبدأ التوزيع بالأقدم استحقاقًا. يمكنك تعديل المبالغ يدويًا.'):'');
  }

  function summarize(terms,submit=false) {
    const {precision,invoicePrecision,code,withholding,wallet} = terms;
    const transfer = f.type.value==='transfer';
    const refs = [], selections=partSelections(rows), sequence=paymentSequence(terms);
    if (!selections.valid && submit) throw Error(tr('اختر قسطًا مختلفًا لكل سطر من الفاتورة نفسها.'));
    let total = 0, allocated = 0, tax = 0, realized = 0, error = terms.category?.error || '';
    let discounted=0;
    const controls=inputs();
    const stale = tr('تغيّر رصيد فاتورة أو لم تعد متاحة. أعد جلب الفواتير أو امسح المراجع.');
    if (!selections.valid) error=tr('اختر قسطًا مختلفًا لكل سطر من الفاتورة نفسها.');
    if (unresolved.length) error = stale+' '+unresolved.join('، ');
    const eligible = new Set(available().map(r=>r.ref));
    for (const [index,row] of rows.entries()) {
      const {installmentNo}=row;
      const limit=installmentLimit(row,installmentNo);
      const line=controls[index].closest('tr');
      const preview=line.querySelector('[data-pe-discount]');
      const cash=line.querySelector('[data-pe-payment]');
      cash.textContent='';
      if (preview) {
        selections.options(row,line.querySelector('[data-pe-installment]'));
        line.querySelector('[data-pe-limit] bdi').textContent=F(limit/10**invoicePrecision,invoicePrecision);
        const due=row.paymentSchedule?.[installmentNo-1]?.date || row.nextDueDate || row.dueDate || row.date;
        line.querySelector('[data-pe-due-date]').textContent=due;
        preview.textContent='';
      }
      total += limit;
      const value = row.entryAmount = controls[index].value;
      const amount = minorUnits(value || '0',invoicePrecision);
      if (amount===0) continue;
      refs.push({invoice:row.ref,amount:value,...(installmentNo && {installmentNo})});
      if (!eligible.has(row.ref) || amount>limit || currency(row)!==f.invoiceCurrency.value) {
        error = stale;
        continue;
      }
      const gross = amount && withholding!==null && sequence.quote(row,amount);
      if (row.withholding && (terms.category || withholding || !f.taxTemplate?.disabled && f.taxTemplate?.value)) {
        error = tr('سُجّل الاستقطاع على الفاتورة. أزل استقطاع السداد.');
        continue;
      }
      const price = applyPaymentCategory(terms.category,row,gross);
      if (!price) { error ||= tr('راجع المبلغ ودقة العملة ونسبة الاستقطاع.'); continue; }
      if (price.discounted) {
        discounted+=price.discounted;
        if (preview) preview.textContent=tr('خصم السداد المبكر')+' · '+
          F(price.discounted/10**invoicePrecision,invoicePrecision)+' '+currency(row);
      }
      if (preview) cash.textContent=tr('صافي السداد')+' · '+F(price.paymentNet/10**precision,precision)+' '+code;
      allocated += price.paymentAmount;
      tax += price.paymentTax;
      realized += price.realized;
    }
    if (!transfer && autoAmount && rows.length && !error)
      f.amount.value = allocated ? decimal(allocated,precision) : '';
    const amount = minorUnits(f.amount.value || '0',precision);
    const received = minorUnits(f.receivedAmount.value || '0',precision);
    const excess = amount-allocated;
    adjustedDraft = (draft || action==='amend' || action==='copy') && !error && !excess && !!amount;
    if (rows.length && autoSplit && !refs.length && amount)
      error = tr('راجع المبلغ ودقة العملة ونسبة الاستقطاع.');
    if (!error && !transfer && excess<0) error = tr('المبلغ المخصص يتجاوز مبلغ السند.');
    if (!error && (withholding || terms.category) && excess>0) error = tr('وزّع المبلغ كاملًا قبل تطبيق الاستقطاع.');
    if (f.fxAccount && !f.fxAccount.disabled && f.fxAccount.value && (!wallet || wallet.date>f.date.value || !terms.rate))
      error = tr('اختر حسابًا له سعر صرف صالح في تاريخ السند.');
    if (submit && error) throw Error(error);
    const metric = (label,value,id,c=code,digits=precision)=>
      '<div><span>'+E(label)+'</span><bdi dir="ltr" data-pe-'+id+'>'+E(F(value/10**digits,digits))+' '+E(c)+'</bdi></div>';
    const output = [];
    if (transfer) {
      output.push(metric(tr('المبلغ المدفوع'),amount,'paid'),metric(tr('المبلغ المستلم'),received,'received'),
        metric(tr('رسوم التحويل'),amount-received,'fee'));
    } else {
      if (rows.length) output.push(metric(tr('إجمالي المستحق'),total,'due',f.invoiceCurrency.value,invoicePrecision));
      if (discounted) output.push(metric(tr('خصم السداد المبكر'),discounted,'discount-total',f.invoiceCurrency.value,invoicePrecision));
      output.push(metric(tr('المبلغ المخصص'),allocated,'allocated'),metric(tr('غير مخصص'),excess,'unallocated'));
      if (withholding || terms.category) output.push(metric(tr('الاستقطاع'),tax,'tax-amount'));
      if (realized) output.push(metric(tr('فرق صرف الفاتورة'),realized,'realized',base,basePrecision));
      output.push(metric(tr('صافي السداد'),amount-tax,'net'));
    }
    get('summary').innerHTML = output.join('');
    get('info').textContent = error || (!transfer && excess>0 ? tr('يُسجّل المبلغ غير المخصص دفعة مقدمة للطرف.') : '');
    get('info').classList.toggle('bad',!!error);
    const entries=rows.map(({ref,installmentNo,entryAmount})=>({invoice:ref,installmentNo,amount:entryAmount}));
    f.allocationDraft.value = JSON.stringify({entries,unresolved,autoAmount,autoSplit,receivedEdited,
      invoiceCurrency:f.invoiceCurrency.value});
    return refs;
  }

  function restore(data) {
    autoAmount = data.autoAmount;
    autoSplit = data.autoSplit;
    receivedEdited = data.receivedEdited;
    currentType = f.type.value;
    currentParty = selected()?.key;
    rows = [];
    unresolved = [...data.unresolved];
    for (const entry of data.entries) {
      const bill=byRef.get(entry.invoice);
      if (bill) rows.push(paymentLine(bill,entry));
      else unresolved.push(entry.invoice);
    }
    if (rows.length) f.allocate.checked=autoSplit;
    const code = rows.length ? currency(rows[0]) : data.invoiceCurrency;
    setCurrency(code);
    const terms = updateHeader('restore');
    render(terms);
    summarize(terms);
  }
  function changed(event) {
    const el = event.target, name = el.name;
    if (name==='direction') return;
    if (name==='type' && currentType!==f.type.value) {
      currentType = f.type.value;
      f.direction.value = direction(currentType);
      f.party.value = '';
      f.direction.dispatchEvent(new Event('input',{bubbles:true}));
      clear();
      setCurrency();
    }
    if (currentParty!==selected()?.key) {
      currentParty = selected()?.key;
      clear();
      setCurrency();
    }
    if (name==='invoiceCurrency') clear();
    if (name==='amount') autoAmount = !f.amount.value;
    // Editing a fully allocated draft (including a bulk payable draft)
    // shouldn't accidentally create a new advance for the rest of the bill.
    if (adjustedDraft && (el.hasAttribute('data-pe-installment') || el.hasAttribute('data-pe-invoice') ||
        name==='referenceDate')) autoAmount=true;
    if (name==='allocate') autoSplit = f.allocate.checked;
    if (el.hasAttribute('data-pe-installment')) {
      const line=el.closest('[data-pe-line]');
      const row=rows[Number(line.dataset.peLine)];
      row.installmentNo=Number(el.value) || undefined;
      const input=line.querySelector('[data-pe-invoice]');
      input.max=decimal(installmentLimit(row,el.value),row.foreign?.precision ?? basePrecision);
      if (!autoSplit) input.value=input.max;
    }
    if (el.hasAttribute('data-pe-invoice')) {
      autoSplit = false;
      f.allocate.checked = false;
    }
    const terms = updateHeader(name);
    if (autoSplit && rows.length && (el.hasAttribute('data-pe-installment') ||
        ['amount','allocate','date','referenceDate','fxAccount','paymentMode','paymentRateRef','settlementRateRef','withholdingRate','taxTemplate'].includes(name)))
      allocate(terms);
    summarize(terms);
  }
  form.addEventListener('input',changed);
  form.addEventListener('change',changed);
  form.addEventListener('keydown',event=>{
    if (event.key==='Enter' && event.target===f.invoiceSearch && !event.isComposing) {
      event.preventDefault();
      get('outstanding').click();
    }
  });
  form.addEventListener('click',event=>{
    if (event.target.closest('[data-pe-draft]')) return draftSubmit(form);
    const add=event.target.closest('[data-pe-add],[data-pe-all-parts]');
    if (add) {
      const index=Number(add.closest('[data-pe-line]').dataset.peLine);
      const terms=updateHeader();
      const all=add.hasAttribute('data-pe-all-parts');
      const next=all?fillOpenParts(rows,index,terms.invoicePrecision):[...rows];
      if (!all && !addPaymentPart(next,index,terms.invoicePrecision)) return info(tr('راجع القسط ورصيده المتبقي.'));
      if (next.length>100) return info(tr('لا يمكن إضافة أكثر من 100 سطر للسند.'));
      rows=next;
      if (adjustedDraft) autoAmount=true;
      render(terms);
      if (autoSplit) allocate(terms);
      summarize(terms);
      inputs()[all?rows.findIndex(r=>r.ref===add.dataset.peAllParts):index+1].focus();
      return;
    }
    const remove = event.target.closest('[data-pe-remove]');
    if (remove) {
      const index = [...form.querySelectorAll('[data-pe-remove]')].indexOf(remove);
      if (index<rows.length) rows.splice(index,1);
      else unresolved.splice(index-rows.length,1);
      if (adjustedDraft) autoAmount=true;
      const terms = updateHeader();
      if (!rows.length && !unresolved.length) clear();
      else {
        render(terms);
        if (autoSplit) allocate(terms);
      }
      summarize(terms);
      const buttons = form.querySelectorAll('[data-pe-remove]');
      (buttons[index] || buttons[index-1] || get('outstanding')).focus();
      return;
    }
    const reset = event.target.closest('[data-pe-reset]');
    if (reset) for (const el of reset.closest('details').querySelectorAll('input,select')) el.value = '';
    const loadRows = reset || event.target.closest('[data-pe-outstanding]');
    if (!loadRows && !event.target.closest('[data-pe-clear]')) return;
    const terms = updateHeader();
    if (loadRows) load(terms);
    else clear();
    summarize(terms);
  });
  form.addEventListener('draft-restored',()=>restore(JSON.parse(f.allocationDraft.value)));
  form.paymentAllocations = submit=>summarize(updateHeader(),submit || unresolved.length>0);
  restore({entries,unresolved:[],autoAmount,autoSplit,receivedEdited});
}
