import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('تعديل المستند المعتمد يحفظ هويته ويراجع الحركات اللاحقة ويحمي الإقفالات', async t => {
  const transact = await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, expected = 200, language = 'ar') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-Farm-Language': language },
      body: JSON.stringify(body),
    }));
    const result = await response.json();
    assert.ok([expected].flat().includes(response.status), path + ' ' + response.status + ' ' + (result.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const tenant = 'audit-edits', password = 'Test-only-password-123';
  const owner = await api('', 'register', {
    tenant, username: 'owner', name: 'المالك', farmName: 'مزرعة الاختبار', email: 'audit@example.test', password,
  }, 201);
  async function staff(role) {
    await api(owner, 'users', { role, username: role, name: role, password }, 201);
    return api('', 'login', { tenant, username: role, password });
  }
  const accountant = await staff('accountant');
  const start = '2024-06-30', ref = 'FEED-JUN', later = 'FEED-JUL';
  const save = event => api(owner, 'event', { event: { date: start, ...event } }, 201);
  const state = (month = '2024-06', cookie = owner) => api(cookie, 'state?month=' + month);
  const audit = async () => (await api(owner, 'audit')).audit.filter(row => row.action === 'edit');
  const events = async () => (await api(owner, 'backup')).dataset.events;
  const edit = (body, expected, cookie = owner) => api(cookie, 'audit/edit', body, expected);
  const reason = 'مطابقة الكمية مع إذن الصرف';
  await api(owner, 'settings', { start, name: 'مزرعة الاختبار' });
  await save({ type: 'open_flock', ref: 'BIRDS', code: 'F001', barn: 'H01', count: '100', amount: '0',
    producing: 'yes', lastDay: '2024-07-31' });
  const stock = { item: 'F03', location: 'MAIN' };
  await save({ type: 'open_stock', ref: 'STOCK', ...stock, qty: '1200', amount: '2400' });
  const feed = { type: 'consume', ...stock, flock: 'F001' };
  await save({ ...feed, ref, qty: '100.003' });
  await save({ type: 'daily', ref: 'DAY', flock: 'F001', collected: '80', rejected: '0', waste: '0', dead: '0' });
  await save({ ...feed, ref: later, date: '2024-07-01', qty: '1000' });
  const before = await state();
  const original = await events();
  const { version, fields } = before.documentEdits[ref];
  assert.ok(fields.includes('qty') && fields.includes('date'));
  assert.ok(!fields.includes('ref') && !fields.includes('stockQty'));
  const request = { ref, reason, version, changes: { qty: '100' } };

  await t.test('يرفض تغيير الهوية وبيانات الخادم والتعديل بلا صلاحية أو سبب', async () => {
    for (const role of ['worker', 'warehouse']) {
      const cookie = await staff(role);
      assert.equal((await state('2024-06', cookie)).documentEdits?.[ref], undefined);
      await edit(request, 403, cookie);
    }
    await api(owner, 'audit/edit?mode=demo', request, 400);
    await edit({ ...request, reason: '   ' }, 400);
    await edit({ ...request, version: undefined }, [400, 409]);
    for (const changes of [{}, { qty: '100.003' }, { qty: '0100.003' }, { ref: 'RENAME' }, { type: 'waste' },
      { qty: '100', stockQty: '1' }, { author: 'accountant' }, { date: '2099-07-01' }]) {
      await edit({ ...request, changes }, 400);
    }
    assert.deepEqual(await events(), original);
    assert.deepEqual(await audit(), []);
  });

  await t.test('يتراجع عن تعديل صحيح في يونيو إذا تسبب في عجز المخزون في يوليو', async () => {
    const july = await state('2024-07');
    await edit({ ...request, changes: { qty: '300' } }, 400);
    assert.deepEqual(await events(), original);
    assert.deepEqual((await state('2024-07')).journal, july.journal);
    assert.deepEqual(await audit(), []);
  });

  await t.test('يصحح المحاسب الكمية على نفس التسلسل ويوثق القيمتين ويرفض النسخة القديمة', async () => {
    assert.equal((await edit(request, 200, accountant)).ref, ref);
    const current = await state();
    const rows = await events();
    assert.deepEqual(rows.map(e => e.ref), original.map(e => e.ref));
    const old = original.find(e => e.ref === ref);
    assert.partialDeepStrictEqual(rows.find(e => e.ref === ref), {
      ref, seq: old.seq, type: old.type, author: old.author, created: old.created, date: start,
      voided: false, qty: '100', stockQty: '100', factor: '1',
    });
    assert.partialDeepStrictEqual(current.inventory.find(i => i.code === stock.item), { qty: 1100000, value: 220000 });
    assert.partialDeepStrictEqual(current.materialMoves.find(m => m.ref === ref), { qty: -100000, value: -20000 });
    assert.equal(current.report.flocks[0].feedQty, 100000);
    assert.notEqual(current.documentEdits[ref].version, version);
    await edit({ ...request, changes: { qty: '99' } }, 409);
    assert.deepEqual(await events(), rows);
    const edits = await audit();
    assert.equal(edits.length, 1);
    const [entry] = edits;
    assert.equal(entry.actor, 'accountant');
    assert.ok(Number.isFinite(Date.parse(entry.time)));
    assert.ok(entry.detail.includes(ref) && entry.detail.includes(reason));
    assert.ok(entry.detail.includes('100.003') && entry.detail.replaceAll('100.003', '').includes('100'));
    assert.deepEqual(entry.edit.changes.map(({field,before,after})=>[field,before,after]),
      [['qty','100.003','100'],['stockQty','100.003','100']]);
  });

  await t.test('يعدّل المالك اليومية مع الحفاظ على صلاحية الأعداد', async () => {
    const daily = { ref: 'DAY', version: (await state()).documentEdits.DAY.version, reason: 'إعادة عد البيض' };
    await edit({ ...daily, changes: { rejected: '81' } }, 400);
    await edit({ ...daily, changes: { collected: '85', rejected: '2' } });
    assert.equal((await state()).report.produced, 83);
    assert.equal((await audit()).length, 2);
  });

  await t.test('يفحص تاريخ الأصل والتاريخ الجديد بعد الإقفال ويحافظ على التقرير المعتمد', async () => {
    const open = await state('2024-07');
    const previous = process.env.FARM_CHROMIUM_PATH;
    process.env.FARM_CHROMIUM_PATH = '/missing-chromium-for-audit-test';
    try {
      await api(owner, 'close', { month: '2024-06', confirmed: true });
    } finally {
      if (previous === undefined) delete process.env.FARM_CHROMIUM_PATH;
      else process.env.FARM_CHROMIUM_PATH = previous;
    }
    const snapshot = async () => (await api(owner, 'monthly-report?month=2024-06&version=1')).snapshot;
    const closedReport = await snapshot();
    const closed = await state('2024-07');
    assert.equal(closed.closedThrough, start);
    assert.equal(closed.documentEdits?.[ref], undefined);
    await edit({ ref, reason, version: open.documentEdits[ref].version, changes: { date: '2024-07-02' } }, 400);
    const july = { ref: later, reason, version: closed.documentEdits[later].version };
    await edit({ ...july, changes: { date: start } }, 400);
    assert.equal((await audit()).length, 2);
    await edit({ ...july, changes: { date: '2024-07-02' } });
    const row = await transact(db => db.prepare(
      'SELECT date,payload FROM events WHERE tenant_id=? AND mode=? AND ref=?',
    ).get(tenant, 'live', later), false);
    assert.equal(row.date, '2024-07-02');
    assert.equal(JSON.parse(row.payload).date, row.date);
    assert.deepEqual(await snapshot(), closedReport);
    const fresh = (await state('2024-07')).documentEdits[later];
    await api(owner, 'void', { ref: later, reason: 'إلغاء مستند مكرر' });
    await edit({ ...july, version: fresh.version, changes: { qty: '2' } }, 400);
    assert.equal((await audit()).length, 3);
  });

  await t.test('يصحح بند فاتورة بوحدته المحفوظة ويحمي السداد المرتبط بالتعليق والمطابقة', async () => {
    const date = '2024-07-03', july = () => state('2024-07');
    const product = { code:'LOCAL', name:'علف محلي', group:'feed', unit:'كجم', uoms:[{unit:'كيس',factor:'20'}] };
    await api(owner, 'master', {kind:'item', value:product}, 201);
    await save({type:'purchase', date, ref:'BILL', party:'المورد', lines:[
      {item:'LOCAL',location:'MAIN',qty:'2',uom:'كيس',price:'40'},
      {...stock,qty:'5',price:'3'},
    ]});
    const old = await july();
    const bill = {ref:'BILL', version:old.documentEdits.BILL.version, reason:'تدقيق فاتورة المورد'};
    await api(owner,'master',{kind:'item',originalCode:'LOCAL',value:{...product,isPurchaseItem:false}});
    const denied = await edit({...bill, changes:{'lines.0.qty':'3'}},400);
    assert.match(denied.error, /غير متاح للشراء/);
    assert.equal((await july()).events.find(e=>e.ref==='BILL').lines[0].qty,'2');
    await api(owner,'master',{kind:'item',originalCode:'LOCAL',value:{...product,uoms:[{unit:'كيس',factor:'25'}]}});
    await edit({...bill, changes:{'lines.0.stockQty':'60'}},400);
    await edit({...bill, changes:{'lines.0.qty':'3','lines.1.price':'2'}});
    const updated = await july();
    const lines = updated.events.find(e=>e.ref==='BILL').lines;
    assert.partialDeepStrictEqual(lines[0],{qty:'3',factor:'20',stockQty:'60',price:'40'});
    assert.equal(lines[1].price,'2');
    assert.equal(updated.invoices.find(i=>i.ref==='BILL').total,13000);
    await save({type:'capital',ref:'BANK',date,amount:'500',cashAccount:'111'});
    await save({type:'capital',ref:'CASH',date,amount:'200',cashAccount:'1001'});
    await save({type:'pay',ref:'PAID',date,amount:'10',invoice:'BILL',cashAccount:'111'});
    const payment = {ref:'PAID',version:(await july()).documentEdits.PAID.version,
      reason:'تصحيح سند السداد',changes:{cashAccount:'1001',date:'2024-07-04',amount:'20'}};
    await api(owner,'accounting/purchase-hold',{invoices:['BILL'],action:'hold'});
    assert.equal((await july()).documentEdits.PAID,undefined);
    await edit(payment,400);
    await api(owner,'accounting/purchase-hold',{invoices:['BILL'],action:'release'});
    await edit({...payment,changes:{amount:'200'}},400);
    await edit(payment);
    const paid = await july();
    assert.equal(paid.balances['111'],50000);
    assert.equal(paid.balances['1001'],18000);
    assert.equal(paid.invoices.find(i=>i.ref==='BILL').balance,11000);
    await save({type:'clearance',ref:'MATCH',date:'2024-07-04',cashAccount:'1001',transactionRef:'PAID'});
    assert.equal((await july()).documentEdits.PAID,undefined);
    await edit({...payment,version:paid.documentEdits.PAID.version},400);
  });

  await t.test('يحفظ تعديلات الملاحظة بلغة المستخدم ولا يستبدل نصوص اللغات الأخرى', async () => {
    const current = lang => api(owner,'state?month=2024-07',undefined,200,lang);
    const note = async (lang,value,status = 200) => {
      const {version} = (await current(lang)).documentEdits.BANK;
      await api(owner,'audit/edit',{ref:'BANK',version,reason:'توضيح',changes:{note:value}},status,lang);
    };
    const value = async lang => (await current(lang)).events.find(e=>e.ref==='BANK').note;
    await note('ar','رأس المال');
    await note('en','Opening deposit');
    assert.equal(await value('ar'),'رأس المال');
    assert.equal(await value('en'),'Opening deposit');
    await note('en','');
    // Removing a manual translation restores the original-language fallback.
    assert.equal(await value('en'),'رأس المال');
    const before = await audit();
    await note('en','',400);
    assert.deepEqual(await audit(),before);
    assert.equal(await value('ar'),'رأس المال');
    const raw = (await api(owner,'backup')).audit.find(a=>a.action==='edit');
    assert.deepEqual(JSON.parse(raw.detail).changes,[{field:'note',before:'Opening deposit',after:''}]);
    await note('ar','');
    assert.equal(await value('ar'),'');
  });
});
