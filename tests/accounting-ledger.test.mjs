import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, normalizeEvent, FarmError } from '../lib/engine.mjs';
import { isolate } from './fixtures/isolate.mjs';

const start = '2024-06-01';
const event = (type, ref, fields = {}) => ({ type, ref, date: start, ...fields });
const group = { code: '160', name: 'البنوك', group: 'asset', isGroup: true };
const bank = { code: '1601', parent: '160', name: 'الحساب الجاري', group: 'asset', cash: true };
const rent = { code: '520', name: 'إيجارات', group: 'expense' };
const customAccounts = [group, bank, rent];
const report = (events, month = '2024-06') => compute({
  start, events, customAccounts, barns: [], items: [{ code: 'F', group: 'feed' }], locations: [{ code: 'MAIN' }],
}, month);
const entry = event('journal', 'J', {
  note: 'إيراد متنوع بعد خصم الإيجار',
  lines: [
    { account: '1601', debit: '90.01' },
    { account: '520', debit: '9.99', credit: '' },
    { account: '406', credit: '100.00' },
  ],
});
const reversal = event('reverse_journal', 'R', { journalRef: 'J', date: '2024-07-01', note: 'تصحيح' });

test('القيود المتوازنة تشمل الحسابات الفرعية وتنعكس مرة واحدة في الشهر اللاحق', () => {
  const saved = normalizeEvent(entry);
  assert.deepEqual(normalizeEvent(saved), saved);
  const june = report([entry, reversal]);
  assert.equal(june.report.cash, 9001);
  assert.equal(june.report.expense, 999);
  assert.equal(june.report.income, 10000);
  assert.equal(june.report.result, 9001);
  assert.equal(june.trialTotal, 10000);
  assert.equal(june.netAssets, june.equity);
  assert.equal(june.accounts['160'], undefined);
  assert.deepEqual(june.accounts['1601'], [bank.name, 'asset']);
  const july = report([entry, reversal], '2024-07');
  assert.deepEqual(july.history[0], june.report);
  assert.equal(july.report.result, -9001);
  assert.equal(july.report.cashChange, -9001);
  assert.equal(july.trialTotal, 0);
  assert.throws(() => report([entry, reversal, { ...reversal, ref: 'R2' }], '2024-07'), FarmError);
  assert.throws(() => report([reversal], '2024-07'), FarmError);
});

test('يتحقق الخادم من كل طرف في القيد ويحمي الحسابات الرقابية وأرصدة الصناديق', () => {
  const debit = { account: '111', debit: '1' };
  const credit = { account: '406', credit: '1' };
  for (const lines of [
    null, [], [debit], [debit, debit], [debit, { ...credit, credit: '0.99' }],
    [debit, { ...credit, credit: '1.001' }], [debit, { ...credit, debit: '1', credit: '2' }],
    [debit, credit, { account: '520' }], [null, credit], [{ ...debit, debit: '-1' }, credit],
    ...['160', '112', '121', '131', '142', '211', '212', '302', '501', '9999', '__proto__'].map(account =>
      [{ ...debit, account }, credit]),
  ]) assert.throws(() => report([{ ...entry, lines }]), FarmError);
  assert.throws(() => report([{ ...entry, note: '' }]), FarmError);
  // The bank has funds but the default till cannot go negative.
  assert.throws(() => report([entry, event('draw', 'D', { amount: '1' })]), FarmError);
  assert.throws(() => report([event('capital', 'C', { amount: '5', cashAccount: '520' })]), FarmError);
});

test('مطابقة كل طرف في التحويل مرة واحدة دون إعادة ترحيل النقدية', () => {
  const funding = event('capital', 'CAP', { amount: '90' });
  const transfer = event('journal', 'TR', {
    date: '2024-06-05', note: 'إيداع',
    lines: [{ account: '1601', debit: '80' }, { account: '111', credit: '80' }],
  });
  const first = event('clearance', 'B1', { transactionRef: 'TR', cashAccount: '1601', date: '2024-06-05' });
  const second = { ...first, ref: 'B2', cashAccount: '111', date: '2024-07-03' };
  const events = [funding, transfer, first, second];
  const june = report(events);
  assert.equal(june.clearances.length, 1);
  assert.equal(june.balances['111'], 1000);
  assert.equal(june.balances['1601'], 8000);
  assert.equal(june.report.cash, 9000);
  const july = report(events, '2024-07');
  assert.equal(july.clearances.length, 2);
  assert.equal(july.report.cashChange, 0);
  assert.deepEqual(july.journal, june.journal);
  assert.throws(() => report([...events, { ...first, ref: 'B3' }]), FarmError);
  assert.throws(() => report([funding, transfer, { ...first, date: start }]), FarmError);
  assert.throws(() => report([funding, { ...first, transactionRef: 'CAP' }]), FarmError);
});

