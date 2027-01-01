import { baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';
import { cashSettlementAmounts, minorUnits, paymentAmounts } from '../../../../public/invoice-currency.js';
import { discountPortion, discountedBill, installmentSettlement } from '../../../../public/installment-settlement.js';
import { activePurchaseHolds } from '../parties/matching.js';
import { matchesSearch } from '../../../../public/search-text.js';

const compare = (a,b) => a<b ? -1 : a>b ? 1 : 0;
const due = row => row.nextDueDate || row.dueDate || row.date;
const chosen = (row,terms)=>row.installmentNo || terms.installments?.get(row.ref);
export const outstanding = row => (row.foreign ?? row).balance;
export function installmentLimit(row,installmentNo) {
  if (!installmentNo) return outstanding(row);
  const part=row.paymentSchedule?.[Number(installmentNo)-1];
  return part?outstanding(part):0;
}
export const decimal = (value,precision) => {
  // Avoid rounding a large integer through a floating point quotient.
  const digits = String(value).padStart(precision+1,'0');
  return precision ? digits.slice(0,-precision)+'.'+digits.slice(-precision) : digits;
};

export function outstandingInvoices(state,party,date,filter={}) {
  if (!party || !date) return [];
  const holds = activePurchaseHolds(state,date);
  const base = baseCurrency(state);
  const events = filter.center || filter.invoiceSearch ? new Map((state.events ?? []).map(e=>[e.ref,e])) : null;
  return state.invoices.filter(row=>{
    if (row.side!==party.side || (row.partyKey ?? row.party)!==party.key ||
      !row.balance || row.date>date || holds.has(row.ref)) return false;
    if (filter.currency && (row.foreign?.currency ?? base)!==filter.currency) return false;
    if (filter.invoiceSearch && !matchesSearch(filter.invoiceSearch,row.ref,row.supplierBill,events.get(row.ref)?.supplierBill)) return false;
    if ((filter.from && row.date<filter.from) || (filter.to && row.date>filter.to) ||
      (filter.dueFrom && due(row)<filter.dueFrom) || (filter.dueTo && due(row)>filter.dueTo)) return false;
    const precision = row.foreign?.precision ?? currencyPrecision(state);
    if ((filter.minimum && outstanding(row)<minorUnits(filter.minimum,precision)) ||
      (filter.maximum && outstanding(row)>minorUnits(filter.maximum,precision))) return false;
    if (filter.center) {
      const event = events.get(row.ref);
      if (event?.center!==filter.center && !event?.lines?.some(line=>line.center===filter.center)) return false;
    }
    return true;
  }).sort((a,b)=>compare(due(a),due(b)) || compare(a.date,b.date) || compare(a.ref,b.ref));
}

// A reference covers the gross invoice amount. A discount reduces the cash
// needed before withholding and before pricing a payment in another currency.
export function quoteAllocation(row,amount,terms) {
  const installmentNo=chosen(row,terms);
  if (!amount || amount>installmentLimit(row,installmentNo)) return null;
  if (!row.paymentSchedule?.length) return quotePayment(row,amount,terms);
  if (terms.date<row.date && row.paymentSchedule.some(r=>r.discountType)) return null;
  const plan=installmentSettlement(row,{date:terms.date,amount,installmentNo,basePrecision:terms.basePrecision});
  if (!plan) return null;
  const baseDiscount=discountPortion(row,amount,plan.discounted);
  if (plan.discounted && !baseDiscount) return null;
  const adjusted=discountedBill(row,amount,plan.discounted);
  const price=adjusted && quotePayment(adjusted,plan.net,terms);
  return price?{...price,discounted:plan.discounted,applied:(price.applied ?? plan.net)+baseDiscount,
    allocations:plan.allocations}:null;
}

function quotePayment(row,amount,terms) {
  const {basePrecision,wallet,rate,settlement,withholding} = terms;
  const invoiceRate = row.foreign ? settlement : 1_000_000;
  if (!amount || amount>outstanding(row) || !Number.isSafeInteger(withholding) ||
      withholding<0 || withholding>=10000 || (withholding && row.account!=='211' && (row.side!=='ap' || row.account==='212'))) return null;
  if (wallet) return paymentAmounts(row,amount,invoiceRate,wallet.precision,rate,withholding,
    wallet.currency===row.foreign?.currency,basePrecision);
  if (row.foreign) return cashSettlementAmounts(row,amount,invoiceRate,withholding,basePrecision);
  const tax = Number((BigInt(amount)*BigInt(withholding)+5000n)/10000n);
  if (tax>=amount) return null;
  return {paymentAmount:amount,paymentTax:tax,paymentNet:amount-tax,realized:0};
}

// Largest invoice share that fits the remaining payment. A converted share
// may round to zero, or consume the final ledger unit too soon. Only accept
// shares that the posting arithmetic can represent in both currencies.
function shareOf(row,terms,remaining) {
  const max = installmentLimit(row,chosen(row,terms));
  const full = quoteAllocation(row,max,terms);
  if (!full) return null;
  if (full.paymentAmount<=remaining) return {amount:max,spent:full.paymentAmount};
  let low = 1, high = max-1;
  let result;
  while (low<=high) {
    const mid = low+Math.floor((high-low)/2);
    const price = quoteAllocation(row,mid,terms);
    if (price && price.paymentAmount<=remaining) {
      result = {amount:mid,spent:price.paymentAmount};
      low = mid+1;
    } else if (!price && (mid<max/2 || full.discounted && !installmentSettlement(row,{
      date:terms.date,amount:mid,installmentNo:chosen(row,terms),basePrecision:terms.basePrecision,
    }))) low = mid+1;
    else high = mid-1;
  }
  return result;
}

// Every leg of a voucher is posted in row order. Reprice the next leg
// against the exact residual carrying amount, including prior discounts.
// Distinct installment balances are independent within one voucher.
export function paymentSequence(terms) {
  const balances=new Map();
  const current=row=>({...row,...balances.get(row.ref)});
  function quote(row,amount) {
    const bill=current(row);
    const price=quoteAllocation(bill,amount,terms);
    if (!price) return null;
    const balance=bill.balance-(price.applied ?? amount);
    const foreign=bill.foreign && {...bill.foreign,balance:bill.foreign.balance-amount};
    if (balance<0 || foreign && (balance===0)!==(foreign.balance===0)) return null;
    balances.set(row.ref,{balance,foreign});
    return price;
  }
  return {quote,share:(row,limit)=>shareOf(current(row),terms,limit)};
}

export function distributePayment(rows,terms,limit=Infinity) {
  const entries = [];
  const sequence=paymentSequence(terms);
  let total = 0;
  for (const row of rows) {
    if (total>=limit) break;
    const share = sequence.share(row,limit-total);
    if (!share || !sequence.quote(row,share.amount)) continue;
    const installmentNo=chosen(row,terms);
    entries.push({invoice:row.ref,amount:decimal(share.amount,row.foreign?.precision ?? terms.basePrecision),
      ...(installmentNo && {installmentNo})});
    total += share.spent;
  }
  return {entries,total};
}
