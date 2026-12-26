import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent, FarmError } from '../lib/engine.mjs';

const date = '2024-06-01';
const event = (type, ref, fields) => ({ type, ref, date, ...fields });
const report = (events, partyKeys) => compute({
  start: date, events, partyKeys, barns: [], items: [{ code: 'F', group: 'feed' }], locations: [{ code: 'MAIN' }],
}, '2024-06');
const cash = { cashAccount: '111' };
const opening = event('open_cash', 'O', { amount: '100' });
const ar = event('open_due', 'AR', { amount: '100', direction: 'ar', party: 'Alpha', dueDate: '2024-05-31' });
const ap = { ...ar, ref: 'AP', direction: 'ap' };
const receipt = event('receive', 'R', { invoice: 'AR', amount: '100' });
const pay = event('pay', 'P', { invoice: 'AP', amount: '100' });
const unlink = event('unlink_payment', 'U', { transactionRef: 'R', invoice: 'AR', note: 'Reallocate' });
const item = { item: 'F', location: 'MAIN', party: 'Alpha', qty: '3', taxRate: '15' };
const purchase = event('purchase', 'PO', { ...item, price: '5' });
const sale = event('sale', 'SO', { ...item, product: 'item', price: '10' });

test('Same-day notices retain the balance at issue when two later receipts settle the invoice', () => {
  const request = event('payment_request', 'REQ', { invoice: 'AR' });
  const dunning = event('dunning', 'D', { invoice: 'AR', noticeType: 'LATE' });
  const definitions = [ar, event('dunning_type', 'LATE', { name: 'Final reminder' })];
  const docs = [...definitions, request, dunning];
  const first = { ...receipt, amount: '30' };
  const events = [...docs, first, { ...receipt, ref: 'R2', amount: '70' }];
  const result = report(events);
  assert.deepEqual(result.collections.reminders.map(r => [r.ref, r.amount]), [['REQ', 10000], ['D', 10000]]);
  assert.equal(result.invoices[0].balance, 0);
  assert.equal(result.report.cash, 10000);
  assert.deepEqual(result.journal.map(r => r.ref), ['AR', 'R', 'R2']);
  const stored = events.map((e, i) => ({ ...e, seq: 200 + i })).reverse();
  assert.deepEqual(report(stored).collections, result.collections);
  assert.equal(report([...definitions, first, request]).collections.reminders[0].amount, 7000);
  const snapshot = { ...request, issuedAmount: 10000 };
  assert.equal(normalizeEvent(snapshot).issuedAmount, undefined);
  assert.equal(report([...definitions, first, snapshot]).collections.reminders[0].amount, 10000);
  for (const bad of [
    [...docs, { ...request, ref: 'REQ2' }], [ap, { ...request, invoice: 'AP' }],
    [...definitions, receipt, request], [...definitions, { ...ar, ref: 'NEW', dueDate: date }, { ...dunning, invoice: 'NEW' }],
  ]) assert.throws(() => report(bad), FarmError);
});

test('Invoice financing is a separate loan, even when collection and repayment follow on the same date', () => {
  const loan = event('invoice_finance', 'L', { ...cash, bank: 'Bank', invoice: 'AR', amount: '80', fee: '1.25', dueDate: '2024-07-01' });
  const repay = event('finance_repay', 'LR', { ...cash, transactionRef: 'L', amount: '80' });
  const borrowed = report([ar, loan, receipt]);
  assert.equal(borrowed.invoices[0].balance, 0);
  assert.equal(borrowed.report.cash, 17875);
  assert.equal(borrowed.report.expense, 125);
  assert.equal(borrowed.balances.LN1, -8000);
  const settled = report([ar, loan, receipt, repay]);
  assert.equal(settled.collections.loans[0].balance, 0);
  assert.equal(settled.balances.LN1, 0);
  assert.equal(settled.report.cash, 9875);
  for (const bad of [
    [ar, receipt, loan], [ar, loan, { ...loan, ref: 'L2' }], [ar, { ...loan, amount: '100.01' }],
    [ar, { ...loan, fee: '80' }], [ar, loan, receipt, { ...repay, amount: '80.01' }],
  ]) assert.throws(() => report(bad), FarmError);
});

