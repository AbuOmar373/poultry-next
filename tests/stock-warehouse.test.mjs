import assert from 'node:assert/strict';
import test from 'node:test';
import { createFields } from '../app/_components/fields.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import { createWarehouses, warehouseDirectory } from '../app/stock/_components/warehouses.js';
import { capacityRows, createPutaway, putawayPlan } from '../app/stock/_components/putaway.js';
import { stockURL } from '../public/stock-routes.js';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture, start } from './fixtures/stock-api.mjs';

test('إدارة المستودعات', async t => {
  await isolate(t);
  await t.test('دليل المستودعات يحمي المواقع القديمة ويربط الصوامع بحركات المخزون دون السماح بالترحيل للمجموعات', checkDirectory);
  await t.test('اقتراح التخزين يوزع الكمية الحرة على المستودعات حسب الأولوية والسعة الفعلية لكل صنف', checkPutaway);
});

async function checkPutaway() {
  const { api, command, post, state, staff, request } = await stockFixture('stock-putaway');
  await staff('warehouse');
  await api('locations', { code:'SECOND', name:'آخر' }, 201);
  await post({ type:'open_stock', date:start, item:'F01', location:'MAIN', qty:12, amount:120, ref:'OPEN' });
  await post({ type:'open_stock', date:start, item:'F01', location:'SILO', qty:2, amount:20, ref:'OTHER' });
  const rule = { item:'F01', location:'SILO', priority:1, capacity:'5.125' };
  const save = (...args) => command('stock-putaway', ...args);
  await save('A', 0, rule, 403, 'warehouse');
  for (const invalid of [{ capacity:0 }, { capacity:'1.2' }, { priority:0 }, { priority:'1.4' },
    { capacity:'12.0001' }, { item:'NONE' }, { location:'UNKNOWN' }])
    await save('A', 0, { ...rule, ...invalid }, 400);
  assert.equal((await save('A', 0, rule)).capacity, 5125);
  await save('B', 0, rule, 400);
  await save('A', 0, rule, 409);
  await save('B', 0, { ...rule, location:'SECOND', capacity:'9', priority:2 });
  await save('SOURCE', 0, { ...rule, location:'MAIN', capacity:30 });
  await request('REQ', 0, { action:'submit', date:start, purpose:'issue',
    lines:[{ item:'F01', location:'MAIN', qty:4 }] });
  await request('REQ', 1, { action:'reserve' });
  const current = await state('warehouse');
  const rows = capacityRows(current);
  assert.equal(rows.find(row => row.code === 'A').actual, 2000);
  assert.deepEqual(putawayPlan(current, rows, 'F01', 'MAIN', 10000), {
    legs:[{ to:'SILO', qty:3125, priority:1 }, { to:'SECOND', qty:4875, priority:2 }], remaining:2000,
  });
  const ui = { model:{ state:current, month:'2025-01' }, permissions:{ finance:() => false },
    i18n:{ tr:String, locale:() => 'en' }, stock:{ link:(view, label) => label, active:() => 'putaway-rule' } };
  ui.format = createFormat(ui);
  ui.widgets = createWidgets(ui);
  ui.fields = createFields(ui);
  const desk = createPutaway(ui);
  const plan = desk.render('putaway-rule', new URLSearchParams({ item:'F01', source:'MAIN', qty:'10' }));
  assert.match(plan, /stock-putaway-transfer/);
  assert.doesNotMatch(plan, /stock-putaway-edit/);
  assert.match(desk.render('warehouse-capacity'), /الصومعة/);
  await command('stock-warehouse', 'SECOND', 0, { name:'آخر', originalName:'آخر', isRejected:true });
  const rejected = await state();
  assert.equal(putawayPlan(rejected, capacityRows(rejected), 'F01', 'MAIN', 5000).remaining, 1875);
  await command('stock-warehouse', 'SECOND', 1, { name:'آخر', originalName:'آخر', isRejected:false });
  await save('A', 1, { ...rule, disabled:true });
  const refreshed = await state();
  assert.deepEqual(putawayPlan(refreshed, capacityRows(refreshed), 'F01', 'MAIN', 2000).legs,
    [{ to:'SECOND', qty:2000, priority:2 }]);
}

