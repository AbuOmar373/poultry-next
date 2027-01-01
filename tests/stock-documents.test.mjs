import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { date, feed, start, stockFixture } from './fixtures/stock-api.mjs';
import { createFields } from '../app/_components/fields.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import { createRequests } from '../app/stock/_components/requests.js';

test('دورة طلب المواد على مستوى المزرعة', async t => {
  await isolate(t);
  await t.test('طلبات المواد والصلاحيات وتاريخ الحاجة وإصدار المستند وقواعد إعادة الطلب', async () => {
    const { api, staff, request, command, state } = await stockFixture('stock-roles');
    await staff('warehouse');
    await staff('worker');
    const line = { ...feed, qty: '12.100' };
    const draft = { action:'draft', date, requiredBy:'2025-01-15', purpose:'purchase', lines:[line] };
    await request('MR', 0, draft, 403, 'worker');
    for (const fields of [
      { date:'2024-01-01' }, { date:'2099-01-01' }, { requiredBy:start }, { purpose:'sell' },
      { lines:[] }, { lines:[line, line] }, { lines:[null] }, { lines:Array(101).fill(line) },
      ...[{ item:'UNKNOWN' }, { item:'POULTRY-EGGS' }, { location:'UNKNOWN' }, { qty:0 }, { qty:'0.0001' }]
        .map(invalid => ({ lines:[{ ...line, ...invalid }] })),
      { purpose:'transfer' }, { purpose:'transfer', lines:[{ ...line, to:line.location }] },
    ]) await request('MR', 0, { ...draft, ...fields }, 400);
    await api('inventory/document?mode=demo', {}, 400);
    await api('inventory/document', { tenant:'other' }, 401);
    await api('inventory/document', { kind:'company', code:'company', version:0, values:{} }, 400, 'warehouse');
    const saved = await request('MR', 0, { ...draft, lines:[{ ...line, fulfilled:12, price:100 }], reserved:true }, 200, 'warehouse');
    assert.equal(saved.status, 'draft');
    assert.equal(saved.reserved, false);
    assert.deepEqual(saved.lines, [{ ...line, to:'', qty:'12.1', fulfilled:'0', links:[] }]);
    await request('MR', 0, draft, 409);
    await request('MR', 1, { action:'fulfill', ref:'NONE' }, 400);
    const approved = await request('MR', 1, { ...draft, action:'submit' });
    assert.equal(approved.version, 2);
    assert.equal(approved.status, 'submitted');
    await request('MR', 2, draft, 400);
    await request('MR', 2, { action:'reserve' }, 400);
    const cancelled = await request('MR', 2, { action:'cancel' });
    assert.equal(cancelled.status, 'cancelled');
    await request('MR', 3, { ...draft, action:'submit' }, 400);
    const rule = { ...feed, level:'0', orderQty:'1.51' };
    const saveRule = (...args) => command('stock-reorder', ...args);
    await saveRule('R', 0, rule, 403, 'warehouse');
    await saveRule('R', 0, { ...rule, orderQty:'0' }, 400);
    await saveRule('R', 0, rule);
    await saveRule('R2', 0, rule, 400);
    await saveRule('R', 1, { ...rule, disabled:true });
    const active = await saveRule('R2', 0, rule);
    await saveRule('R', 2, rule, 400);
    assert.deepEqual((await state('warehouse')).stockRecords.find(row => row.code === 'R2'), active);
    assert.equal((await state('worker')).stockRecords, undefined);
    assert.equal((await state()).professional.some(r => r.kind.startsWith('stock-')), false);
    const audit = (await api('audit')).audit.filter(row => row.detail.includes('MR'));
    assert.equal(audit.length, 3);
    assert.equal(audit.at(-1).actor, 'warehouse');
  });

  await t.test('تنفيذ الطلب يطابق الوحدات المرحّلة ويرفض ازدواج الربط ويحمي التعديل والإلغاء دون أثر محاسبي جديد', async () => {
    const { api, request, post, state } = await stockFixture('stock-links');
    const submit = { action:'submit', purpose:'purchase', date, lines:[{ ...feed, qty:5 }] };
    await request('MR1', 0, submit);
    await request('MR2', 0, submit);
    const invoice = { ...feed, qty:1, price:2 };
    await post({ type:'purchase', party:'المورّد', ref:'BEFORE', date:start, ...invoice });
    await post({ type:'purchase', party:'المورّد', ref:'WRONG', ...invoice, item:'F02' });
    await post({ type:'purchase', party:'المورّد', ref:'BILL',
      lines:[{ ...invoice, qty:'1.25' }, { ...invoice, qty:'1.75' }, { ...invoice, location:'SILO' }] });
    const before = await state();
    const fulfill = (ref = 'BILL') => ({ action:'fulfill', ref });
    for (const ref of ['BEFORE','WRONG','UNKNOWN']) await request('MR1', 1, fulfill(ref), 400);
    const partial = await request('MR1', 1, fulfill());
    assert.equal(partial.status, 'partial');
    assert.equal(partial.lines[0].fulfilled, '3');
    assert.deepEqual(partial.lines[0].links, [{ ref:'BILL', date, qty:'3' }]);
    await request('MR1', 2, fulfill(), 400);
    await request('MR2', 1, fulfill(), 400);
    await request('MR1', 2, { action:'cancel' }, 400);
    const after = await state();
    assert.deepEqual(after.inventory, before.inventory);
    assert.deepEqual(after.journal, before.journal);
    assert.equal(after.documentEdits.BILL, undefined);
    await api('audit/edit', { ref:'BILL', reason:'تصحيح', version:before.documentEdits.BILL.version,
      changes:{ 'lines.0.qty':'1' } }, 400);
    await api('void', { ref:'BILL', reason:'تصحيح' }, 400);
    await post({ type:'purchase', ref:'NEXT', date:'2025-02-01', party:'المورّد', ...invoice, qty:4 });
    const done = await request('MR1', 2, fulfill('NEXT'));
    assert.equal(done.status, 'completed');
    assert.equal(done.lines[0].fulfilled, '5');
    const second = await request('MR2', 1, fulfill('NEXT'));
    assert.equal(second.lines[0].fulfilled, '2');
    const prior = (await state()).stockRecords.find(row => row.code === 'MR1');
    assert.deepEqual(prior.lines, partial.lines);
    assert.equal(prior.status, 'partial');
    await request('MR1', 3, { action:'unlink', ref:'BILL' });
    assert.ok((await state()).documentEdits.BILL);
    await api('void', { ref:'BILL', reason:'تصحيح' });
    await request('MR1', 4, fulfill(), 400);
  });

  await t.test('الحجز يحمي المخزون المتاح لكل موقع حتى في القيود بأثر رجعي وتصحيح المستندات', async () => {
    const { api, staff, request, post, state } = await stockFixture('stock-locks');
    await staff('warehouse');
    await post({ type:'open_stock', date:start, ref:'OPEN', ...feed, qty:10, amount:100 });
    const movement = { type:'transfer', ...feed, to:'SILO', qty:'6.2', ref:'MOVE' };
    const submit = { action:'submit', purpose:'transfer', date, lines:[movement] };
    await request('A', 0, submit);
    await request('B', 0, { ...submit, purpose:'issue', lines:[{ ...feed, qty:4 }] });
    const reserve = { action:'reserve' };
    assert.ok((await request('A', 1, reserve, 200, 'warehouse')).reserved);
    await request('B', 1, reserve, 400);
    await post(movement, 400, 'warehouse');
    await post({ type:'waste', ...feed, qty:4, date:'2025-01-05', note:'تلف', ref:'LOSS' }, 400);
    const initial = await state();
    assert.equal(initial.materialMoves.length, 1);
    await api('audit/edit', { ref:'OPEN', reason:'تصحيح', version:initial.documentEdits.OPEN.version, changes:{ qty:'5' } }, 400);
    await api('void', { ref:'OPEN', reason:'تصحيح' }, 400);
    assert.deepEqual((await state()).inventory, initial.inventory);
    await request('A', 2, { action:'release' });
    await post(movement, 201, 'warehouse');
    const done = await request('A', 3, { action:'fulfill', ref:'MOVE' }, 200, 'warehouse');
    assert.equal(done.status, 'completed');
    await request('B', 1, reserve, 400);
    await request('C', 0, { ...submit, purpose:'issue', lines:[{ ...feed, location:'SILO', qty:'6.2' }] });
    await request('C', 1, reserve);
    const safe = await state('warehouse');
    assert.ok(safe.materialMoves.every(row => !['value', 'balanceValue', 'transferValue'].some(key => key in row)));
    assert.equal(safe.inventory.find(row => row.code === 'F01').value, undefined);
    assert.equal((await request('C', 2, { action:'cancel' })).reserved, false);
  });

  await t.test('انتقاء الطلب يخصّ البنود المحجوزة ويتطلب الإصدار الحالي ولا يغيّر الأرصدة', async () => {
    const { request, staff, state, post } = await stockFixture('stock-picking');
    await staff('warehouse');
    await post({ type:'open_stock', ...feed, ref:'OPEN', date:start, qty:12, amount:60 });
    const submit = { action:'submit', date, purpose:'issue', lines:[{ ...feed, qty:10 }], picked:true };
    await request('BUY', 0, { ...submit, purpose:'purchase' });
    await request('BUY', 1, { action:'pick' }, 400);
    const change = (version, action, status) => request('PICK', version, { action }, status, 'warehouse');
    const original = await request('PICK', 0, { ...submit, action:'draft' });
    assert.equal(original.picked, false);
    await change(1, 'pick', 400);
    await request('PICK', 1, submit);
    await change(2, 'pick', 400);
    await change(2, 'reserve');
    await change(3, 'unpick', 400);
    await change(2, 'pick', 409);
    await change(3, 'pick');
    await change(4, 'pick', 400);
    const snapshot = await state('warehouse');
    const row = snapshot.stockRecords.find(r => r.code === 'PICK');
    assert.equal(row.picked, true);
    assert.equal(row.reserved, true);
    assert.equal(snapshot.materialMoves.length, 1);
    const ui = { model:{ state:snapshot, month:snapshot.month, TYPE:{ consume:'استهلاك' } },
      stock:{ active:()=>'pick-list', link:(_,label)=>label }, permissions:{ finance:()=>false },
      i18n:{ tr:String, locale:()=>'ar' } };
    ui.format = createFormat(ui);
    ui.widgets = createWidgets(ui);
    ui.fields = createFields(ui);
    const desk = createRequests(ui);
    for (const [view, params] of [['pick-list', {}], ['material-request', {}], ['material-request', {ref:'PICK'}]]) {
      const html = desk.render(view, new URLSearchParams(params));
      assert.match(html, /تم الانتقاء/);
      if (view === 'pick-list' || params.ref) assert.match(html, /stock-request-unpick/);
    }
    assert.equal((await change(4, 'unpick')).picked, false);
    await change(5, 'pick');
    assert.equal((await change(6, 'release')).picked, false);
    await change(7, 'reserve');
    await change(8, 'pick');
    assert.equal((await change(9, 'cancel')).picked, false);
    await change(10, 'pick', 400);
  });

  await t.test('التنفيذ المباشر يصرف المحجوز جزئيًا أو كليًا ويرفض المستند القديم أو الكمية الزائدة دون أي ترحيل', async () => {
    const { request, staff, state, post } = await stockFixture('stock-atomic');
    await staff('warehouse');
    await post({type:'open_stock',...feed,ref:'OPEN',date:start,qty:12,amount:60});
    await request('ORDER',0,{action:'submit',date,purpose:'transfer',lines:[{...feed,qty:10,to:'SILO'}]});
    const link = version=>({code:'ORDER',version});
    const move = {type:'transfer',ref:'SHIP',...feed,to:'SILO',qty:8,stockRequest:link(3)};
    await request('ORDER',1,{action:'reserve'});
    await request('ORDER',2,{action:'pick'});
    await post({...move,stockRequest:link(2)},400,'warehouse');
    await post({...move,qty:11},400,'warehouse');
    assert.equal((await state()).materialMoves.length,1);
    assert.equal((await state()).stockRecords.find(r=>r.code==='ORDER').picked,true);
    await post(move,201,'warehouse');
    await post(move,201,'warehouse');
    const after=await state();
    assert.equal(after.materialMoves.length,2);
    const partial=after.stockRecords.find(r=>r.code==='ORDER');
    assert.equal(partial.status,'partial');
    assert.equal(partial.reserved,true);
    assert.equal(partial.picked,false);
    assert.equal(partial.lines[0].fulfilled,'8');
    await request('ORDER',4,{action:'pick'});
    await post({...move,qty:2,ref:'SHIP2',stockRequest:link(5)},201,'warehouse');
    const done=(await state()).stockRecords.find(r=>r.code==='ORDER');
    assert.equal(done.status,'completed');
    assert.equal(done.reserved,false);
    assert.equal(done.picked,false);
  });
});