test('A bank guarantee restricts only its cover and releases it once', () => {
  const guarantee = event('bank_guarantee', 'G', { ...cash, party: 'Beta', bank: 'Bank', amount: '500', cover: '12.34', dueDate: date });
  const release = event('guarantee_release', 'GR', { ...cash, transactionRef: 'G' });
  const active = report([opening, guarantee]);
  assert.equal(active.balances.BG1, 1234);
  assert.equal(active.report.cash, 8766);
  const released = report([opening, guarantee, release]);
  assert.equal(released.balances.BG1, 0);
  assert.equal(released.report.cash, 10000);
  assert.equal(released.collections.guarantees[0].released, 'GR');
  assert.equal(report([opening, { ...guarantee, cover: '0' }]).journal.length, 1);
  assert.throws(() => report([opening, guarantee, release, { ...release, ref: 'GR2' }]), FarmError);
  assert.throws(() => report([opening, { ...guarantee, amount: '10' }]), FarmError);
  assert.throws(() => normalizeEvent({ ...guarantee, dueDate: '2024-05-31' }), FarmError);
});

test('Advances allocate and refund only the available balance on the matching party and side', () => {
  const advance = event('advance', 'A', { ...cash, amount: '65', direction: 'ar', party: 'Alpha' });
  const allocation = event('allocate_advance', 'M', { transactionRef: 'A', invoice: 'AR', amount: '60' });
  const refund = event('refund_advance', 'F', { ...cash, transactionRef: 'A', amount: '5' });
  const customer = report([ar, advance, allocation, refund]);
  assert.equal(customer.invoices[0].balance, 4000);
  assert.equal(customer.report.cash, 6000);
  assert.equal(customer.balances.AD2, 0);
  assert.deepEqual(customer.collections.allocations.map(r => r.value), [6000, 500]);
  const supplier = report([opening, ap, { ...advance, direction: 'ap' }, { ...allocation, invoice: 'AP' }, refund]);
  assert.equal(supplier.invoices[0].balance, 4000);
  assert.equal(supplier.report.cash, 4000);
  assert.equal(supplier.balances.AD1, 0);
  for (const bad of [
    [ar, { ...advance, party: 'Beta' }, allocation], [ap, advance, { ...allocation, invoice: 'AP' }],
    [ar, advance, { ...allocation, amount: '66' }], [ar, advance, allocation, { ...refund, amount: '5.01' }],
  ]) assert.throws(() => report(bad), FarmError);
  // Distinct originals may have identical labels in a translated interface.
  assert.throws(() => report([ar, advance, allocation], new Map([['AR', '1'], ['A', '2']])), FarmError);
  assert.equal(report([ar, { ...advance, party: 'ألفا' }, allocation],
    new Map([['AR', '1'], ['A', '1']])).balances.AD2, -500);
});

test('Unlinking preserves the cleared cash movement and allows a same-day replacement receipt', () => {
  const clearance = event('clearance', 'BC', { ...cash, transactionRef: 'R' });
  const list = [ar, receipt, clearance, unlink];
  const detached = report(list);
  assert.equal(detached.report.cash, 10000);
  assert.equal(detached.invoices[0].paid, 0);
  assert.equal(detached.balances.AD2, -10000);
  assert.deepEqual(detached.collections.detached, ['R']);
  assert.equal(detached.clearances[0].transactionRef, 'R');
  const result = report([...list, { ...receipt, ref: 'R2' },
    event('refund_advance', 'RF', { ...cash, transactionRef: 'U', amount: '100' })]);
  assert.equal(result.invoices[0].balance, 0);
  assert.equal(result.balances.AD2, 0);
  assert.equal(result.report.cash, 10000);
  assert.throws(() => report([...list, { ...receipt, ref: 'R2' }, { ...unlink, ref: 'U2' }]), FarmError);
  assert.throws(() => normalizeEvent({ ...unlink, note: '' }), FarmError);
});

