import { advanceAllocation } from './invoice-currency.js';

// Compare opaque party identities on translated screens and names on the server.
// A wallet used to pay an invoice need not be in the invoice denomination.
const group = (row,key) => JSON.stringify([row.side,key,row.foreign?.currency,row.foreign?.precision]);
const invoiceGroup = row => group(row,row.partyKey ?? row.party);
const advanceGroup = row => group(row,row.key ?? row.party);
const copy = row => ({ ...row, foreign:row.foreign && {...row.foreign} });
const remaining = row => row.foreign?.balance ?? row.balance;

export function matchesAdvance(advance,bill) {
  return advance.balance > 0 && bill.balance > 0 && advanceGroup(advance) === invoiceGroup(bill);
}

export function matchableAdvances({invoices,collections}) {
  const available = new Set(invoices.filter(row=>row.balance>0).map(invoiceGroup));
  return new Set(collections.advances.filter(a=>a.balance>0 && available.has(advanceGroup(a))).map(a=>a.ref));
}

function apply(advance,bill,amount) {
  const price = advanceAllocation(advance,bill,amount);
  if (!price) return null;
  advance.balance -= price.value;
  bill.balance -= price.applied;
  if (advance.foreign) {
    advance.foreign.balance -= amount;
    bill.foreign.balance -= amount;
  }
  return price;
}

// Recompute carrying amounts for the checked rows only. Omitting a previous
// partial allocation may change rounding or leave a zero-value remainder.
export function priceMatches({invoices,collections},entries) {
  const bills = new Map(invoices.map(row=>[row.ref,copy(row)]));
  const advances = new Map(collections.advances.map(row=>[row.ref,copy(row)]));
  const total = {value:0,applied:0,realized:0};
  for (const entry of entries) {
    const advance = advances.get(entry.transactionRef), bill = bills.get(entry.invoice);
    if (!advance || !bill || !matchesAdvance(advance,bill)) return null;
    const price = apply(advance,bill,entry.amount);
    if (!price) return null;
    for (const key of Object.keys(total)) total[key] += price[key];
  }
  return total;
}

export function proposedMatches({ invoices, collections },priced=false) {
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const oldest = (a,b) => compare(a.date,b.date) || compare(a.ref,b.ref);
  const queues = new Map();
  const sorted = invoices.filter(row => row.balance > 0).sort((a,b) =>
    compare(a.dueDate || a.date, b.dueDate || b.date) || oldest(a,b));
  for (const bill of sorted) {
    const key = invoiceGroup(bill);
    if (!queues.has(key)) queues.set(key, { index:0, rows:[] });
    queues.get(key).rows.push(copy(bill));
  }
  const proposals = [];
  for (const row of collections.advances.filter(row => row.balance > 0).sort(oldest)) {
    const queue = queues.get(advanceGroup(row));
    if (!queue) continue;
    const advance = copy(row);
    for (let i=queue.index; advance.balance && i<queue.rows.length; ++i) {
      const bill = queue.rows[i];
      if (!bill.balance) continue;
      const amount = Math.min(remaining(advance),remaining(bill));
      const price = apply(advance,bill,amount);
      if (!price) continue;
      const denomination = advance.foreign && {currency:advance.foreign.currency,precision:advance.foreign.precision};
      proposals.push({ transactionRef:advance.ref, invoice:bill.ref, amount, dueDate:bill.dueDate, party:bill.party,
        ...denomination, ...(priced && price) });
    }
    while (queue.rows[queue.index]?.balance === 0) queue.index++;
  }
  return proposals;
}