async function checkDirectory() {
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000', sessions = new Map();
  async function api(path, body, status = 200, as = 'owner', lang = 'ar') {
    const response = await handle(new Request(origin + '/api/' + path, {
      method:body ? 'POST' : 'GET', body:JSON.stringify(body),
      headers:{ Origin:origin, Cookie:sessions.get(as) || '', 'Content-Type':'application/json', 'X-Farm-Language':lang },
    }));
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + JSON.stringify(result).slice(0, 160));
    if (['setup','login'].includes(path)) sessions.set(as, response.headers.get('set-cookie').split(';')[0]);
    return result;
  }
  const password = 'Example-warehouse-123';
  await api('setup', { username:'owner', name:'المالك', password }, 201);
  await api('users', { username:'keeper', name:'أمين', password, role:'warehouse' }, 201);
  await api('login', { username:'keeper', password }, 200, 'keeper');
  const save = (code, values, version = 0, status = 200) =>
    api('inventory/document', { kind:'stock-warehouse', code, values, version }, status);
  const group = { name:'المزرعة', isGroup:true };
  await save('FARM', group);
  await save('NORTH', { ...group, name:'الشمال', parent:'FARM' });
  await save('FARM', { ...group, parent:'NORTH' }, 1, 400);
  await save('NORTH', { name:'صومعة' }, 1, 400);
  await save('MAIN', group, 0, 400);
  await save('MAIN', { name:'مخزن بديل' }, 0, 400);
  await api('locations', { code:'FARM', name:'صومعة' }, 400);
  await api('locations', { code:'LEGACY', name:'مخزن قديم' }, 201);
  await save('LEGACY', { name:'مخزن قديم', originalName:'مخزن قديم', parent:'NORTH' });
  await save('LEGACY', { name:'مخزن جديد', originalName:'مخزن قديم' }, 1);
  await save('LEGACY', { name:'تغيير آخر', originalName:'مخزن قديم' }, 2, 400);
  await save('LEGACY', { name:'تغيير آخر', originalName:'مخزن جديد' }, 1, 409);

  const type = { kind:'stock-warehouse-type', code:'SILO', version:0, values:{ name:'صومعة' } };
  await api('inventory/document', type);
  await api('inventory/document', { ...type, code:'REPEAT' }, 400);
  const site = { name:'صومعة الحظيرة', warehouseType:'SILO', parent:'NORTH', isRejected:true,
    email:'silo@example.test', phone:'+966123456789', city:'الرياض', address:'طريق المزرعة' };
  await save('BAD', { ...site, parent:'MAIN' }, 0, 400);
  await save('BAD', { ...site, warehouseType:'UNKNOWN' }, 0, 400);
  await save('BAD', { ...site, email:'invalid' }, 0, 400);
  await save('S1', site);
  const state = await api('state');
  assert.deepEqual(state.locations.map(row => row.code).sort(), ['LEGACY','MAIN','S1']);
  assert.equal(state.locations.find(row => row.code === 'LEGACY').name, 'مخزن جديد');
  const main = (await api('state', undefined, 200, 'owner', 'en')).locations.find(row => row.code === 'MAIN');
  await api('inventory/document', { kind:'stock-warehouse', code:'MAIN', version:0,
    values:{ name:main.name, originalName:main.name, parent:'FARM' } }, 200, 'owner', 'en');
  const open = { type:'open_stock', ref:'OPEN', date:state.start, item:'F01', qty:'10', amount:'20' };
  await api('event', { event:{ ...open, location:'NORTH' } }, 400);
  await api('event', { event:{ ...open, location:'MAIN' } }, 201);
  await api('event', { event:{ type:'transfer', ref:'MOVE', date:state.start, item:'F01', qty:'3',
    location:'MAIN', to:'S1' } }, 201);
  const after = await api('state');
  const rows = warehouseDirectory(after);
  assert.equal(rows.nodes.get('MAIN').name, 'المستودع الرئيسي');
  assert.equal(rows.nodes.get('S1').items, 1);
  assert.equal(rows.nodes.get('S1').email, site.email);
  assert.equal(after.inventory.find(row => row.code === 'F01').locations.S1, 3000);
  const keeper = await api('state', undefined, 200, 'keeper');
  const siteView = warehouseDirectory(keeper).nodes.get('S1');
  assert.equal(siteView.parent, 'NORTH');
  assert.equal(siteView.city, site.city);
  assert(!('email' in siteView || 'phone' in siteView));
  await api('inventory/document', { ...type, code:'LIMITED' }, 403, 'keeper');
}

test('شجرة المستودعات والبحث وتصدير القائمة تحافظ على سياق المجموعة وصلاحيات العرض', () => {
  const state = {
    name:'مزرعة', locations:[{ code:'MAIN', name:'الرئيسي' }, { code:'A', name:'<مجمد>' }],
    inventory:[{ locations:{ MAIN:0, A:3000 } }],
    stockRecords:[
      { kind:'stock-warehouse', code:'WEST', name:'الغربية', isGroup:true },
      { kind:'stock-warehouse', code:'B', name:'فرع', isGroup:true, parent:'WEST' },
      { kind:'stock-warehouse', code:'A', parent:'B', warehouseType:'COLD', isRejected:true, city:'مكة' },
      { kind:'stock-warehouse-type', code:'COLD', name:'تبريد' },
    ],
  };
  const ui = { model:{ state }, permissions:{ finance:() => false }, i18n:{ tr:String, locale:() => 'en' },
    stock:{ link:(view, label, params) => `<a href="${stockURL(view, params)}">${label}</a>` } };
  ui.format = createFormat(ui);
  ui.widgets = createWidgets(ui);
  ui.widgets.csv = (kind, headings, rows) => rows;
  ui.fields = createFields(ui);
  const desk = createWarehouses(ui);
  const params = new URLSearchParams({ whTerm:'مكه', whRejected:'1', whGroup:'WEST', whType:'COLD' });
  const tree = desk.render('warehouse', params, 'المستودعات');
  assert.match(tree, /الغربية.*فرع.*&lt;مجمد&gt;/s);
  assert.match(tree, /stock-balance\?location=A/);
  assert.doesNotMatch(tree, /<مجمد>|الرئيسي|stock-warehouse-edit|stock-warehouse-new/);
  assert.equal(desk.action('stock-warehouse-export', params.toString()).length, 1);
  params.set('whView', 'list');
  assert.match(desk.render('warehouse', params), /<table/);
  assert.match(desk.render('warehouse-type'), /warehouse\?whType=COLD/);
});