test('Supplier withholding settles the gross bill, pays the net amount and remits tax separately', () => {
  const order = event('payment_order', 'Q', { invoice: 'AP' });
  const payment = { ...pay, withholdingRate: '5.25', taxTemplate: 'T', paymentMode: 'WIRE' };
  const defs = [event('tax_template', 'T', { name: 'WHT', appliesTo: 'pay', percent: '5.25' }),
    event('payment_mode', 'WIRE', { name: 'Wire' })];
  const list = [opening, ap, ...defs, order, payment];
  const withheld = report(list);
  assert.equal(withheld.collections.reminders[0].amount, 10000);
  assert.equal(withheld.invoices[0].balance, 0);
  assert.equal(withheld.report.cash, 525);
  assert.equal(withheld.balances.WH1, -525);
  const remit = event('remit_tax', 'RT', { ...cash, transactionRef: 'P', amount: '5.25' });
  const paid = report([...list, remit]);
  assert.equal(paid.collections.withheld[0].balance, 0);
  assert.equal(paid.balances.WH1, 0);
  assert.equal(paid.report.cash, 0);
  assert.throws(() => report([...list, { ...remit, amount: '5.26' }]), FarmError);
  const detached = { ...unlink, invoice: 'AP', transactionRef: 'P' };
  const pending = report([...list, detached]);
  assert.equal(pending.invoices[0].balance, 10000);
  assert.equal(pending.collections.advances[0].balance, 10000);
  assert.equal(pending.balances.WH1, -525);
  assert.equal(pending.report.cash, 525);
  assert.deepEqual(report([...list, detached, remit]).balances, report([...list, remit, detached]).balances);
  assert.throws(() => report([...list, detached, { ...detached, ref: 'U2' }]), FarmError);
  assert.throws(() => report([opening, { ...ap, direction: 'wages' }, ...defs, payment]), FarmError);
  assert.throws(() => report([opening, ap, ...defs, { ...payment, withholdingRate: '5' }]), FarmError);
  assert.throws(() => normalizeEvent({ ...payment, withholdingRate: '100' }), FarmError);
});

test('Returning a paid stock sale then the paid purchase restores cash, VAT, inventory and earnings', () => {
  const center = event('cost_center', 'CC', { name: 'Farm' });
  const list = [opening, center, { ...purchase, center: 'CC' }, { ...sale, center: 'CC' },
    { ...pay, invoice: 'PO', amount: '17.25' }, { ...receipt, invoice: 'SO', amount: '34.50' }];
  const returned = event('return_item', 'SR', { ...cash, qty: '3', invoice: 'SO', refundAmount: '34.50', note: 'Return' });
  const supplierReturn = { ...returned, ref: 'PR', invoice: 'PO', refundAmount: '17.25' };
  const before = report(list);
  assert.equal(before.report.cash, 11725);
  const soldBack = report([...list, returned]);
  assert.equal(soldBack.report.cash, 8275);
  assert.equal(soldBack.balances['121'], 1500);
  assert.equal(soldBack.balances['213'], 0);
  const result = report([...list, returned, supplierReturn]);
  assert.equal(result.report.cash, 10000);
  assert.equal(result.report.result, 0);
  assert.equal(result.inventory[0].qty, 0);
  for (const code of ['121', '113', '213', '112', '211']) assert.equal(result.balances[code], 0);
  assert.deepEqual(result.returns.map(r => [r.side, r.refund, r.tax]), [['ar', 3450, 450], ['ap', 1725, 225]]);
  assert.deepEqual(result.journal.slice(-2).map(r => r.center), ['CC', 'CC']);
  for (const bill of result.invoices) {
    assert.equal(bill.paid, 0);
    assert.equal(bill.balance, 0);
    assert.equal(bill.refunded, bill.total);
  }
  assert.throws(() => report([...list, { ...returned, refundAmount: '34.51' }]), FarmError);
  assert.throws(() => report([...list, { ...returned, refundAmount: '34.49' }]), FarmError);
  assert.throws(() => report([purchase, sale, returned]), FarmError);
});