test('ضريبة الفواتير تدخل الذمم ولا تزيد تكلفة المخزون أو إيراد المبيعات', () => {
  const item = { item: 'F', location: 'MAIN', party: 'مؤسسة', taxRate: '15' };
  const purchase = event('purchase', 'PO', { ...item, price: '4.55', qty: '2', freight: '1', dueDate: '2024-07-01' });
  const sale = event('sale', 'S', { ...item, price: '8.10', qty: '1', product: 'item' });
  const receipt = event('receive', 'IN', { cashAccount: '1601', invoice: 'S', amount: '9.32' });
  const payment = event('pay', 'OUT', { cashAccount: '1601', invoice: 'PO', amount: '8' });
  const result = report([purchase, sale, receipt, payment]);
  assert.deepEqual(result.invoices.map(i => [i.dueDate, i.net, i.tax, i.total, i.balance]),
    [['2024-07-01', 1010, 152, 1162, 362], [start, 810, 122, 932, 0]]);
  assert.deepEqual(result.records.map(x => x.value), [1162, 932, 932, 800]);
  assert.equal(result.report.cash, 132);
  assert.equal(result.balances['113'], 152);
  assert.equal(result.balances['213'], -122);
  assert.equal(result.report.stockValue, 505);
  assert.equal(result.report.result, 305);
  assert.equal(result.report.payables, 362);
  assert.equal(result.report.receivables, 0);
  for (const taxRate of ['100.01', '-1', '1.001'])
    assert.throws(() => report([{ ...purchase, taxRate }]), FarmError);
  assert.throws(() => report([{ ...purchase, dueDate: '2024-05-31' }]), FarmError);
});

test('مرتجعات الأصناف توزع الضريبة والتكلفة بدقة وتحافظ على الفترات السابقة', () => {
  const item = { item: 'F', location: 'MAIN', party: 'الضيعة', qty: '3', taxRate: '15' };
  const purchase = event('purchase', 'P', { ...item, price: '4.55', freight: '0.01' });
  const sale = event('sale', 'S', { ...item, product: 'item', price: '6.67' });
  const returned = event('return_item', 'R1', { date: '2024-07-01', invoice: 'S', qty: '1', note: 'تالف' });
  const remaining = { ...returned, ref: 'R2', qty: '2', date: '2024-07-02' };
  const replacement = { ...purchase, ref: 'P2', price: '8', freight: '0', date: '2024-07-03' };
  const supplier = { ...returned, ref: 'R3', invoice: 'P', qty: '3', date: '2024-07-04' };
  const events = [purchase, sale, returned, remaining, replacement, supplier];
  const july = report(events, '2024-07');
  assert.deepEqual(july.history[0], report([purchase, sale]).report);
  assert.deepEqual(july.returns.map(x => [x.ref, x.net, x.tax, x.total]),
    [['R1', 667, 100, 767], ['R2', 1334, 200, 1534], ['R3', 1366, 205, 1571]]);
  assert.deepEqual(july.materialMoves.filter(m => m.type === 'return_item').map(m => [m.qty, m.value]),
    [[1000, 455], [2000, 911], [-3000, -1883]]);
  assert.equal(july.balances['5200'], 517);
  assert.equal(july.balances['213'], 0);
  assert.equal(july.balances['113'], 360);
  assert.equal(july.report.stockValue, 1883);
  assert.equal(july.report.itemSales, -2001);
  assert.equal(july.report.itemCogs, -1366);
  assert.equal(july.earnings, -517);
  const bill = july.invoices.find(i => i.ref === 'S');
  assert.deepEqual([bill.total, bill.returned, bill.returnedQty, bill.returnedTax, bill.balance],
    [2301, 2301, '3', 300, 0]);
  const paid = event('receive', 'REC', { amount: '20', invoice: 'S' });
  for (const invalid of [
    [purchase, sale, paid, returned], [purchase, sale, supplier], [sale, returned],
    [purchase, sale, returned, { ...remaining, qty: '2.001' }],
    [purchase, sale, { ...returned, note: '' }], [purchase, { ...sale, date: '2024-07-02' }, returned],
    [event('open_due', 'S', { party: 'عميل', amount: 200, direction: 'ar' }), returned],
  ]) assert.throws(() => report(invalid, '2024-07'), FarmError);
});

