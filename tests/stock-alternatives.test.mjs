import assert from 'node:assert/strict';
import test from 'node:test';
import { createFields } from '../app/_components/fields.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import { createAlternatives } from '../app/stock/_components/alternatives.js';
import { stockURL } from '../public/stock-routes.js';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture, start, date } from './fixtures/stock-api.mjs';

function desk(state, financial = false) {
  const ui = {
    model:{ state, month:state.month }, i18n:{ tr:String, locale:() => 'en' },
    permissions:{ finance:() => financial }, routing:{ navURL:id => '/' + id },
    stock:{ active:() => 'item-alternative', link:(view, label, params) =>
      '<a href="' + stockURL(view,params) + '">' + ui.format.E(label) + '</a>' },
  };
  ui.format = createFormat(ui);
  ui.fields = createFields(ui);
  ui.widgets = createWidgets(ui);
  const view = createAlternatives(ui);
  return params => view.render('item-alternative',new URLSearchParams(params));
}

test('بدائل الأصناف تحمي وحدة المخزون وتعرض المتاح حسب اتجاه الاستبدال والمستودع', async t => {
  await isolate(t);
  const { api, command, post, request, staff, state } = await stockFixture('stock-alternatives');
  await staff('warehouse');
  await staff('accountant');
  const save = (...args) => command('stock-alternative', ...args);
  async function create(code, values) {
    return api('items', {code, name:code, unit:'كجم', group:'other', ...values}, 201);
  }
  async function edit(code, values, status = 200) {
    const item = (await state()).items.find(row => row.code === code);
    return api('items', {...item, originalCode:code, ...values}, status);
  }
  const pair = {item:'A', alternative:'B'};
  await create('A', {name:'<أصلي>'});
  await create('B', {name:'بديل'});
  await create('SERVICE', {isStockItem:false});
  await create('STOPPED', {disabled:true});
  await save('LINK', 0, pair, 400);
  await edit('A', {allowAlternativeItem:true});
  await save('LINK', 0, pair, 403, 'warehouse');
  for (const alternative of ['A','M01','SERVICE','STOPPED','GONE','POULTRY-MANURE'])
    await save('LINK', 0, {...pair, alternative}, 400);
  await save('LINK', 0, {...pair, twoWay:true}, 400);
  await save('LINK', 0, {...pair, twoWay:'no'}, 400);
  await save('LINK', 0, pair, 200, 'accountant');
  await save('LINK', 0, pair, 409);
  await save('OTHER', 0, pair, 400);
  await edit('A', {allowAlternativeItem:false}, 400);
  await edit('B', {unit:'حبة'}, 400);
  await edit('B', {isStockItem:false}, 400);
  await edit('B', {allowAlternativeItem:true});
  await save('OTHER', 0, {item:'B', alternative:'A'}, 400);
  await post({type:'open_stock', item:'B', location:'MAIN', qty:10, amount:50, ref:'OPEN', date:start});
  await post({type:'transfer', item:'B', location:'MAIN', to:'SILO', qty:4, ref:'MOVE'});
  await request('RESERVE', 0, {action:'submit', purpose:'issue', date, lines:[{item:'B', location:'MAIN', qty:'1.5'}]});
  await request('RESERVE', 1, {action:'reserve'});
  const warehouse = desk(await state('warehouse'));
  const all = warehouse({item:'A'});
  assert.match(all, /stock-balance\?item=B">8\.500/);
  assert.match(all, /stock-balance\?item=B&location=MAIN">[^<]*4\.500/);
  assert.match(all, /stock-balance\?item=B&location=SILO">[^<]*4</);
  assert.doesNotMatch(all, /<أصلي>|stock-alternative-edit|stock-alternative-disable|stock-alternative-new|&lt;span/);
  assert.match(all, /&lt;أصلي&gt;/);
  assert.doesNotMatch(warehouse({item:'B'}), /stock-ledger/);
  assert.match(warehouse({location:'MAIN'}), /stock-ledger\?item=B&location=MAIN/);
  await save('LINK', 1, {...pair, twoWay:true});
  await edit('B', {allowAlternativeItem:false}, 400);
  assert.match(desk(await state('warehouse'))({item:'B'}), /stock-ledger\?item=A/);
  await save('LINK', 2, {disabled:true});
  assert.doesNotMatch(desk(await state('warehouse'))(), /stock-ledger/);
  assert.match(desk(await state(), true)({status:'disabled'}), /stock-alternative-edit/);
  await edit('A', {allowAlternativeItem:false});
  await save('LINK', 3, pair, 400);
  await edit('A', {allowAlternativeItem:true});
  await save('LINK', 3, pair);
  assert.match(desk(await state('warehouse'))({item:'A'}), /stock-ledger\?item=B/);
});
