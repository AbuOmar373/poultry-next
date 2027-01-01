import { discountedBill,returnDiscount } from '../public/installment-settlement.js';
import { paymentAmounts, priceForeignInvoice, settlementAmounts, toHalalas, walletTransfer } from '../public/invoice-currency.js';

// Quantities are thousandths of a foreign unit. A rate is base units per foreign
// unit to six decimals. The general ledger only ever receives integer minor units.
export const accounts = {
  FX1: ['أرصدة العملات الأجنبية', 'asset'],
  FX2: ['أرباح صرف محققة', 'income'],
  FX3: ['خسائر صرف محققة', 'expense'],
  FX4: ['أرباح صرف غير محققة', 'income'],
  FX5: ['خسائر صرف غير محققة', 'expense'],
};

export const types = {
  fx_account: 'فتح حساب عملة أجنبية',
  fx_rate: 'تسجيل سعر صرف',
  fx_clearance: 'مطابقة حركة عملة أجنبية',
  fx_buy: 'شراء عملة أجنبية',
  fx_sell: 'بيع عملة أجنبية',
  fx_revalue: 'إعادة تقييم العملة',
};

export function normalize(e, raw, { fail, txt, scale, accountCode, baseCurrency = 'SAR' }) {
  if (e.type === 'fx_account' || e.type === 'fx_rate') {
    e.currency = txt(raw.currency, 'رمز العملة', 3).toUpperCase();
    if (e.currency === baseCurrency) fail('اختر عملة مختلفة عن عملة الشركة الأساسية.');
    if (!/^[A-Z]{3}$/.test(e.currency))
      fail('أدخل رمز عملة أجنبية من ثلاثة أحرف لاتينية مثل USD.');
    if (e.type === 'fx_account') {
      e.fxName = txt(raw.fxName, 'اسم الحساب', 80);
      e.precision = scale(raw.precision ?? 2, 0, 'منازل العملة العشرية', true, 3);
    } else {
      if (!['market', 'buy', 'sell'].includes(raw.purpose)) fail('راجع استخدام سعر الصرف.');
      e.purpose = raw.purpose;
      scale(raw.fxRate, 6, 'سعر الصرف', false);
      e.fxRate = String(raw.fxRate).trim();
    }
    return;
  }
  e.fxAccount = txt(raw.fxAccount, 'حساب العملة', 80);
  if (e.type === 'fx_clearance') {
    e.transactionRef = txt(raw.transactionRef, 'مرجع الحركة', 80);
    return;
  }
  e.rateRef = txt(raw.rateRef, 'مرجع سعر الصرف', 80);
  if (e.type !== 'fx_revalue') {
    e.cashAccount = accountCode(raw.cashAccount);
    scale(raw.units, 3, 'المبلغ بالعملة الأجنبية', false);
    e.units = String(raw.units).trim();
  }
}

const positive = value => Math.max(value, 0);
const line = (account, signedDebit) => [account, positive(signedDebit), positive(-signedDebit)];

// Unlinking a payment reverses only the invoice difference. Resolve the
// original payment's accounts, even if the company has since changed them.
export function exchangePostings(events) {
  const defaults=new Map();
  for (const e of events) {
    const c=e.postedCompanyAccounts;
    if (c?.exchangeGainAccount || c?.exchangeLossAccount || c?.exchangeGainLossAccount)
      defaults.set(e.ref,c);
  }
  if (!defaults.size) return (_,lines)=>lines;
  for (const e of events) if (e.type==='unlink_payment' && defaults.has(e.transactionRef))
    defaults.set(e.ref,defaults.get(e.transactionRef));
  return (ref,lines)=>{
    const c=defaults.get(ref);
    if (!c) return lines;
    return lines.map(row=>{
      const [control,debit,credit]=row;
      if (!['FX2','FX3'].includes(control)) return row;
      const target=(control==='FX2'?c.exchangeGainAccount:c.exchangeLossAccount) || c.exchangeGainLossAccount;
      return !target || target===control ? row : [target,debit,credit,{fxControl:control}];
    });
  };
}

