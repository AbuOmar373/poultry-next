// Shared browser preview and posting arithmetic. Inputs are integers:
// quantity in thousandths, unit price in ten-thousandths, VAT in basis points,
// exchange rate in millionths of SAR and freight in invoice minor units.
const round = (value, divisor) => (value + divisor / 2n) / divisor;

export function toHalalas(minor, precision, rate) {
  const converted = round(BigInt(minor) * BigInt(rate), 10n ** BigInt(precision + 4));
  return converted <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(converted) : null;
}

export function priceForeignInvoice({ quantity, price, freight, vat, rate, precision }) {
  const net = round(BigInt(quantity) * BigInt(price), 10n ** BigInt(7 - precision)) + BigInt(freight);
  const tax = round(net * BigInt(vat), 10000n);
  if (net + tax > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  // Translate each posted component separately so VAT on the printed document
  // always matches the tax account, including the last halala.
  const bookNet = toHalalas(net, precision, rate);
  const bookTax = toHalalas(tax, precision, rate);
  if (bookNet == null || bookTax == null || !Number.isSafeInteger(bookNet + bookTax)) return null;
  return { net:Number(net), tax:Number(tax), total:Number(net + tax), bookNet, bookTax };
}

export function settlementAmounts(bill, amount, rate, originalRate) {
  const f = bill.foreign;
  if (!f || amount <= 0 || amount > f.balance) return null;
  const applied = Number(round(BigInt(bill.balance) * BigInt(amount), BigInt(f.balance)));
  const value = rate === originalRate ? applied : toHalalas(amount, f.precision, rate);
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

// In the legacy SAR cash path, withholding is calculated on the amount
// posted in halalas, including the historical carrying amount at parity.
export function cashSettlementAmounts(bill, amount, invoiceRate, withholdingBps) {
  if (![amount, invoiceRate, withholdingBps].every(Number.isSafeInteger) || !bill.foreign ||
      invoiceRate <= 0 || withholdingBps < 0 || withholdingBps >= 10000) return null;
  const base = settlementAmounts(bill, amount, invoiceRate, minorUnits(bill.foreign.fxRate,6));
  if (!base) return null;
  const tax = Number(round(BigInt(base.value) * BigInt(withholdingBps), 10000n));
  if (tax >= base.value) return null;
  return { ...base, tax, paymentAmount:base.value, paymentTax:tax, paymentNet:base.value-tax };
}

// Convert the gross allocation directly between minor units. Going through
// rounded SAR here would change the transfer, especially for 3-decimal wallets.
export function paymentAmounts(bill, amount, invoiceRate, paymentPrecision, paymentRate, withholdingBps, sameCurrency) {
  const f = bill.foreign, precision = f?.precision ?? 2;
  if (![amount, invoiceRate, paymentRate, paymentPrecision, withholdingBps].every(Number.isSafeInteger) ||
      amount <= 0 || invoiceRate <= 0 || paymentRate <= 0 || paymentPrecision < 0 || paymentPrecision > 3 ||
      withholdingBps < 0 || withholdingBps >= 10000 || (withholdingBps && bill.side !== 'ap') ||
      (sameCurrency && (precision !== paymentPrecision || invoiceRate !== paymentRate))) return null;
  const base = f ? settlementAmounts(bill, amount, invoiceRate, minorUnits(f.fxRate,6))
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
  const value = sameCurrency ? base.value : toHalalas(gross, paymentPrecision, paymentRate);
  const net = withholdingBps ? toHalalas(paymentNet, paymentPrecision, paymentRate) : value;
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

// Wallet units are always thousandths. Apply incoming currency at its SAR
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


// Release the carrying amounts from both ledgers independently. A final
// allocation takes the exact remainder, even after several partial payments.
export function advanceAllocation(advance, bill, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const portion = row => {
    const remaining = row.foreign?.balance ?? row.balance;
    if (amount > remaining) return null;
    const value = Number(round(BigInt(row.balance) * BigInt(amount), BigInt(remaining)));
    return value > 0 && (amount === remaining || value < row.balance) ? value : null;
  };
  const value = portion(advance);
  if (!value) return null;
  if (!bill) return { value };
  if (advance.side !== bill.side || advance.foreign?.currency !== bill.foreign?.currency ||
      advance.foreign?.precision !== bill.foreign?.precision) return null;
  const applied = portion(bill);
  return applied ? { value, applied, realized:advance.side === 'ar' ? value - applied : applied - value } : null;
}
