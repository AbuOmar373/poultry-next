import { currencyPrecision } from './base-currency.js';

// Shared browser preview and posting arithmetic. Inputs are integers:
// quantity in thousandths, unit price in ten-thousandths, VAT in basis points,
// exchange rate in millionths of the book currency, freight in invoice minor units.
const round = (value, divisor) => (value + divisor / 2n) / divisor;

// Convert once from the invoice currency to integer ledger minor units.
export function toHalalas(minor, precision, rate, basePrecision = 2) {
  const converted = round(BigInt(minor) * BigInt(rate), 10n ** BigInt(precision + 6 - basePrecision));
  return converted <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(converted) : null;
}

export function priceForeignInvoice({ quantity, price, freight, vat, rate, precision, basePrecision = 2 }) {
  const net = round(BigInt(quantity) * BigInt(price), 10n ** BigInt(7 - precision)) + BigInt(freight);
  const tax = round(net * BigInt(vat), 10000n);
  if (net + tax > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  // Translate each posted component separately so VAT on the printed document
  // always matches the tax account, including the last minor unit.
  const bookNet = toHalalas(net, precision, rate, basePrecision);
  const bookTax = toHalalas(tax, precision, rate, basePrecision);
  if (bookNet == null || bookTax == null || !Number.isSafeInteger(bookNet + bookTax)) return null;
  return { net:Number(net), tax:Number(tax), total:Number(net + tax), bookNet, bookTax };
}

export function settlementAmounts(bill, amount, rate, originalRate, basePrecision = 2) {
  const f = bill.foreign;
  if (!f || amount <= 0 || amount > f.balance) return null;
  const applied = Number(round(BigInt(bill.balance) * BigInt(amount), BigInt(f.balance)));
  const value = rate === originalRate ? applied : toHalalas(amount, f.precision, rate, basePrecision);
  if (!value || !applied || (applied === bill.balance && amount < f.balance)) return null;
  return { applied, value, realized:bill.side === 'ar' ? value - applied : applied - value };
}

// Parse only decimal inputs accepted by the posting engine. Do not round an
// invalid fractional amount to the nearest unit for a provisional quote.
export function minorUnits(value, digits) {
  const [whole, part = ''] = String(value).split('.');
  if (!/^\d+(?:\.\d+)?$/.test(String(value)) || part.length > digits) return null;
  const n = Number(whole + part.padEnd(digits,'0'));
  return Number.isSafeInteger(n) ? n : null;
}

// In the base-currency cash path, withholding is calculated on the amount
// posted in minor units, including the historical carrying amount at parity.
export function cashSettlementAmounts(bill, amount, invoiceRate, withholdingBps, basePrecision = 2) {
  if (![amount, invoiceRate, withholdingBps].every(Number.isSafeInteger) || !bill.foreign ||
      invoiceRate <= 0 || withholdingBps < 0 || withholdingBps >= 10000) return null;
  const base = settlementAmounts(bill, amount, invoiceRate, minorUnits(bill.foreign.fxRate,6), basePrecision);
  if (!base) return null;
  const tax = Number(round(BigInt(base.value) * BigInt(withholdingBps), 10000n));
  if (tax >= base.value) return null;
  return { ...base, tax, paymentAmount:base.value, paymentTax:tax, paymentNet:base.value-tax };
}

// Convert the gross allocation directly between minor units. Going through
// rounded book value here would change the transfer, especially for 3-decimal wallets.
export function paymentAmounts(bill, amount, invoiceRate, paymentPrecision, paymentRate, withholdingBps, sameCurrency, basePrecision = 2) {
  const f = bill.foreign, precision = f?.precision ?? basePrecision;
  if (![amount, invoiceRate, paymentRate, paymentPrecision, withholdingBps].every(Number.isSafeInteger) ||
      amount <= 0 || invoiceRate <= 0 || paymentRate <= 0 || paymentPrecision < 0 || paymentPrecision > 3 ||
      withholdingBps < 0 || withholdingBps >= 10000 || (withholdingBps && bill.side !== 'ap') ||
      (sameCurrency && (precision !== paymentPrecision || invoiceRate !== paymentRate))) return null;
  const base = f ? settlementAmounts(bill, amount, invoiceRate, minorUnits(f.fxRate,6), basePrecision)
    : amount <= bill.balance && invoiceRate === 1_000_000 ? {applied:amount, value:amount} : null;
  if (!base) return null;
  const gross = sameCurrency ? BigInt(amount) :
    round(BigInt(amount) * BigInt(invoiceRate) * 10n ** BigInt(paymentPrecision),
      BigInt(paymentRate) * 10n ** BigInt(precision));
  if (!gross || gross * 10n ** BigInt(3 - paymentPrecision) > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const paymentAmount = Number(gross);
  const paymentTax = Number(round(gross * BigInt(withholdingBps), 10000n));
  const paymentNet = paymentAmount - paymentTax;
  // Preserve legacy carrying amounts at the original rate. Allocate any
  // rounding residue to WH1 so net + withheld always equals the gross.
  const value = sameCurrency ? base.value : toHalalas(gross, paymentPrecision, paymentRate, basePrecision);
  const net = withholdingBps ? toHalalas(paymentNet, paymentPrecision, paymentRate, basePrecision) : value;
  if (!value || !net || (withholdingBps && (!paymentTax || net >= value))) return null;
  const { applied } = base;
  const realized = bill.side === 'ar' ? value - applied : applied - value;
  return { applied, value, realized, tax:value-net, paymentAmount, paymentTax, paymentNet };
}

// Round cumulative shares, then subtract the amount applied by earlier
// vouchers. Neither currency may reach zero while the other stays open.
export function remittanceAllocation(row, amount, useWallet) {
  if (!Number.isSafeInteger(amount) || amount <= 0 ||
      amount > (useWallet ? row.paymentBalance : row.balance)) return null;
  const bookPaid = row.tax - row.balance, originalPaid = row.paymentTax - row.paymentBalance;
  const portion = (total, paid, base) => Number(round(BigInt(total) * BigInt(paid), BigInt(base)));
  const applied = useWallet ? portion(row.tax,originalPaid + amount,row.paymentTax) - bookPaid : amount;
  const originalAmount = useWallet ? amount : portion(row.paymentTax,bookPaid + amount,row.tax) - originalPaid;
  if (applied <= 0 || originalAmount <= 0 || applied > row.balance || originalAmount > row.paymentBalance ||
      (applied === row.balance) !== (originalAmount === row.paymentBalance)) return null;
  return { applied, originalAmount };
}

// Wallet units are always thousandths. Apply incoming currency at its book
// value. On disposal, release both the weighted cost and the revalued book
// amount proportionally. The last unit absorbs all remaining rounding.
export function walletTransfer({units, book, cost}, change, equivalent) {
  if (![units, book, cost, change, equivalent].every(Number.isSafeInteger) ||
      !change || equivalent <= 0 || units + change < 0) return null;
  const portion = value => Number(round(BigInt(value) * BigInt(-change), BigInt(units)));
  const bookChange = change > 0 ? equivalent : -portion(book);
  const costChange = change > 0 ? equivalent : -portion(cost);
  const next = { units: units + change, book: book + bookChange, cost: cost + costChange };
  if (!Object.values(next).every(Number.isSafeInteger)) return null;
  return {
    ...next,
    realized: change > 0 ? 0 : equivalent + costChange,
    revaluation: bookChange - costChange,
  };
}


const outstanding = row => row.foreign?.balance ?? row.balance;
const positiveInteger = n => Number.isSafeInteger(n) && n > 0;

// Release the carrying amounts from both ledgers independently. A final
// allocation takes the exact remainder, even after several partial payments.
function carryingPortion(row,amount) {
  const remaining = outstanding(row);
  if (!positiveInteger(amount) || !positiveInteger(remaining) || !positiveInteger(row.balance) || amount > remaining)
    return null;
  const value = Number(round(BigInt(row.balance) * BigInt(amount), BigInt(remaining)));
  return value > 0 && (amount === remaining || value < row.balance) ? value : null;
}

function release(advance,bill,amount,invoiceAmount) {
  const value = carryingPortion(advance,amount);
  if (!value) return null;
  if (!bill) return { value };
  const applied = carryingPortion(bill,invoiceAmount);
  return applied ? { value, applied, realized:advance.side === 'ar' ? value - applied : applied - value } : null;
}

// Wages and purchases share the AP side. An explicit employee advance
// can settle wages only, even if a supplier has the same party identity.
export function advanceAppliesTo(advance,bill) {
  return advance.side===bill.side && (!advance.employee || bill.side==='ap' && bill.account==='212') &&
    (!advance.creditInvoice || bill.account!=='212');
}

export function advanceAllocation(advance, bill, amount) {
  if (bill && (!advanceAppliesTo(advance,bill) || advance.foreign?.currency !== bill.foreign?.currency ||
      advance.foreign?.precision !== bill.foreign?.precision)) return null;
  return release(advance,bill,amount,amount);
}

// For a reviewed transaction validate its exact reference. For a suggestion
// prefer the latest dated quote, then the side-specific price over market.
export function advanceRate(rates,currency,side,date,ref,base='SAR') {
  if (!['ar','ap'].includes(side) || !date) return null;
  if (currency === base) return ref ? null : {currency,fxRate:'1'};
  const purpose = side === 'ar' ? 'sell' : 'buy';
  let best = null;
  for (const rate of rates?.values() ?? []) {
    if (rate?.currency !== currency || !rate.ref || (ref && rate.ref !== ref) || !rate.date || rate.date > date ||
        (rate.purpose !== 'market' && rate.purpose !== purpose) || !minorUnits(rate.fxRate,6)) continue;
    if (!best || rate.date > best.date || (rate.date === best.date && rate.purpose === purpose)) best = rate;
  }
  return best;
}

// Convert once between the two minor units. When one invoice unit can be
// bought with several advance units, cap the last installment at its nearest
// inverse price. Never consume excess advance simply because it rounds away.
function advanceConversion(advance,bill,rates,date,refs,base='SAR',invoiceLimit=Infinity) {
  if (!bill || !advanceAppliesTo(advance,bill) || advance.date > date || bill.date > date ||
      ![advance,bill].every(row=>positiveInteger(outstanding(row)) && positiveInteger(row.balance))) return null;
  const available = outstanding(advance), due = Math.min(invoiceLimit,outstanding(bill));
  if (!positiveInteger(due)) return null;
  const source = advance.foreign?.currency ?? base, target = bill.foreign?.currency ?? base;
  if (source === target) {
    if (refs.paymentRateRef || refs.settlementRateRef || advance.foreign?.precision !== bill.foreign?.precision)
      return null;
    return {limit:Math.min(available,due),numerator:1n,denominator:1n,refs:{}};
  }
  const from = advanceRate(rates,source,advance.side,date,refs.paymentRateRef,base);
  const to = advanceRate(rates,target,bill.side,date,refs.settlementRateRef,base);
  const fp = advance.foreign?.precision ?? currencyPrecision(base), tp = bill.foreign?.precision ?? currencyPrecision(base);
  if (!from || !to || ![fp,tp].every(n=>Number.isInteger(n) && n>=0 && n<=3)) return null;
  const numerator = BigInt(minorUnits(from.fxRate,6)) * 10n ** BigInt(tp);
  const denominator = BigInt(minorUnits(to.fxRate,6)) * 10n ** BigInt(fp);
  let cap = round(BigInt(due)*denominator,numerator);
  if (round(cap*numerator,denominator) > BigInt(due)) cap--;
  const limit = cap < BigInt(available) ? Number(cap) : available;
  return {limit,numerator,denominator,refs:{
    ...(from.ref && {paymentRateRef:from.ref}), ...(to.ref && {settlementRateRef:to.ref}),
  }};
}

function convertAdvance(advance,bill,amount,conversion) {
  if (!conversion || !positiveInteger(amount) || amount > conversion.limit) return null;
  const {numerator,denominator,refs} = conversion;
  const invoiceAmount = Number(round(BigInt(amount)*numerator,denominator));
  const price = release(advance,bill,amount,invoiceAmount);
  return price && {...price,invoiceAmount,...refs};
}

export function crossAdvanceAllocation(advance,bill,amount,rates,date,refs={},base) {
  return convertAdvance(advance,bill,amount,advanceConversion(advance,bill,rates,date,refs,base));
}

// With fractional minor units a rounded share can use the entire book value before
// consuming the original amount. Keep at least one unit for the remainder.
function safePartial(row,amount) {
  const units = BigInt(outstanding(row));
  if (amount === units) return amount;
  const last = units - 1n - units / (2n * BigInt(row.balance));
  return amount < last ? amount : last;
}

export function maxAdvanceAllocation(advance,bill,rates,date,refs={},base,invoiceLimit) {
  const conversion = advanceConversion(advance,bill,rates,date,refs,base,invoiceLimit);
  if (!conversion?.limit) return null;
  const {limit,numerator,denominator} = conversion;
  let max = safePartial(advance,BigInt(limit));
  const invoice = round(max*numerator,denominator);
  const partial = safePartial(bill,invoice);
  if (partial < invoice) {
    // Largest source amount whose rounded target is at most 'partial'.
    max = safePartial(advance,((partial+1n)*denominator - denominator/2n - 1n)/numerator);
  }
  const amount = Number(max);
  const price = convertAdvance(advance,bill,amount,conversion);
  return price && {amount,...price};
}
