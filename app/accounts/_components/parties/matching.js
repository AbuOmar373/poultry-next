import { advanceAppliesTo, advanceRate, crossAdvanceAllocation, maxAdvanceAllocation } from '../../../../public/invoice-currency.js';
import { baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';

// Compare opaque party identities on translated screens and names on the server.
const group = (row,key) => JSON.stringify([row.side,key]);
const invoiceGroup = row => group(row,row.partyKey ?? row.party);
const advanceGroup = row => group(row,row.key ?? row.party);
const currency = (row,base) => row.foreign?.currency ?? base;
const precision = (row,base) => row.foreign?.precision ?? currencyPrecision(base);
const copy = row => ({ ...row, foreign:row.foreign && {...row.foreign} });
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
const oldest = (a,b) => compare(a.date,b.date) || compare(a.ref,b.ref);
const dueFirst = (a,b) => compare(a.dueDate || a.date,b.dueDate || b.date) || oldest(a,b);
function endDate(state) {
  if (!state.month) return '9999-12-31';
  const [year,month] = state.month.split('-').map(Number);
  return new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
}

export function matchesAdvance(advance,bill) {
  return advance.balance > 0 && bill.balance > 0 && advanceAppliesTo(advance,bill) && advanceGroup(advance) === invoiceGroup(bill) &&
    (advance.foreign?.currency !== bill.foreign?.currency || advance.foreign?.precision === bill.foreign?.precision);
}

function groupBills(invoices,byCurrency=false,base) {
  const groups = new Map();
  for (const bill of invoices) {
    if (bill.balance <= 0) continue;
    const key = invoiceGroup(bill) + (byCurrency ? currency(bill,base) : '');
    if (!groups.has(key)) groups.set(key,{index:0,rows:[]});
    groups.get(key).rows.push(bill);
  }
  return groups;
}

// A farm may have years of daily quotes. Search that history once per
// currency and side during this preview, including currencies without a quote.
function matcher(state,date) {
  const quotes = new Map();
  const base = baseCurrency(state);
  function rate(row) {
    const code = currency(row,base);
    const key = row.side + code;
    if (!quotes.has(key)) quotes.set(key,advanceRate(state.fx?.rates,code,row.side,date,undefined,base));
    return quotes.get(key);
  }
  return (advance,bill) => {
    if (currency(advance,base) === currency(bill,base)) return maxAdvanceAllocation(advance,bill,[],date,{},base);
    const from = rate(advance), to = rate(bill);
    return from && to && maxAdvanceAllocation(advance,bill,[from,to],date,{},base);
  };
}

// A hold stops new disbursements. It never removes the debt from the ledger.
export function activePurchaseHolds(state,date=endDate(state)) {
  return new Map((state.purchaseHolds ?? []).filter(h=>!h.releaseDate || h.releaseDate>date)
    .map(h=>[h.invoice,h]));
}

function availableInvoices(state,date) {
  const holds = activePurchaseHolds(state,date);
  return holds.size ? state.invoices.filter(i=>!holds.has(i.ref)) : state.invoices;
}

export function matchableAdvances(state,date=endDate(state)) {
  const groups = groupBills(availableInvoices(state,date)), match = matcher(state,date);
  return new Set(state.collections.advances.filter(a=>a.balance > 0 &&
    groups.get(advanceGroup(a))?.rows.some(b=>match(a,b))).map(a=>a.ref));
}

function apply(advance,bill,amount,price) {
  advance.balance -= price.value;
  bill.balance -= price.applied;
  if (advance.foreign) advance.foreign.balance -= amount;
  if (bill.foreign) bill.foreign.balance -= price.invoiceAmount;
}

// Omitting a previous partial allocation may change the last halala on
// either document. Always reprice the selected subset before posting.
export function priceMatches(state,entries,date=endDate(state)) {
  const base = baseCurrency(state);
  const bills = new Map(availableInvoices(state,date).map(row=>[row.ref,copy(row)]));
  const advances = new Map(state.collections.advances.map(row=>[row.ref,copy(row)]));
  const total = {value:0,applied:0,realized:0};
  for (const entry of entries) {
    const advance = advances.get(entry.transactionRef), bill = bills.get(entry.invoice);
    if (!advance || !bill || !matchesAdvance(advance,bill)) return null;
    const price = crossAdvanceAllocation(advance,bill,entry.amount,state.fx?.rates,date,entry,base);
    if (!price || (entry.invoiceAmount !== undefined && entry.invoiceAmount !== price.invoiceAmount) ||
        (entry.currency !== undefined && (entry.currency !== currency(advance,base) || entry.precision !== precision(advance,base))) ||
        (entry.invoiceCurrency !== undefined && (entry.invoiceCurrency !== currency(bill,base) ||
          entry.invoicePrecision !== precision(bill,base)))) return null;
    apply(advance,bill,entry.amount,price);
    for (const key of Object.keys(total)) total[key] += price[key];
  }
  return total;
}

export function proposedMatches(state,priced=false,date=endDate(state)) {
  const base = baseCurrency(state);
  const open = row => row.balance>0 && (!row.date || row.date<=date);
  const bills = availableInvoices(state,date).filter(open).map(copy).sort(dueFirst);
  const advances = state.collections.advances.filter(open).map(copy).sort(oldest);
  const proposals = [], match = matcher(state,date);
  // Reserve exact denomination matches across all advances before offering
  // currency conversions for the remaining balances of the same party.
  for (const cross of [false,true]) {
    const groups = groupBills(bills,!cross,base);
    for (const advance of advances) {
      if (!advance.balance) continue;
      const queue = groups.get(advanceGroup(advance) + (cross ? '' : currency(advance,base)));
      if (!queue) continue;
      while (queue.rows[queue.index]?.balance === 0) queue.index++;
      for (let i=queue.index; i<queue.rows.length; ++i) {
        const bill = queue.rows[i];
        if (!bill.balance || (cross && currency(advance,base) === currency(bill,base))) continue;
        const price = match(advance,bill);
        if (!price) continue;
        const {amount,value,applied,realized,...conversion} = price;
        apply(advance,bill,amount,price);
        proposals.push({transactionRef:advance.ref,invoice:bill.ref,amount,dueDate:bill.dueDate,party:bill.party,
          ...((cross || advance.foreign) && {currency:currency(advance,base),precision:precision(advance,base)}),
          ...(cross && {invoiceCurrency:currency(bill,base),invoicePrecision:precision(bill,base),...conversion}),
          ...(priced && {value,applied,realized})});
        if (!advance.balance) break;
      }
    }
  }
  return proposals;
}
