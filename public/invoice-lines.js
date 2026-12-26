import { toHalalas } from './invoice-currency.js';

// Allocate the rounded VAT for each rate across the rows in entry order.
// Round the translated totals cumulatively too, keeping the sum of all line
// postings identical to the invoice in both currencies.
export function priceLines(rows, precision, rate, basePrecision = 2) {
  if (!Array.isArray(rows) || !rows.length || !Number.isInteger(precision) ||
      precision < 0 || precision > 3 || !Number.isSafeInteger(rate) || rate <= 0) return null;
  const groups = new Map(), lines = [];
  let net = 0, tax = 0, bookNet = 0, bookTax = 0;
  for (const row of rows) {
    const vat = row.vat;
    if (!Number.isSafeInteger(row.net) || row.net < 0 ||
        !Number.isInteger(vat) || vat < 0 || vat > 10000) return null;
    const group = groups.get(vat) ?? {net:0n,tax:0};
    group.net += BigInt(row.net);
    const allocated = Number((group.net*BigInt(vat)+5000n)/10000n) - group.tax;
    group.tax += allocated;
    groups.set(vat,group);
    net += row.net;
    tax += allocated;
    if (!Number.isSafeInteger(net+tax)) return null;
    const nextNet = toHalalas(net,precision,rate,basePrecision);
    const nextTax = toHalalas(tax,precision,rate,basePrecision);
    if (nextNet === null || nextTax === null || !Number.isSafeInteger(nextNet+nextTax)) return null;
    lines.push({net:row.net,tax:allocated,total:row.net+allocated,bookNet:nextNet-bookNet,bookTax:nextTax-bookTax});
    bookNet = nextNet;
    bookTax = nextTax;
  }
  return {net,tax,total:net+tax,bookNet,bookTax,lines};
}
