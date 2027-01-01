import {installmentPlan,recordInstallmentPayment,releaseInstallments} from './installment-payments.mjs';
import { advanceAllocation, advanceAppliesTo, crossAdvanceAllocation, remittanceAllocation } from '../public/invoice-currency.js';
import { invoiceSchedule, overdueAmount } from '../public/stock-payment-terms.js';

// Journal lines stay in integer base-currency minor units. A withholding also keeps the
// original payment amounts in minor units of the wallet currency.
export const accounts = {
  AD1: ['دفعات مقدمة للموردين', 'asset'], AD2: ['دفعات مقدمة من العملاء', 'liability'],
  WH1: ['ضريبة استقطاع مستحقة', 'liability'], LN1: ['تمويل فواتير قصير الأجل', 'liability'],
  LN2: ['تكلفة تمويل الفواتير', 'expense'], BG1: ['غطاء ضمانات بنكية', 'asset'],
};
export const types = {
  advance: 'دفعة مقدمة', allocate_advance: 'مطابقة دفعة', refund_advance: 'رد دفعة مقدمة',
  unlink_payment: 'فك ارتباط سند', payment_request: 'طلب تحصيل', payment_order: 'أمر دفع',
  dunning: 'مطالبة متأخرة', invoice_finance: 'تمويل فاتورة', finance_repay: 'سداد تمويل',
  bank_guarantee: 'ضمان بنكي', guarantee_release: 'تحرير ضمان', remit_tax: 'توريد الاستقطاع',
  electronic_record: 'تسجيل مرجع إلكتروني',
};
const amounts = new Set(['advance','allocate_advance','refund_advance','invoice_finance','finance_repay','bank_guarantee','remit_tax']);
const cashTypes = new Set(['advance','refund_advance','invoice_finance','finance_repay','bank_guarantee','guarantee_release','remit_tax']);
const notices = new Set(['payment_request','payment_order','dunning']);
export function normalize(e, raw, { txt, money, fail, accountCode, date, scale }) {
  const type = e.type;
  if (type === 'remit_tax') {
    if (raw.settlementRateRef || (raw.fxAccount && raw.cashAccount) || (!raw.fxAccount && raw.paymentRateRef))
      fail('اختر حساب التوريد وسعر الصرف المطابق لعملة الاستقطاع.');
    if (raw.fxAccount) {
      e.fxAccount = txt(raw.fxAccount,'حساب العملة',80);
      e.paymentRateRef = txt(raw.paymentRateRef,'مرجع سعر الصرف',80);
    }
  }
  if (type === 'allocate_advance') {
    if (raw.fxAccount || raw.cashAccount) fail('راجع عملة الدفعة وحسابها وسعر الصرف.');
    for (const field of ['paymentRateRef','settlementRateRef']) {
      if (raw[field]) e[field] = txt(raw[field],'مرجع سعر الصرف',80);
    }
    if (raw.invoiceAmount != null && raw.invoiceAmount !== '') {
      scale(raw.invoiceAmount,3,'المبلغ بعملة الفاتورة',false,Number.MAX_SAFE_INTEGER);
      e.invoiceAmount = String(raw.invoiceAmount);
    }
  }
  if (['advance','refund_advance','unlink_payment'].includes(type)) {
    const transfer = type === 'advance' || type === 'refund_advance';
    if (raw.settlementRateRef || (!transfer && (raw.fxAccount || raw.cashAccount)) ||
        (raw.fxAccount && raw.cashAccount) || (!raw.fxAccount && raw.paymentRateRef))
      fail('راجع عملة الدفعة وحسابها وسعر الصرف.');
    if (raw.fxAccount) {
      e.fxAccount = txt(raw.fxAccount,'حساب العملة',80);
      e.paymentRateRef = txt(raw.paymentRateRef,'مرجع سعر الصرف',80);
    }
  }
  if (amounts.has(type)) {
    if (e.fxAccount || type === 'allocate_advance') scale(raw.amount,3,'المبلغ',false,Number.MAX_SAFE_INTEGER);
    else money(raw.amount, 'المبلغ', false);
    e.amount = String(raw.amount);
  }
  if (cashTypes.has(type) && !e.fxAccount) e.cashAccount = accountCode(raw.cashAccount);
  if (raw.bankAccountRef && ['payment_request','payment_order','bank_guarantee'].includes(type))
    e.bankAccountRef=txt(raw.bankAccountRef,'المرجع',80);
  if (notices.has(type) || ['invoice_finance','electronic_record','allocate_advance','unlink_payment'].includes(type))
    e.invoice = txt(raw.invoice, 'مرجع الفاتورة', 80);
  if (['advance','bank_guarantee'].includes(type)) e.party = txt(raw.party, 'الطرف');
  if (type === 'advance') {
    if (!['ar','ap'].includes(raw.direction)) fail('نوع الذمة غير صالح');
    e.direction = raw.direction;
    if (raw.employee !== undefined && (typeof raw.employee !== 'boolean' || raw.employee && e.direction !== 'ap'))
      fail('نوع الذمة غير صالح');
    if (raw.employee) e.employee = true;
    if (raw.partyRef) e.partyRef = txt(raw.partyRef, 'مرجع الفاتورة', 80);
  }
  if (['refund_advance','allocate_advance','unlink_payment','finance_repay','guarantee_release','remit_tax'].includes(type))
    e.transactionRef = txt(raw.transactionRef, 'مرجع الحركة', 80);
  if (['invoice_finance','bank_guarantee'].includes(type)) {
    e.dueDate = date(raw.dueDate);
    if (e.dueDate < e.date) fail('لا يمكن أن يسبق الاستحقاق تاريخ المستند.');
    e.bank = txt(raw.bank, 'البنك');
  }
  if (type === 'invoice_finance') {
    money(raw.fee);
    e.fee = String(raw.fee);
  }
  if (type === 'bank_guarantee') {
    money(raw.cover);
    e.cover = String(raw.cover);
  }
  if (type === 'electronic_record') e.externalRef = txt(raw.externalRef, 'المرجع الإلكتروني', 100);
  if (type === 'unlink_payment' && !e.note) fail('أدخل سبب الإلغاء');
}