test('تستخدم المرتجعات وحدة الفاتورة الأصلية ولا تسمح بكسر غير قابل للتخزين', () => {
  const purchase = event('purchase', 'P', {
    item: 'F', location: 'MAIN', party: 'مورد', qty: '2', price: '50', uom: 'bag', factor: '12.5', stockQty: '25',
  });
  const credit = event('return_item', 'R', { invoice: 'P', qty: '0.5', note: 'مرتجع' });
  const june = report([purchase, credit]);
  assert.equal(june.inventory[0].qty, 18750);
  assert.equal(june.returns[0].stockQty, '6.25');
  assert.equal(june.materialMoves[1].uom, 'bag');
  assert.equal(june.invoices[0].balance, 7500);
  assert.throws(() => report([purchase, { ...credit, qty: '0.001' }]), FarmError);
});

test('دليل المزرعة وقيودها معزولة وتخضع للصلاحيات والإقفال وسجل المراجعة', async (t) => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status = 200, language = 'ar') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json', 'X-Farm-Language': language },
      body: JSON.stringify(body),
    }));
    const data = await response.json();
    assert.equal(response.status, status, path + ' ' + (data.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const register = tenant => api('', 'register', {
    tenant, farmName: tenant, email: tenant + '@example.test', username: 'owner', name: 'مالك',
    password: 'Temporary-owner-123',
  }, 201);
  const owner = await register('ledger-a');
  const other = await register('ledger-b');
  const save = (event, status = 201) => api(owner, 'event', { event }, status);
  const account = (value, status = 201) => api(owner, 'master', { kind: 'account', value }, status);
  await api(owner, 'settings', { start, name: 'مزرعة' });
  await account(bank, 400);
  for (const row of customAccounts) await account(row);
  for (const row of [
    bank, { ...bank, code: '111' }, { ...bank, code: 'ABC' }, { ...rent, code: '530', cash: true },
    { ...rent, code: '530', parent: group.code }, { ...bank, code: '1602', parent: bank.code },
  ]) await account(row, 400);
  await save({ ...entry, lines: entry.lines.slice(1) }, 400);
  await save(entry);
  assert.equal((await save(entry)).alreadySaved, true);
  const due = event('open_due', 'AR', { amount: '1.10', party: 'عميل', direction: 'ar' });
  await save(due);
  await save({ ...due, ref: 'AR2' });
  await save(event('purchase', 'P', {
    item: 'F01', location: 'MAIN', party: 'مورد', qty: '3', price: '50', taxRate: '15',
  }));
  const credit = event('return_item', 'RT1', {
    date: '2024-06-10', invoice: 'P', qty: '1', note: 'مرتجع',
    item: 'forged', location: 'other', stockQty: '100', tax: '-100',
  });
  await save(credit);
  assert.equal((await save(credit)).alreadySaved, true);
  await save({ ...credit, ref: 'EARLY', date: '2024-06-02' }, 400);
  await save({ ...credit, ref: 'RT2' });
  const cancel = (ref, status) => api(owner, 'void', { ref, reason: 'تصحيح' }, status);
  await cancel('RT1', 400);
  await cancel('P', 400);
  await cancel('RT2', 200);
  const state = (language) => api(owner, 'state?month=2024-06', undefined, 200, language);
  const june = await state('en');
  assert.deepEqual(june.returns.map(x => [x.ref, x.item, x.location, x.stockQty, x.total]),
    [['RT1', 'F01', 'MAIN', '1', 5750]]);
  assert.deepEqual(june.accounts['520'], ['إيجارات', 'expense']);
  assert.equal(june.chartOfAccounts.find(row => row.code === group.code).manual, false);
  assert.equal(june.invoices[0].partyKey, (await state('hi')).invoices[1].partyKey);
  assert.ok(june.invoices[0].partyKey);
  await api(owner, 'state?mode=demo', undefined, 400);
  assert.equal((await api(other, 'state')).accounts['520'], undefined);
  const staff = { username: 'worker', password: 'Temporary-worker-123' };
  await api(owner, 'users', { ...staff, role: 'worker', name: 'عامل' }, 201);
  const worker = await api('', 'login', { tenant: 'ledger-a', ...staff });
  await api(worker, 'event', { event: entry }, 403);
  await api(worker, 'master', { kind: 'account', value: rent }, 403);
  const redacted = await api(worker, 'state?month=2024-06');
  for (const key of ['accounts', 'chartOfAccounts', 'clearances', 'journal', 'budgets', 'invoices', 'returns',
    'banking', 'accruals', 'fx', 'setup', 'shares', 'collections', 'depreciationMoves'])
    assert.equal(redacted[key], undefined);
  assert.deepEqual(redacted.events, []);
  assert.equal(redacted.accountingSettings, undefined);
  const defaults = { version: 0, cashAccount: bank.code, saleDays: '10', purchaseDays: 15, saleTax: '5', purchaseTax: '' };
  await api(worker, 'accounting/settings', defaults, 403);
  for (const invalid of [{ cashAccount: '112' }, { saleDays: '1.5' }, { purchaseTax: '100.01' }])
    await api(owner, 'accounting/settings', { ...defaults, ...invalid }, 400);
  await api(owner, 'accounting/settings', defaults);
  await api(owner, 'accounting/settings', defaults, 409);
  assert.deepEqual((await state()).accountingSettings,
    { ...defaults, version: 1, saleDays: 10, saleTax: '5.00' });
  assert.equal((await api(owner, 'state?mode=live')).accountingSettings.version, 1);
  assert.equal((await api(other, 'state')).accountingSettings.version, 0);

  await t.test('تظهر لأمين المستودع قيم الشراء المقترحة فقط دون صلاحية تعديلها', async () => {
    const credentials = { username: 'warehouse', password: 'Temporary-warehouse-123' };
    await api(owner, 'users', { ...credentials, role: 'warehouse', name: 'أمين المستودع' }, 201);
    const warehouse = await api('', 'login', { tenant: 'ledger-a', ...credentials });
    const updated = { ...defaults, version: 1, purchaseTax: '15' };
    await api(warehouse, 'accounting/settings', updated, 403);
    await api(warehouse, 'event', {event:event('purchase','NO',{center:'PRIVATE'})}, 403);
    await api(owner, 'accounting/settings', updated);
    const stock = await api(warehouse, 'state?month=2024-06');
    assert.deepEqual(stock.accountingSettings, { purchaseDays: 15, purchaseTax: '15.00' });
    assert.equal(stock.accounts, undefined);
    assert.equal(stock.events.find(row => row.ref === 'P').taxRate, undefined);
    await api(other, 'users', { ...credentials, role: 'warehouse', name: 'أمين المستودع' }, 201);
    const otherWarehouse = await api('', 'login', { tenant: 'ledger-b', ...credentials });
    assert.deepEqual((await api(otherWarehouse, 'state')).accountingSettings,
      { purchaseDays: 0, purchaseTax: '' });
    assert.equal((await api(worker, 'state?month=2024-06')).accountingSettings, undefined);
  });

  const month = '2024-06';
  const plan = { month, version: 0, targets: [{ account: '520', amount: '11.05' }] };
  await api(worker, 'accounting/budget', plan, 403);
  for (const id of ['111', '160', '999'])
    await api(owner, 'accounting/budget', { ...plan, targets: [{ account: id, amount: '1' }] }, 400);
  const budget = await api(owner, 'accounting/budget', plan);
  assert.deepEqual(budget.lines, [{ account: '520', amount: 1105 }]);
  await api(owner, 'accounting/budget', plan, 409);
  assert.deepEqual((await state()).budgets, [budget]);
  await api(owner, 'close', { month, confirmed: true });
  await api(owner, 'accounting/budget', { ...plan, version: budget.version }, 400);
  await save({ ...entry, ref: 'LOCKED' }, 400);
  await save(reversal);
  await save({ ...reversal, ref: 'DUP' }, 400);
  assert.deepEqual((await state()).report, june.report);
  assert.equal((await api(owner, 'state?month=2024-07')).report.cash, 0);
  assert.ok((await api(owner, 'audit')).audit.some(x => x.action === 'master' && x.detail.includes('1601')));
  assert.deepEqual((await api(owner, 'backup')).dataset.customAccounts.map(a => a.code).sort(),
    ['111', '1001', group.code, bank.code, rent.code].sort());

  await t.test('استيراد الحسابات والذمم دفعة واحدة ومطابقة الطرف بعد ترجمة الاسم', async () => {
    const tenant = 'ledger-imports';
    const importer = await register(tenant);
    await api(importer, 'settings', { name: 'مزرعة الاستيراد', start });
    await api(importer, 'users', { ...staff, role: 'worker', name: 'عامل' }, 201);
    const importWorker = await api('', 'login', { tenant, ...staff });
    const endpoint = 'accounting/import';
    const importedState = (language = 'ar') => api(importer, 'state?month=2024-06', undefined, 200, language);
    const date = (await importedState()).start;
    const submit = (type, ref, values, status = 201, language) =>
      api(importer, 'event', { event:{ type, ref, date, ...values } }, status, language);
    const batch = { kind:'account', rows:[group, bank] };
    const row = { ref:'OLD-AR', party:'عميل سابق', direction:'ar', amount:'100', dueDate:'2020-03-10' };
    const opening = { kind:'opening', rows:[row] };
    await api(importWorker, endpoint, batch, 403);
    await api(importWorker, 'event', { event:{type:'advance'} }, 403);
    await api(importer, endpoint, { kind:'account', rows:[group,group] }, 400);
    assert.equal((await importedState()).chartOfAccounts.some(a => a.code === group.code), false);
    assert.deepEqual(await api(importer, endpoint, batch, 201), {count:2});
    await api(importer, endpoint, { ...opening, rows:[row,row] }, 400);
    await api(importer, endpoint, { ...opening, rows:Array(101).fill(row) }, 400);
    await api(owner, endpoint, opening, 400); // June is closed in ledger-a.
    assert.deepEqual(await api(importer, endpoint, opening, 201), {count:1});
    await api(importer, endpoint, opening, 400);
    await api(importer, 'input-text', {
      kind:'event', key:row.ref, fields:{party:'Old client'},
    }, 200, 'en');
    const advance = { partyRef:row.ref, party:'forged', direction:'ar', cashAccount:bank.code, amount:'10' };
    await submit('advance', 'ADV', {...advance,partyRef:'AR'}, 400);
    await submit('advance', 'ADV', {...advance,direction:'ap'}, 400);
    await submit('advance', 'ADV', advance, 201, 'en');
    const notice = {invoice:row.ref, issuedAmount:999999, date:date.slice(0,7)+'-28'};
    await submit('payment_request', 'REQUEST', notice);
    await submit('allocate_advance', 'MATCH', {invoice:row.ref,transactionRef:'ADV',amount:'10'});
    assert.equal((await submit('payment_request', 'REQUEST', notice)).alreadySaved, true);
    const result = await importedState('en');
    const bill = result.invoices.find(i => i.ref === row.ref);
    assert.equal(bill.balance, 9000);
    assert.equal(bill.dueDate, row.dueDate);
    assert.equal(result.collections.reminders[0].amount, 10000);
    assert.equal(result.collections.advances[0].party, 'Old client');
    assert.equal(result.collections.advances[0].key, bill.partyKey);
    assert.equal(result.collections.advances[0].balance, 0);
    assert.equal(result.balances[bank.code], 1000);
    assert.equal((await importedState()).collections.advances[0].party, row.party);
    const match = 'accounting/reconcile';
    const second = { ...row, ref:'OLD-AR2', dueDate:'2020-01-01', amount:'15' };
    await api(importer, endpoint, {kind:'opening', rows:[second]}, 201);
    await submit('advance', 'ADV2', {...advance, amount:'50'});
    const first = {ref:'FIRST',transactionRef:'ADV2',invoice:second.ref,amount:1500};
    const next = {ref:'NEXT',transactionRef:'ADV2',invoice:row.ref,amount:3500};
    const batchRequest = {date, entries:[first,next]};
    await api(importWorker, match, batchRequest, 403);
    for (const entries of [[], [first,first], [first,{...next, amount:3499}], [{...next,invoice:'AR'}]])
      await api(importer, match, {date, entries}, 400);
    assert.equal((await importedState()).collections.advances[1].balance, 5000);
    assert.deepEqual(await api(importer, match, batchRequest, 201, 'hi'), {count:2});
    await api(importer, match, batchRequest, 400);
    const matched = await importedState();
    assert.equal(matched.collections.advances[1].balance, 0);
    assert.equal(matched.invoices.find(r => r.ref === second.ref).balance, 0);
    assert.equal(matched.invoices.find(r => r.ref === row.ref).balance, 5500);
    assert.equal(matched.balances[bank.code], 6000);
    assert.equal((await state()).collections.advances.length, 0);
    assert.equal((await api(other, 'state')).accounts[bank.code], undefined);
  });

  await t.test('مطابقة كشف البنك تتحقق من المبالغ والتواريخ وتقبل كل الحركات أو تتراجع عنها معًا', async () => {
    const credentials = { username: 'accountant', password: 'Temporary-accountant-123' };
    await api(owner, 'users', { ...credentials, role: 'accountant', name: 'محاسب' }, 201);
    const accountant = await api('', 'login', { ...credentials, tenant: 'ledger-a' });
    const date = '2024-07-10';
    await save(event('capital', 'OTHER', { date, amount: '45', cashAccount: bank.code }));
    const endpoint = 'accounting/clearances';
    const deposit = { ref: 'B1', transactionRef: 'J', date, amount: 9001, note: 'PRIVATE CSV CONTENT' };
    const debit = { ref: 'B2', transactionRef: 'R', date, amount: -9001 };
    const third = { ref: 'B3', transactionRef: 'OTHER', date, amount: 4500 };
    const request = { cashAccount: bank.code, entries: [deposit, debit], csv: 'PRIVATE CSV CONTENT' };
    const backup = () => api(owner, 'backup');
    const before = await backup();
    await api(worker, endpoint, request, 403);
    for (const entries of [
      [], Array(101).fill(deposit), [null], [deposit, { ...debit, amount: '-9001' }],
      [deposit, { ...debit, amount: -9001.1 }], [deposit, { ...debit, amount: 9001 }],
      [deposit, { ...debit, amount: -9002 }], [deposit, { ...debit, transactionRef: 'missing' }],
      [deposit, { ...third, date: '2024-07-09' }], [deposit, { ...debit, date: '2099-01-01' }],
      [{ ...deposit, date: '2024-06-30' }], [deposit, { ...debit, ref: deposit.ref }],
      [deposit, { ...deposit, ref: 'B2' }], [deposit, { ...debit, ref: 'J' }],
    ]) await api(accountant, endpoint, { ...request, entries }, 400);
    for (const cashAccount of ['111', '301'])
      await api(accountant, endpoint, { ...request, cashAccount }, 400);
    await api(accountant, endpoint, { ...request, mode: 'demo' }, 400);
    const rejected = await backup();
    assert.deepEqual(rejected.dataset.events, before.dataset.events);
    assert.deepEqual(rejected.audit, before.audit);

    assert.deepEqual(await api(accountant, endpoint, request, 201), { count: 2 });
    await api(owner, endpoint, { ...request, entries: [third, { ...deposit, ref: 'B4' }] }, 400);
    const after = await backup();
    const events = after.dataset.events.filter(e => e.type === 'clearance');
    assert.deepEqual(events.map(e => [e.ref, e.transactionRef, e.author, e.amount, e.note]),
      [['B1', 'J', 'accountant', undefined, ''], ['B2', 'R', 'accountant', undefined, '']]);
    assert.equal(after.audit.length, before.audit.length + 2);
    assert.ok(!JSON.stringify(after).includes('PRIVATE CSV CONTENT'));
    const july = await api(owner, 'state?month=2024-07');
    assert.equal(july.clearances.length, 2);
    assert.equal(july.report.cash, 4500);
    await api(owner, 'void', { ref: 'B2', reason: 'تصحيح' });
    await api(owner, endpoint, { ...request, entries: [third, { ...debit, ref: 'B5' }] }, 201);
    assert.equal((await api(owner, 'state?month=2024-07')).clearances.length, 3);
  });
});
