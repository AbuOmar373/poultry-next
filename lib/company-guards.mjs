import { fail } from './engine.mjs';

// Compare posted lines, including automatic adjustments, without comparing
// translated descriptions. Never enforce a write policy during report replay.
function frozenEntries(ledger, through) {
  return ledger.journal.filter(row => row.date <= through)
    .map(({date, ref, flock, center, project, book, dimensions, lines}) =>
      JSON.stringify([date, ref, flock, center, project, book, dimensions, lines]))
    .sort();
}

function enforceFreeze(company, ledger, previous, role) {
  const { frozenThrough, frozenRole } = company;
  // Schedulers and inter-company requests have no role. In particular, two
  // absent role values must not count as an explicit exception.
  if (!frozenThrough || (frozenRole && frozenRole === role)) return;
  const before = frozenEntries(previous(), frozenThrough);
  const after = frozenEntries(ledger, frozenThrough);
  if (before.length !== after.length || before.some((row, i) => row !== after[i]))
    fail('التاريخ ضمن فترة تجميد الحسابات. راجع تاريخ الحركة أو صلاحية الاستثناء.');
}

function enforceCredit(data, ledger, previous, added, cancelled, creditScope, limit) {
  // An invoice submitted with an immediate receipt is posted in two steps
  // inside one transaction. Enforce the resulting balance on the second step.
  if (!limit || creditScope === false) return;
  const candidates = new Set();
  if (creditScope) candidates.add(creditScope);
  const replaced = new Set(cancelled.map(e => e.ref));
  for (const e of data.events) {
    if (!added?.has(e.ref) && !replaced.has(e.ref)) continue;
    if (e.type === 'sale' || e.type === 'dispose') candidates.add(e.ref);
    if (e.type === 'debit_note') candidates.add(e.invoice);
  }
  if (!candidates.size) return;

  // A lowered limit must not block collection or correction of existing debt.
  // For a new sale, include all other open bills, even opening receivables.
  const was = replaced.size ? new Map(previous().invoices.map(b => [b.ref, b.balance])) : null;
  const customer = bill => data.partyKeys?.get(bill.ref) ?? bill.party;
  const exposure = new Map();
  for (const bill of ledger.invoices) {
    if (bill.side === 'ar' && candidates.has(bill.ref) && bill.balance > (was?.get(bill.ref) ?? 0))
      exposure.set(customer(bill), 0);
  }
  // Both balances are already in company currency minor units. The original
  // party keys distinguish customers whose translated names happen to match.
  for (const bill of ledger.invoices) {
    const key = customer(bill);
    if (bill.side === 'ar' && exposure.has(key))
      exposure.set(key, exposure.get(key) + bill.balance);
  }
  for (const advance of ledger.collections.advances) {
    const key = advance.key ?? customer(advance);
    if (advance.side === 'ar' && exposure.has(key))
      exposure.set(key, exposure.get(key) - advance.balance);
  }
  if ([...exposure.values()].some(balance => balance > limit))
    fail('تجاوز العميل حد الائتمان المحدد للشركة. راجع الذمم أو سجّل دفعة.');
}

export function enforceCompanyGuards(data, ledger, previous, added, cancelled, role, creditScope) {
  const company = data.professional.find(row => row.kind === 'company');
  if (!company) return;
  enforceFreeze(company, ledger, previous, role);
  enforceCredit(data, ledger, previous, added, cancelled, creditScope, company.creditLimit);
}