export function create(context) {
  const { invoices, payments, partyKey, post, t, money, fail, balances, sourceTypes, scale, mulDiv, baseCurrency = 'SAR', basePrecision = 2 } = context;
  const advances = new Map(), allocations = [], matched = new Map(), unlinks = [], loans = new Map(), guarantees = new Map();
  const withheld = new Map(), remittances = [], reminders = [], electronic = [], detached = new Set();
  const reversedWithholding = [];
  const invalid = () => fail('راجع ارتباط المستند والطرف وتاريخ الحركة.');
  const exceeds = () => fail('المبلغ يتجاوز الرصيد المتاح.');
  const details = (e, value, detail) => ({ ref:e.ref, date:e.date, value, detail });
  function addAdvance(e, party, key, side, value, foreign) {
    const advanceAccount=e.postedCompanyAccounts?.[side==='ar'?'defaultAdvanceReceivedAccount':'defaultAdvancePaidAccount'];
    advances.set(e.ref, { ref:e.ref, date:e.date, side, party, key, total:value, balance:value,
      ...(advanceAccount && {advanceAccount}),
      ...(e.employee && {employee:true}),
      ...(e.fxAccount && {fxAccount:e.fxAccount}), ...(foreign && {foreign}) });
  }
  // A paid supplier credit can be refunded or matched exactly like an
  // unallocated payment. Cash changes only when a refund voucher is issued.
  function supplierCredit(e,bill,value) {
    addAdvance(e,bill.party,partyKey(bill),'ap',value);
    const row=advances.get(e.ref);
    row.creditInvoice=bill.ref;
    return row.advanceAccount || 'AD1';
  }
  function exchangeLines(gain, reverse = false) {
    if (!gain) return [];
    const account = gain > 0 ? 'FX2' : 'FX3';
    const debit = reverse ? gain : -gain;
    return [[account,Math.max(0,debit),Math.max(0,-debit)]];
  }
  function receiveOrPayAdvance(e, issue) {
    const incoming = e.direction === 'ar';
    let value, lines, foreign;
    if (e.fxAccount) {
      const wallet = context.fxWallet(e.fxAccount);
      if (!wallet) fail('حساب العملة غير متاح في تاريخ الحركة.');
      const {currency,precision} = wallet;
      const total = scale(e.amount,precision,'المبلغ بالعملة الأجنبية',false);
      const transfer = context.transferWallet(e,total,null,incoming);
      ({value,lines} = transfer);
      foreign = {currency,precision,total,balance:total,rateRef:e.paymentRateRef,fxRate:transfer.paymentFxRate};
    } else {
      value = money(e.amount);
      lines = [[e.cashAccount,incoming ? value : 0,incoming ? 0 : value]];
    }
    addAdvance(e,e.party,partyKey(e),e.direction,value,foreign);
    const account=advances.get(e.ref).advanceAccount;
    if (incoming) issue(...lines,[account || 'AD2',0,value]);
    else issue([account || 'AD1',value,0],...lines);
    return details(e,value,e.party);
  }
  // Funds moved when the advance was made. Cross-matching only releases the
  // two carrying amounts. Replay must always use the explicitly posted quotes.
  function priceMatch(e,advance,bill,amount) {
    const from = advance.foreign, to = bill.foreign;
    if (from?.currency === to?.currency) {
      if (e.paymentRateRef || e.settlementRateRef || e.invoiceAmount) invalid();
      if (amount > (to?.balance ?? bill.balance)) exceeds();
      const allocation = advanceAllocation(advance,bill,amount);
      if (!allocation) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
      return {...allocation,invoiceAmount:amount};
    }
    const {paymentRateRef,settlementRateRef} = e;
    if (!!from !== !!paymentRateRef || !!to !== !!settlementRateRef)
      fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    const rates = [paymentRateRef,settlementRateRef].filter(Boolean).map(context.fxRate);
    if (rates.some(rate=>!rate)) fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    const price = crossAdvanceAllocation(advance,bill,amount,rates,e.date,{paymentRateRef,settlementRateRef},baseCurrency);
    if (!price || (e.invoiceAmount &&
        scale(e.invoiceAmount,to?.precision ?? basePrecision,'المبلغ بعملة الفاتورة',false) !== price.invoiceAmount))
      fail('راجع مبلغ المطابقة وسعري الصرف ورصيد الفاتورة.');
    return {...price,cross:true,advanceAmount:amount,
      ...(from && {advanceForeign:{currency:from.currency,precision:from.precision,amount}})};
  }
  function applyAdvance(e, bill, issue) {
    const source = e.transactionRef, advance = advances.get(source);
    if (!advance || (bill && (advance.side !== bill.side || advance.key !== partyKey(bill)))) invalid();
    if (bill && !advanceAppliesTo(advance,bill)) fail('لا تُطابق سلفة الموظف إلا مع أجوره المستحقة.');
    const f = advance.foreign, wallet = context.fxWallet(e.fxAccount);
    if (!bill && ((e.fxAccount && !wallet) || f?.currency !== wallet?.currency || f?.precision !== wallet?.precision))
      fail('راجع عملة الدفعة وحسابها وسعر الصرف.');
    const amount = f ? scale(e.amount,f.precision,'المبلغ بالعملة الأجنبية',false) : money(e.amount,'المبلغ',false);
    if (amount > (f?.balance ?? advance.balance)) exceeds();
    const allocation = bill ? priceMatch(e,advance,bill,amount) : advanceAllocation(advance,null,amount);
    if (!allocation) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
    const ar = advance.side === 'ar', {value} = allocation;
    const target = bill ? bill.foreign : f;
    const row = {ref:e.ref,date:e.date,source,invoice:e.invoice,value,side:advance.side,party:advance.party,
      ...(target && {foreign:{currency:target.currency,precision:target.precision,amount:allocation.invoiceAmount ?? amount}})};
    const leg = ar ? [advance.advanceAccount || 'AD2',value,0] : [advance.advanceAccount || 'AD1',0,value];
    if (bill) {
      const {applied,realized} = allocation;
      const plan=installmentPlan(context,e,bill,allocation.invoiceAmount,{advance:true});
      const breakdown=recordInstallmentPayment(e,bill,plan,applied);
      if (plan?.freeze) Object.assign(row,breakdown);
      bill.paid += applied;
      bill.balance -= applied;
      if (target) {
        target.paid += allocation.invoiceAmount;
        target.balance -= allocation.invoiceAmount;
      }
      issue(leg,[bill.account,ar ? 0 : applied,ar ? applied : 0],...exchangeLines(realized));
      Object.assign(row,allocation);
      matched.set(e.ref,row);
    } else if (f) {
      const transfer = context.transferWallet(e,amount,value,!ar);
      issue(leg,...transfer.lines);
      Object.assign(row,{applied:transfer.value,realized:transfer.realized,fxAccount:e.fxAccount,
        paymentRateRef:e.paymentRateRef,paymentFxRate:transfer.paymentFxRate});
    } else {
      issue(leg,[e.cashAccount,ar ? 0 : value,ar ? value : 0]);
      Object.assign(row,{applied:value,realized:0});
    }
    advance.balance -= value;
    if (f) f.balance -= amount;
    allocations.push(row);
    return details(e,value,source);
  }
  // Reopen the invoice in its own denomination, leaving the original bank
  // movement, clearance, wallet cost and any wallet gain untouched.
  function unlink(e, bill, issue) {
    const source = e.transactionRef, allocation = matched.get(source);
    const payment = allocation ?? payments.get(source);
    // The gross payment becomes an advance. The net cheque and the tax
    // obligation (including any remittances) still belong to that payment.
    if (!payment || payment.invoice !== bill.ref || detached.has(source)) invalid();
    const {value,applied = value,realized = 0} = payment;
    const f = bill.foreign, amount = allocation ? allocation.foreign?.amount : payment.amount;
    if (applied > bill.paid || (f && (!amount || amount > f.paid))) invalid();
    detached.add(source);
    if (allocation) {
      const advance = advances.get(allocation.source);
      advance.balance += value;
      if (advance.foreign) advance.foreign.balance += allocation.advanceAmount ?? amount;
    } else {
      payment.detached = true;
      const net=amount-(payment.discounted ?? 0);
      addAdvance(e,bill.party,partyKey(bill),bill.side,value,f && {currency:f.currency,precision:f.precision,
        total:net,balance:net,rateRef:payment.rateRef,fxRate:payment.fxRate});
    }
    bill.paid -= applied;
    bill.balance += applied;
    if (f) {
      f.paid -= amount;
      f.balance += amount;
    }
    const reversal = [...exchangeLines(realized,true),...releaseInstallments(bill,payment,source,fail)];
    if (bill.paid<(bill.discounted ?? 0) || f && f.paid<(f.discounted ?? 0)) invalid();
    const account=advances.get(allocation?.source ?? e.ref).advanceAccount;
    if (bill.side === 'ar') issue([bill.account,applied,0],[account || 'AD2',0,value],...reversal);
    else issue([account || 'AD1',value,0],[bill.account,0,applied],...reversal);
    unlinks.push({ref:e.ref,date:e.date,source,invoice:e.invoice,value,applied,realized:realized ? -realized : 0,
      side:bill.side,party:bill.party,advance:allocation?.source ?? e.ref,
      ...(payment.cheque && {cheque:payment.cheque}), ...(payment.tax && {tax:payment.tax}),
      ...(allocation?.cross && {cross:true,advanceAmount:allocation.advanceAmount,advanceForeign:allocation.advanceForeign,
        invoiceAmount:allocation.invoiceAmount,paymentRateRef:allocation.paymentRateRef,settlementRateRef:allocation.settlementRateRef}),
      ...(f && {foreign:{currency:f.currency,precision:f.precision,amount}})});
    return details(e,value,source);
  }
  function apply(e) {
    const { type, ref, cashAccount:cash, transactionRef:source } = e;
    const issue = (...lines) => post(e.date, ref, t(types[type]) + (e.invoice ? ' · ' + e.invoice : ''), lines);
    const bill = invoices.get(e.invoice);
    if (e.invoice && !bill) invalid();
    if (type === 'advance') return receiveOrPayAdvance(e,issue);
    if (type === 'unlink_payment') return unlink(e,bill,issue);
    if (type === 'allocate_advance' || type === 'refund_advance') return applyAdvance(e,bill,issue);
    const value = e.amount && !e.fxAccount ? money(e.amount) : 0;
    if (notices.has(type)) {
      const template = type === 'dunning' && context.paymentTerms?.get(bill.ref);
      const paymentSchedule = template && invoiceSchedule(bill,template);
      const dueDate = paymentSchedule && paymentSchedule.find(row => row.balance > 0)?.date;
      const amount = e.issuedAmount ?? (template ? overdueAmount({paymentSchedule},e.date) : bill.balance);
      if (!Number.isSafeInteger(amount) || amount <= 0 || bill.side !== (type === 'payment_order' ? 'ap' : 'ar') ||
          (type === 'dunning' && e.date <= (paymentSchedule ? paymentSchedule[0].date : bill.dueDate))) invalid();
      if (reminders.some(row => row.type === type && row.invoice === bill.ref && row.date === e.date)) invalid();
      reminders.push({ type, ref, date:e.date, invoice:bill.ref, amount,
        ...(dueDate && dueDate < e.date && {dueDate}),
        ...(e.bankAccountRef && {bankAccountRef:e.bankAccountRef}) });
      return details(e, amount, bill.ref);
    }
    if (type === 'electronic_record') {
      if (!['sale','purchase'].includes(sourceTypes.get(e.invoice)) ||
          electronic.some(row => row.externalRef === e.externalRef || row.invoice === bill.ref)) invalid();
      electronic.push({ ref, date:e.date, invoice:bill.ref, externalRef:e.externalRef });
      return details(e, bill.total, bill.ref);
    }
    if (type === 'invoice_finance') {
      const fee = money(e.fee);
      if (bill.side !== 'ar' || [...loans.values()].some(row => row.invoice === bill.ref && row.balance)) invalid();
      if (value > bill.balance || fee >= value) exceeds();
      loans.set(ref, { ref, date:e.date, bank:e.bank, invoice:bill.ref, dueDate:e.dueDate, value, fee, balance:value });
      issue([cash,value-fee,0], ['LN2',fee,0], ['LN1',0,value]);
      return details(e, value, bill.ref);
    }
    if (type === 'bank_guarantee') {
      const cover = money(e.cover);
      if (cover > value) exceeds();
      guarantees.set(ref, { ref, date:e.date, bank:e.bank, party:e.party, dueDate:e.dueDate, value, cover,
        ...(e.bankAccountRef && {bankAccountRef:e.bankAccountRef}) });
      if (cover) issue(['BG1',cover,0], [cash,0,cover]);
      return details(e, value, e.party);
    }
    if (type === 'guarantee_release') {
      const row = guarantees.get(source);
      if (!row || row.released) invalid();
      row.released = ref;
      if (row.cover) issue([cash,row.cover,0], ['BG1',0,row.cover]);
      return details(e, row.cover, source);
    }
    if (type === 'remit_tax') return remit(e,issue);
    const row = loans.get(source);
    if (!row) invalid();
    if (value > row.balance) exceeds();
    row.balance -= value;
    issue(['LN1',value,0], [cash,0,value]);
    return details(e, value, source);
  }
  function withhold(e, tax, amount, settlement) {
    const w=e.postedWithholding;
    const row = {...w,ref:e.ref,date:e.date,invoice:e.invoice || e.ref,rate:w?.rate ?? e.withholdingRate,
      amount,tax,net:w?.net ?? amount-tax,balance:tax};
    if (e.fxAccount) {
      const {fxAccount,paymentCurrency,paymentPrecision,paymentAmount,paymentTax,paymentNet,
        paymentRateRef,paymentFxRate} = settlement ?? {};
      const wallet = context.fxWallet(fxAccount);
      if (fxAccount !== e.fxAccount || !wallet || wallet.currency !== paymentCurrency || wallet.precision !== paymentPrecision ||
          ![paymentAmount,paymentTax,paymentNet].every(n=>Number.isSafeInteger(n) && n > 0) ||
          paymentTax + paymentNet !== paymentAmount || !paymentRateRef || !paymentFxRate ||
          paymentTax !== (w ? mulDiv(paymentAmount,tax,amount) : mulDiv(paymentAmount,scale(e.withholdingRate,2,'نسبة الاستقطاع'),10000)))
        fail('راجع مبلغ الاستقطاع وحساب المورد.');
      Object.assign(row,{fxAccount,paymentCurrency,paymentPrecision,paymentAmount,paymentTax,paymentNet,
        paymentBalance:paymentTax,paymentRateRef,paymentFxRate});
    } else {
      Object.assign(row,{paymentCurrency:baseCurrency,paymentPrecision:basePrecision,paymentAmount:amount,paymentTax:tax,
        paymentNet:row.net,paymentBalance:tax});
    }
    withheld.set(e.ref,row);
  }
  function withholdJournal(e,w) {
    withheld.set(e.ref,{...w,ref:e.ref,date:e.date,journal:true,amount:w.gross,balance:w.tax,
      paymentCurrency:baseCurrency,paymentPrecision:basePrecision,paymentAmount:w.gross,paymentTax:w.tax,
      paymentNet:w.net,paymentBalance:w.tax});
  }
  function reverseWithholding(e) {
    const w = withheld.get(e.journalRef);
    if (!w?.journal || w.tax!==w.balance) fail('ألغِ سندات توريد الاستقطاع قبل عكس القيد.');
    reversedWithholding.push({...w,reversedOn:e.date,reversedBy:e.ref});
    withheld.delete(e.journalRef);
  }
  function remit(e,issue) {
    const {ref,date,transactionRef,fxAccount,cashAccount,paymentRateRef} = e;
    const row = withheld.get(transactionRef);
    if (!row || row.date > date) invalid();
    const {paymentCurrency:originalCurrency,paymentPrecision:originalPrecision} = row;
    if (fxAccount) {
      const wallet = context.fxWallet(fxAccount);
      if (!wallet || wallet.date > date || wallet.currency !== originalCurrency || wallet.precision !== originalPrecision)
        fail('اختر حساب التوريد وسعر الصرف المطابق لعملة الاستقطاع.');
    }
    const paymentAmount = fxAccount ? scale(e.amount,originalPrecision,'المبلغ بالعملة الأجنبية',false) : money(e.amount);
    if (paymentAmount > (fxAccount ? row.paymentBalance : row.balance)) exceeds();
    const allocation = remittanceAllocation(row,paymentAmount,!!fxAccount);
    if (!allocation) fail('راجع دقة مبلغ التوريد والرصيد المتبقي بعملة الاستقطاع.');
    const {applied,originalAmount} = allocation;
    const voucher = {ref,date,transactionRef,invoice:row.invoice,applied,originalAmount,originalCurrency,
      originalPrecision,paymentAmount};
    if (fxAccount) {
      const {lines,value,realized,paymentFxRate,paymentCurrency,paymentPrecision} =
        context.transferWallet(e,paymentAmount,applied);
      if (!Number.isSafeInteger(value) || value <= 0 || realized !== applied - value ||
          paymentCurrency !== originalCurrency || paymentPrecision !== originalPrecision) invalid();
      issue([row.account || 'WH1',applied,0],...lines);
      Object.assign(voucher,{fxAccount,paymentRateRef,paymentFxRate,paymentCurrency,paymentPrecision,value,realized});
    } else {
      issue([row.account || 'WH1',applied,0],[cashAccount,0,applied]);
      Object.assign(voucher,{cashAccount,paymentCurrency:baseCurrency,paymentPrecision:basePrecision,value:applied,realized:0});
    }
    row.balance -= applied;
    row.paymentBalance -= originalAmount;
    remittances.push(voucher);
    return details(e,voucher.value,transactionRef);
  }
  function result() {
    const sum = (rows, get) => [...rows.values()].reduce((n, row) => n + get(row), 0);
    const deposits=new Map([['AD1',0],['AD2',0]]);
    for (const row of advances.values()) {
      const ar=row.side==='ar',account=row.advanceAccount || (ar?'AD2':'AD1');
      deposits.set(account,(deposits.get(account) || 0)+(ar?-row.balance:row.balance));
    }
    if ([...deposits].some(([account,value])=>value!==balances[account]) ||
        sum(loans, a => a.balance) !== -balances.LN1 ||
        sum(guarantees, a => a.released ? 0 : a.cover) !== balances.BG1 ||
        sum(withheld, a => !a.account || a.account==='WH1' ? a.balance : 0) !== -balances.WH1)
      fail('فشل مطابقة السجلات الفرعية مع الحسابات');
    return { advances:[...advances.values()], allocations, unlinks, loans:[...loans.values()], reminders,
      guarantees:[...guarantees.values()], withheld:[...withheld.values()], remittances, detached:[...detached], electronic,
      ...(reversedWithholding.length && {reversedWithholding}) };
  }
  return { apply, result, supplierCredit, withhold, withholdJournal, reverseWithholding, adjustments:() => [...allocations, ...unlinks],
    financedInvoices:() => new Set([...loans.values()].filter(l=>l.balance).map(l=>l.invoice)) };
}