export function create({ post, t, fail, balances, journal, scale, mulDiv, advanceAdjustments, allocateBankAmount, baseCurrency = 'SAR', basePrecision = 2 }) {
  const valuations=new WeakMap();
  const holdings = new Map(), rates = new Map(), precision = new Map(), quotes = new Set();
  const movements = [], settlements = [], byRef = new Map();
  function add(a, b) {
    const sum = a + b;
    if (!Number.isSafeInteger(sum)) fail('تجاوز حد الدقة الحسابية');
    return sum;
  }
  function apply(e) {
    const { type, date, ref, currency } = e;
    if (type === 'fx_account') {
      if (precision.has(currency) && precision.get(currency) !== e.precision)
        fail('استخدم عدد المنازل العشرية نفسه لجميع حسابات هذه العملة.');
      precision.set(currency, e.precision);
      holdings.set(ref, { ref, date, currency, fxName: e.fxName, precision: e.precision,
        units: 0, book: 0, cost: 0, realized: 0, unrealized: 0 });
      return { value: 0, detail: currency + ' · ' + e.fxName };
    }
    if (type === 'fx_rate') {
      if (!precision.has(currency)) fail('افتح حسابًا لهذه العملة أولًا.');
      const key = [currency, date, e.purpose].join('/');
      if (quotes.has(key)) fail('سعر الصرف مسجل لهذه العملة والاستخدام والتاريخ.');
      quotes.add(key);
      rates.set(ref, { ref, date, currency, fxRate: e.fxRate, purpose: e.purpose,
        ...(e.provider ? {provider:e.provider,sourceDate:e.sourceDate} : {}) });
      return { value: 0, detail: currency + ' · ' + e.fxRate };
    }

    if (type === 'fx_clearance') {
      const movement = byRef.get(e.transactionRef);
      if (!movement?.units || movement.fxAccount !== e.fxAccount || movement.date > date)
        fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
      const amount = movement.units / 10 ** (3 - holdings.get(e.fxAccount).precision);
      if (allocateBankAmount(movement, e, amount)) movement.clearance = {ref,date};
      return {value:0,detail:e.fxAccount + ' · ' + e.transactionRef};
    }
    // A voucher references one specific dated quote. Later quotes and
    // backdated imports must never change the equivalent paid for an earlier trade.
    const account = holdings.get(e.fxAccount);
    const rate = rates.get(e.rateRef);
    if (!account) fail('حساب العملة غير متاح في تاريخ الحركة.');
    if (!rate || rate.currency !== account.currency ||
        (rate.purpose !== 'market' && type !== 'fx_' + rate.purpose))
      fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    const quantity = type === 'fx_revalue' ? account.units : scale(e.units, 3, 'المبلغ بالعملة الأجنبية', false);
    if (quantity % 10 ** (3 - account.precision)) fail('راجع المنازل العشرية لمبلغ العملة.');
    if (type !== 'fx_buy' && (!quantity || quantity > account.units))
      fail('رصيد حساب العملة الأجنبية غير كافٍ.');
    const equivalent = toHalalas(quantity, 3, scale(rate.fxRate, 6, 'سعر الصرف', false), basePrecision);
    if (!equivalent) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
    const { movement, lines } = moveWallet(e, account, rate, quantity, equivalent);
    const detail = [account.currency, account.fxName, rate.fxRate].join(' · ');
    post(date, ref, t(types[type]) + ' · ' + detail, lines);
    const value = Math.abs(movement.cash || movement.bookChange);
    return { value, detail };
  }

  // A trade has a base-currency cash leg. An invoice settlement has a receivable or
  // payable leg instead, posted with these lines by the invoice engine.
  function moveWallet(e, account, rate, quantity, equivalent, invoiceDifference = 0, incoming = ['receive','fx_buy'].includes(e.type)) {
    const { type, date, ref } = e;
    const oldBook = account.book, oldUnrealized = account.unrealized;
    const cash = type === 'fx_buy' ? -equivalent : type === 'fx_sell' ? equivalent : 0;
    let realized = 0, units = 0;
    if (type === 'fx_revalue') {
      if (equivalent === oldBook) fail('القيمة الدفترية تطابق سعر الصرف المحدد.');
      account.book = equivalent;
    } else {
      units = incoming ? quantity : -quantity;
      if (account.units + units < 0) fail('رصيد حساب العملة الأجنبية غير كافٍ.');
      const next = walletTransfer(account, units, equivalent);
      if (!next) fail('تجاوز حد الدقة الحسابية');
      realized = next.realized;
      account.units = next.units;
      account.cost = next.cost;
      account.book = next.book;
      account.realized = add(account.realized, realized);
    }
    account.unrealized = account.book - account.cost;
    const bookChange = account.book - oldBook;
    // Keep gains and losses from the wallet and invoice on their own sides
    // even when equal and opposite. Release prior revaluation only once.
    // A partial sale releases the original valuation account. A new
    // valuation can switch accounts, clearing the previous balance first.
    const oldAccount=valuations.get(account) || (oldUnrealized>0?'FX4':'FX5');
    const newAccount=(type==='fx_revalue'?e.postedCompanyAccounts?.unrealizedExchangeGainLossAccount:valuations.get(account)) ||
      (account.unrealized>0?'FX4':'FX5');
    if (account.unrealized) valuations.set(account,newAccount);
    else valuations.delete(account);
    const valuation=(target,debit)=>['FX4','FX5'].includes(target) ? line(target,debit) :
      [...line(target,debit),{fxControl:'unrealized'}];
    const lines = [
      line('FX1', bookChange),
      line('FX2', -add(positive(realized), positive(invoiceDifference))),
      line('FX3', add(positive(-realized), positive(-invoiceDifference))),
      ...(oldAccount===newAccount ? [valuation(newAccount,oldUnrealized-account.unrealized)] :
        [valuation(oldAccount,oldUnrealized),valuation(newAccount,-account.unrealized)]),
    ];
    if (cash) lines.push(line(e.cashAccount, cash));
    const movement = { date, ref, type, fxAccount: account.ref, rateRef: rate.ref, cashAccount: e.cashAccount,
      ...(e.invoice ? { invoice:e.invoice } : {}),
      ...(e.invoice || ['remit_tax','advance','refund_advance'].includes(type) ? { equivalent, invoiceDifference } : {}),
      units, bookChange, cash, realized, revaluation: account.unrealized - oldUnrealized,
      balance: account.units, book: account.book, cost:account.cost };
    movements.push(movement);
    byRef.set(ref,movement);
    return { movement, lines:lines.filter(([, debit, credit]) => debit || credit) };
  }
  function quote(ref, sale, expected) {
    const row = rates.get(ref);
    if (!row || (expected && expected !== row.currency) ||
        (row.purpose !== 'market' && row.purpose !== (sale ? 'sell' : 'buy')))
      fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    return { currency:row.currency, precision:precision.get(row.currency), fxRate:row.fxRate, rateRef:ref };
  }

  // Source amounts stay in minor units of the invoice currency. Wallet units
  // move only when a settlement explicitly names a foreign account.
  function priceInvoice(e) {
    const rate = quote(e.invoiceRateRef, e.type === 'sale');
    const freight = scale(e.freight ?? '0', rate.precision, 'النقل');
    const amounts = priceForeignInvoice({
      quantity:scale(e.qty, 3, 'الكمية', false), price:scale(e.price, 4, 'سعر الوحدة'), freight,
      vat:scale(e.taxRate ?? '0', 2, 'نسبة الضريبة'), precision:rate.precision, basePrecision,
      rate:scale(rate.fxRate, 6, 'سعر الصرف', false),
    });
    if (!amounts) fail('تجاوز حد الدقة الحسابية');
    const { net, tax, total, bookNet, bookTax } = amounts;
    if (!bookNet) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
    return { net:bookNet, tax:bookTax, foreign:{ ...rate, net, freight, tax, total,
      paid:0, balance:total, returned:0, refunded:0 } };
  }

  function paymentSource(e, invoiceRate, incoming = e.type === 'receive') {
    if (e.cashAccount) fail('اختر حسابًا واحدًا للسداد بالعملة الأساسية أو الأجنبية.');
    const account = holdings.get(e.fxAccount);
    if (!account) fail('حساب العملة غير متاح في تاريخ الحركة.');
    const sameCurrency = account.currency === invoiceRate?.currency;
    if (sameCurrency && e.paymentRateRef && e.paymentRateRef !== invoiceRate.rateRef)
      fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    const rateRef = sameCurrency ? invoiceRate.rateRef : e.paymentRateRef;
    const {fxRate} = quote(rateRef, incoming, account.currency);
    return { account, sameCurrency, rate:rates.get(rateRef), micros:scale(fxRate,6,'سعر الصرف',false),
      fields:{ fxAccount:account.ref, paymentCurrency:account.currency, paymentPrecision:account.precision,
        paymentRateRef:rateRef, paymentFxRate:fxRate } };
  }

  function settleInvoice(e, bill, applyWithholding,plan) {
    const f = bill.foreign;
    const rate = f ? quote(e.settlementRateRef ?? f.rateRef, bill.side === 'ar', f.currency)
      : { currency:baseCurrency, precision:basePrecision, fxRate:'1' };
    const amount = scale(e.amount, rate.precision, f ? 'المبلغ بالعملة الأجنبية' : 'المبلغ', false);
    if (amount > (f?.balance ?? bill.balance)) fail('المبلغ يتجاوز رصيد الفاتورة');
    const micros = scale(rate.fxRate, 6, 'سعر الصرف', false);
    const net=plan?.net ?? amount;
    const payable=discountedBill(bill,amount,plan?.discounted);
    const row = { date:e.date, ref:e.ref, invoice:bill.ref, ...rate, amount,
      ...(plan?.discounted && {discounted:plan.discounted,baseDiscount:plan.baseDiscount}) };
    let wallet;
    if (e.fxAccount) {
      const source = paymentSource(e, rate);
      const bps = scale(e.withholdingRate ?? '0', 2, 'نسبة الاستقطاع', true, 9999);
      const amounts = paymentAmounts(payable, net, micros, source.account.precision, source.micros, bps, source.sameCurrency, basePrecision);
      if (!amounts) fail('راجع مبلغ السداد والاستقطاع ودقة العملتين.');
      if (e.withholdingCategory) applyWithholding(e,bill,amounts.value,amounts);
      Object.assign(row, source.fields, amounts);
      const units = row.paymentNet * 10 ** (3 - row.paymentPrecision);
      wallet = moveWallet(e, source.account, source.rate, units, row.value - row.tax, row.realized);
      row.walletRealized = wallet.movement.realized;
      row.walletRevaluation = wallet.movement.revaluation;
    } else {
      const amounts = settlementAmounts(payable, net, micros, scale(f.fxRate, 6, 'سعر الصرف'), basePrecision);
      if (!amounts) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
      Object.assign(row, amounts);
    }
    if (plan?.baseDiscount) row.applied+=plan.baseDiscount;
    if (f) {
      f.paid += amount;
      f.balance -= amount;
    }
    settlements.push(row);
    return wallet ? { ...row, walletLines:wallet.lines } : row;
  }

  function transferWallet(e, minor, applied, incoming = false) {
    const {account, rate, micros, fields} = paymentSource(e, undefined, incoming);
    const value = toHalalas(minor, account.precision, micros, basePrecision);
    if (!value) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
    const realized = applied == null ? 0 : incoming ? value - applied : applied - value;
    const units = minor * 10 ** (3 - account.precision);
    const {lines} = moveWallet(e, account, rate, units, value, realized, incoming);
    return {lines, value, realized, ...fields};
  }

  // A stock credit reverses the invoice at its original carrying amount.
  // Compute both cumulative shares independently, then clear the last
  // minor unit on either side when its corresponding foreign balance closes.
  function creditInvoice(e, bill, share, bookTotal, lineForeign = bill.foreign, adjustedTax) {
    const f = bill.foreign;
    const net = share(lineForeign.net), tax = adjustedTax ?? share(lineForeign.tax), total = net + tax;
    if (total<=0) fail('راجع كمية المرتجع ودقة قيمة الفاتورة.');
    const refund = e.refundAmount ? scale(e.refundAmount, f.precision, 'المبلغ المسترد', false) : 0;
    if (refund > f.paid-(f.discounted ?? 0) || refund > total) fail('المبلغ يتجاوز الرصيد المتاح.');
    const discountReversal=returnDiscount(f,total,refund);
    const bookDiscountReversal=discountReversal?bill.discounted:0;
    const cleared=refund+discountReversal;
    if (total - cleared > f.balance) fail('قيمة المرتجع تتجاوز الرصيد غير المسدد للفاتورة.');
    const bookRefund = discountReversal ? bill.paid-bookDiscountReversal : !refund ? 0 : refund === total ? bookTotal :
      refund === f.paid ? bill.paid : total - refund === f.balance ? bookTotal - bill.balance :
      mulDiv(bookTotal, refund, total);
    f.paid -= cleared;
    if (discountReversal) delete f.discounted;
    f.refunded += refund;
    f.returned += total;
    f.balance -= total - cleared;
    if ((refund && bookRefund <= 0) || (f.paid === 0) !== (bill.paid === bookRefund+bookDiscountReversal) ||
        (f.balance === 0) !== (bill.balance === bookTotal - bookRefund - bookDiscountReversal))
      fail('راجع كمية المرتجع ودقة قيمة الفاتورة.');
    return { currency:f.currency, precision:f.precision, net, tax, total, refund, bookRefund,
      ...(discountReversal && {discountReversal,bookDiscountReversal}) };
  }

  function result() {
    const accounts = [...holdings.values()];
    const sum = key => accounts.reduce((n, row) => add(n, row[key]), 0);
    const invoiceGains = settlements.reduce((total,row) => add(total, row.realized), sum('realized'));
    const advanceGains = advanceAdjustments().reduce((total,row) => add(total, row.realized), invoiceGains);
    const realized = movements.reduce((total,row) =>
      row.type === 'remit_tax' ? add(total, row.invoiceDifference) : total, advanceGains);
    // Shared gain/loss accounts may also carry non-FX postings. Include
    // just the marked lines, preserving reconciliation of dedicated ledgers.
    let realizedGL=-balances.FX2-balances.FX3,unrealizedGL=-balances.FX4-balances.FX5;
    for (const entry of journal ?? []) for (const {account,debit,credit,fxControl} of entry.lines) {
      if (fxControl==='unrealized') unrealizedGL=add(unrealizedGL,credit-debit);
      else if (fxControl && !['FX2','FX3'].includes(account)) realizedGL=add(realizedGL,credit-debit);
    }
    if (sum('book') !== balances.FX1 || realized !== realizedGL || sum('unrealized') !== unrealizedGL)
      fail('أرصدة العملات لا تطابق دفتر الأستاذ.');
    return { accounts, rates: [...rates.values()], movements, settlements };
  }
  return { apply, result, priceInvoice, settleInvoice, creditInvoice, transferWallet, rate:ref => rates.get(ref), wallet:ref => holdings.get(ref) };
}
