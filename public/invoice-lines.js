import { toHalalas } from './invoice-currency.js';
import { calculateSalesCharges } from './sales-charges.js';
import { calculatePurchaseCharges, purchaseValuation } from './purchase-charges.js';

// Calculate each template once for all lines using it. In particular an
// Actual charge is an invoice amount, not a surcharge per line.
function templateAmounts(rows,precision) {
  const groups=new Map(),amounts=new Map(),purchases=[];
  for (const [index,row] of rows.entries()) if (row.template) {
    const key=JSON.stringify([row.template.kind,row.template.code]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(index);
  }
  for (const indexes of groups.values()) {
    const template=rows[indexes[0]].template;
    const purchase=template.kind==='purchase-tax-template';
    const calculate=purchase ? calculatePurchaseCharges : calculateSalesCharges;
    // Item tax templates can override rates and applicability without
    // creating a new invoice-wide fixed charge for each variant.
    const items=indexes.map(i=>rows[i]);
    const priced=calculate(template.rows,items,precision,items.map(item=>item.template.rows));
    if (purchase) purchases.push(indexes);
    indexes.forEach((index,i)=>amounts.set(index,priced.items[i]));
  }
  return {amounts,purchases};
}

// The signed payable may go below net. Translate its magnitude first to
// preserve symmetric rounding for additions and deductions.
function translatedTax(amount,precision,rate,basePrecision) {
  const converted=toHalalas(Math.abs(amount),precision,rate,basePrecision);
  return converted && amount < 0 ? -converted : converted;
}

// Rounding a running total after every charge can give the same account
// every residual cent on a repeated item. Round each template row across
// the invoice instead, retaining the invoice's signed book total. The
// original cumulative split remains available for indivisible residuals.
function balancePurchaseCharges(rows,lines,purchases,precision,rate,basePrecision) {
  const unit=10n**BigInt(precision+6-basePrecision);
  const fx=BigInt(rate);
  if (fx%unit===0n) return lines;
  const result=lines.slice();
  const payable=[], stock=[];
  for (const indexes of purchases) {
    const template=rows[indexes[0]].template;
    for (const i of indexes) result[i]={...lines[i],bookCharges:[],bookTax:0};
    for (const [j,row] of template.rows.entries()) {
      const valuation=row.category==='Valuation';
      const sign=row.addDeductTax==='Deduct' ? -1 : 1;
      const cells=[];
      let residual=0n, prior=0;
      for (const i of indexes) {
        const exact=BigInt(lines[i].charges[j])*fx;
        const floor=Number(exact/unit);
        if (!Number.isSafeInteger(floor)) return lines;
        result[i].bookCharges[j]=floor;
        if (!valuation) result[i].bookTax+=sign*floor;
        if (!Number.isSafeInteger(result[i].bookTax)) return lines;
        prior+=lines[i].bookCharges[j]-floor;
        residual+=exact%unit;
        if (exact%unit) cells.push({i,remainder:Number(exact%unit)});
      }
      const extra=Number((residual+unit/2n)/unit);
      const error=Number(residual-BigInt(extra)*unit);
      (valuation ? stock : payable).push({j,sign,prior,extra,error,cells});
    }
  }

  // Keep valuation-only charges outside the supplier balance. For each
  // pool resolve differences in favor of the closest fractional amounts,
  // never allocating a cent to a row with zero source value.
  for (const pool of [payable,stock]) {
    const delta=pool.reduce((sum,r)=>sum+r.sign*(r.prior-r.extra),0);
    const direction=Math.sign(delta);
    let left=Math.abs(delta);
    if (left) {
      pool.sort((a,b)=>direction*(b.sign*b.error-a.sign*a.error));
      for (const row of pool) {
        const next=row.extra+direction*row.sign;
        if (next<0 || next>row.cells.length) continue;
        row.extra=next;
        if (!--left) break;
      }
      // Interleaved legacy lines can reserve more than one rounding unit
      // per template. Preserve their original amounts in that case.
      if (left) return lines;
    }
    for (const {j,sign,extra,cells} of pool) {
      const gap=i=>pool===stock ? 0 : sign*(lines[i].bookTax-result[i].bookTax);
      cells.sort((a,b)=>gap(b.i)-gap(a.i) || b.remainder-a.remainder);
      for (const {i} of cells.slice(0,extra)) {
        result[i].bookCharges[j]++;
        if (pool===payable) result[i].bookTax+=sign;
        if (!Number.isSafeInteger(result[i].bookTax)) return lines;
      }
    }
  }
  let change=0n;
  for (const indexes of purchases) for (const i of indexes) {
    const {bookCharges,bookNet,bookTax}=result[i];
    change+=BigInt(bookTax)-BigInt(lines[i].bookTax);
    if (!Number.isSafeInteger(bookNet+bookTax) || bookNet+bookTax<0 ||
        !bookCharges.every(Number.isSafeInteger)) return lines;
  }
  return change===0n ? result : lines;
}

// Allocate the rounded VAT for each rate across the rows in entry order.
// Round the translated totals cumulatively too, keeping the sum of all line
// postings identical to the invoice in both currencies.
export function priceLines(rows, precision, rate, basePrecision = 2) {
  if (!Array.isArray(rows) || !rows.length || !Number.isInteger(precision) ||
      precision < 0 || precision > 3 || !Number.isSafeInteger(rate) || rate <= 0) return null;
  try { return priceInvoice(rows,precision,rate,basePrecision); }
  catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function priceInvoice(rows,precision,rate,basePrecision) {
  const groups = new Map();
  let lines = [];
  const {amounts,purchases}=templateAmounts(rows,precision);
  let net = 0, tax = 0, bookNet = 0, bookTax = 0;
  let stockOnly = 0, bookStockOnly = 0;
  for (const [index,row] of rows.entries()) {
    const vat = row.vat;
    if (!Number.isSafeInteger(row.net) || row.net < 0 ||
        !Number.isInteger(vat) || vat < 0 || vat > 10000) return null;
    const priced=amounts.get(index);
    const lineNet=priced?.net ?? row.net;
    let allocated=priced?.tax,bookCharges;
    if (priced) {
      let running=tax,last=bookTax;
      bookCharges=[];
      for (const [j,amount] of priced.charges.entries()) {
        const charge = priced.valuation === undefined ? undefined : row.template.rows[j];
        if (charge?.category==='Valuation') {
          // A valuation-only charge never changes the payable. Translate it
          // separately and reuse the same amount for the stock and offset.
          stockOnly+=amount;
          if (!Number.isSafeInteger(stockOnly)) return null;
          const translated=toHalalas(stockOnly,precision,rate,basePrecision);
          if (translated===null) return null;
          bookCharges.push(translated-bookStockOnly);
          bookStockOnly=translated;
          continue;
        }
        running+=charge?.addDeductTax==='Deduct' ? -amount : amount;
        if (!Number.isSafeInteger(running)) return null;
        const converted=translatedTax(running,precision,rate,basePrecision);
        if (converted===null) return null;
        const magnitude=Math.abs(converted-last);
        if (!Number.isSafeInteger(magnitude)) return null;
        bookCharges.push(magnitude);
        last=converted;
      }
    } else {
      const group = groups.get(vat) ?? {net:0n,tax:0};
      group.net += BigInt(row.net);
      allocated = Number((group.net*BigInt(vat)+5000n)/10000n) - group.tax;
      group.tax += allocated;
      groups.set(vat,group);
    }
    net += lineNet;
    tax += allocated;
    if (![net,tax,net+tax].every(Number.isSafeInteger)) return null;
    const nextNet = toHalalas(net,precision,rate,basePrecision);
    const nextTax = translatedTax(tax,precision,rate,basePrecision);
    if (nextNet === null || nextTax === null || !Number.isSafeInteger(nextNet+nextTax) ||
        !Number.isSafeInteger(nextTax-bookTax) || nextNet-bookNet + (nextTax-bookTax) < 0) return null;
    lines.push({net:lineNet,tax:allocated,total:lineNet+allocated,bookNet:nextNet-bookNet,bookTax:nextTax-bookTax,
      ...(priced && {charges:priced.charges,bookCharges}),
      ...(priced?.valuation!==undefined && {valuation:priced.valuation})});
    bookNet = nextNet;
    bookTax = nextTax;
  }
  if (purchases.length) lines=balancePurchaseCharges(rows,lines,purchases,precision,rate,basePrecision);
  const result={net,tax,total:net+tax,bookNet,bookTax,lines};
  if (purchases.length) {
    result.valuation=0;
    result.bookValuation=0;
    for (const indexes of purchases) {
      const items=indexes.map(i=>rows[i]);
      const bases=indexes.map(i=>({net:lines[i].bookNet,charges:lines[i].bookCharges}));
      const values=purchaseValuation(items[0].template.rows,items,bases);
      for (const [j,i] of indexes.entries()) {
        lines[i].bookValuation=values[j];
        result.valuation+=lines[i].valuation;
        result.bookValuation+=values[j];
        if (![result.valuation,result.bookValuation].every(Number.isSafeInteger)) return null;
      }
    }
    if (![net+result.valuation,bookNet+result.bookValuation].every(Number.isSafeInteger)) return null;
  }
  return result;
}