test('Reversals inherit the original journal dimensions and cannot substitute different definitions', () => {
  const lines = [{ account: '111', debit: '50' }, { account: '406', credit: '50' }];
  const defs = [event('cost_center', 'CC', { name: 'Farm' }), event('finance_book', 'FB', { name: 'Internal' }),
    event('journal_template', 'JT', { name: 'Cash income', lines }),
    event('statement_template', 'ST', { name: 'Cash report', accounts: ['111', '406'] })];
  const entry = event('journal', 'J', { center: 'CC', book: 'FB', journalTemplate: 'JT', note: 'Income', lines });
  const reversal = event('reverse_journal', 'V', { journalRef: 'J', note: 'Correction', center: 'X', book: 'Y' });
  const result = report([...defs, entry, reversal]);
  assert.equal(result.report.cash, 0);
  assert.equal(result.report.income, 0);
  assert.deepEqual(result.journal.map(r => [r.center, r.book]), [['CC', 'FB'], ['CC', 'FB']]);
  assert.deepEqual(result.setup.find(r => r.ref === 'ST').accounts, ['111', '406']);
  for (const invalid of [{ center: 'FB' }, { journalTemplate: 'ST' }, { book: 'missing' }])
    assert.throws(() => report([...defs, { ...entry, ...invalid }]), FarmError);
  assert.throws(() => report([{ ...defs[0], date: '2024-06-02' }, ...defs.slice(1), entry]), FarmError);
  assert.throws(() => report([{ ...defs[2], lines: [{ account: '112', debit: '50' }, lines[1]] }]), FarmError);
  assert.throws(() => report([{ ...defs[3], accounts: ['9999999'] }]), FarmError);
  assert.throws(() => normalizeEvent({ ...defs[3], accounts: ['111', '111'] }), FarmError);
});

test('Tax templates and payment terms must match the invoice date, side and rate', () => {
  const defs = [event('payment_term', 'NET', { name: 'Net 7', days: 7 }),
    event('tax_template', 'VAT', { name: 'VAT', appliesTo: 'purchase', percent: '15' })];
  const invoice = { ...purchase, dueDate: '2024-06-08', termRef: 'NET', taxTemplate: 'VAT' };
  assert.equal(report([...defs, invoice]).invoices[0].tax, 225);
  assert.deepEqual(normalizeEvent(normalizeEvent(defs[1])), normalizeEvent(defs[1]));
  for (const invalid of [{ taxRate: '14' }, { dueDate: '2024-06-09' }, { dueDate: '' }, { termRef: 'VAT' }])
    assert.throws(() => report([...defs, { ...invoice, ...invalid }]), FarmError);
  assert.throws(() => report([...defs, purchase, { ...sale, taxTemplate: 'VAT' }]), FarmError);
});

test('An electronic reference identifies one sale or purchase without reposting it', () => {
  const external = event('electronic_record', 'E', { invoice: 'SO', externalRef: 'external-id' });
  const second = { ...external, ref: 'E2', invoice: 'PO', externalRef: 'external-id-2' };
  const list = [purchase, sale, external];
  const result = report([...list, second]);
  assert.deepEqual(result.journal, report([purchase, sale]).journal);
  assert.deepEqual(result.collections.electronic.map(r => r.invoice), ['SO', 'PO']);
  assert.throws(() => report([...list, { ...second, externalRef: ' external-id ' }]), FarmError);
  assert.throws(() => report([...list, { ...second, invoice: 'SO' }]), FarmError);
  assert.throws(() => report([ar, { ...external, invoice: 'AR' }]), FarmError);
});
