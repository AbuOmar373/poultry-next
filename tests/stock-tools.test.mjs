import test from 'node:test';
import assert from 'node:assert/strict';
import { batchStatus, movementKey, stockTrace, traceBalances, unassignedStock } from '../public/stock-trace.js';
import { isolate } from './fixtures/isolate.mjs';
import { date, feed, start, stockFixture } from './fixtures/stock-api.mjs';

const cancel = {action:'cancel', reason:'تصحيح'};
const batch = {item:feed.item, manufactured:start, expiry:'2025-02-28'};
const receipt = {type:'purchase', ref:'PO', party:'المورّد', ...feed, qty:5, price:10};
const sale = {type:'sale', ref:'SO', party:'العميل', product:'item', ...feed, qty:3, price:20};
const trace = state => stockTrace(state.stockRecords, state.materialMoves);

test('تغطية التتبع تراعي الكميات الجزئية والإلغاء وأيام التنبيه', () => {
  const first={ref:'PO',lineNo:1,qty:3000}, second={ref:'PO',lineNo:2,qty:1000};
  const link={kind:'stock-bundle',ref:'PO',lineNo:1,qty:1500};
  const remaining=unassignedStock([link,{...link,cancelled:true},{...link,lineNo:2,qty:1000}],[first,second]);
  assert.deepEqual([...remaining],[[movementKey(first),1500]]);
  assert.equal(batchStatus(batch,'2025-02-01',26),'valid');
  assert.equal(batchStatus(batch,'2025-02-01',27),'soon');
  assert.equal(batchStatus(batch,batch.expiry,0),'soon');
  assert.equal(batchStatus(batch,'2025-03-01',30),'expired');
  assert.equal(batchStatus({},'2025-03-01',30),'none');
});

test('الدفعات والفحص والتعبئة في المخازن', async t => {
  await isolate(t);

  await t.test('تطبيق فحص الصنف على الاستلام والتسليم ورفض كسور الوحدات الصحيحة', async () => {
    const { api, post, command, state }=await stockFixture('stock-inspected-notes');
    const change=async enabled=>{
      const master=(await state()).items.find(row=>row.code===feed.item);
      await api('items',{...master,originalCode:feed.item,wholeUnit:true,
        inspectionBeforeDelivery:enabled,inspectionBeforePurchase:enabled});
    };
    await change(true);
    await post(receipt);
    await post(sale);
    const inspect=(code,ref,qty,status)=>command('stock-quality',code,0,
      {ref,qty,result:'accepted',inspection:'سليم'},status);
    const pack=(qty,status)=>command('stock-packing','P',0,{ref:'SO',packages:1,qty},status);
    await pack(1,400);
    for (const [ref,path,qty] of [['PO','purchase-receipt',5],['SO','sales-delivery',3]]) {
      const note={ref:'N'+ref,date,invoices:[ref]};
      const save=status=>api('accounting/'+path,note,status);
      await save(400);
      await inspect('A'+ref,ref,0.5,400);
      await inspect('A'+ref,ref,qty-1);
      await save(400);
      await inspect('B'+ref,ref,1);
      await save(201);
    }
    await pack(0.5,400);
    await pack(1);
    await change(false);
    await command('stock-quality','BPO',1,cancel,400);
    await api('accounting/purchase-receipt-cancel',{ref:'NPO',reason:'تصحيح'});
    await command('stock-quality','BPO',1,cancel);
  });

  await t.test('مطابقة الرقم التسلسلي بفاتورة المرتجع وبندها', async () => {
    const { command, post, state } = await stockFixture('stock-return-source');
    const link = (ref,serials,lineNo=0,status=200) => command('stock-bundle',ref+'-'+lineNo,0,
      {ref,lineNo,serials,qty:serials.split(' ').length},status);
    const line = { ...feed, product:'item',qty:1,price:20 };
    await post({...receipt,qty:4});
    await post({...receipt,ref:'PO2',qty:1});
    await post({type:'sale',ref:'SO',party:'العميل',lines:[line,line]});
    await post({...sale,ref:'SO2',qty:1});
    await post({type:'return_item',ref:'BACK',invoice:'SO',lineNo:2,qty:1,note:'مرتجع'});
    await post({type:'return_item',ref:'VENDOR',invoice:'PO2',qty:1,note:'مرتجع'});
    await link('PO','A B C D');
    await link('PO2','E');
    await link('SO','A',1);
    await link('SO','B',2);
    await link('SO2','C');
    await link('BACK','A',2,400);
    await link('BACK','C',2,400);
    await link('BACK','B',2);
    await link('VENDOR','D',0,400);
    await link('VENDOR','E');
    assert.equal(trace(await state()).serials.get('B').location,'MAIN');
  });

  await t.test('تعريفات المخزون تتبع الصنف والمزرعة وصلاحيات المستخدم', async () => {
    const { command, staff, state, api } = await stockFixture('stock-masters');
    await staff('warehouse');
    const settings = { location:'MAIN', expiryDays:90, requireInspection:'yes' };
    await command('stock-settings', 'settings', 0, settings, 403, 'warehouse');
    await command('stock-settings', 'settings', 0, { ...settings, location:'UNKNOWN' }, 400);
    await command('stock-settings', 'settings', 0, { ...settings, expiryDays:-1 }, 400);
    await command('stock-settings', 'settings', 0, settings);
    const brand = {name:'الأعلاف الممتازة', description:'للدجاج البياض'};
    const attribute = {name:'حجم الحبيبات', options:'صغير، متوسط، كبير، متوسط'};
    const item = {brand:'A', attribute:'SIZE', option:'كبير'};
    await command('stock-brand', 'A', 0, brand, 403, 'warehouse');
    await command('stock-brand', 'A', 0, brand);
    await command('stock-brand', 'B', 0, brand, 400);
    await command('stock-item', 'F01', 0, item, 400);
    const attr = await command('stock-attribute', 'SIZE', 0, attribute);
    assert.deepEqual(attr.options, ['صغير', 'متوسط', 'كبير']);
    await command('stock-item', 'F01', 0, { ...item, option:'ناعم' }, 400);
    await command('stock-item', 'F01', 0, item);
    await command('stock-attribute', 'SIZE', 1, { ...attribute, options:'متوسط،صغير' }, 400);
    const master = (await state()).items.find(row => row.code === 'F01');
    await api('items', { ...master, originalCode:'F01', isStockItem:false }, 400);
    await command('stock-batch', 'LOT', 0, { ...batch, item:'UNKNOWN' }, 400);
    await command('stock-batch', 'LOT', 0, { ...batch, expiry:'2024-01-01' }, 400);
    await command('stock-batch', 'LOT', 0, batch, 200, 'warehouse');
    await command('stock-batch', 'LOT', 0, batch, 409);
    await command('stock-batch', 'LOT', 1, { ...batch, item:'F02' }, 400);
    const keeper = await state('warehouse');
    assert.equal(keeper.stockRecords.find(row => row.kind === 'stock-settings').requireInspection, true);
    assert.equal(keeper.stockRecords.find(row => row.kind === 'stock-item').brand, 'A');
    const separate = await stockFixture('stock-separate');
    assert.deepEqual((await separate.state()).stockRecords, []);
  });

  await t.test('تتبّع الأرقام التسلسلية عبر بنود الاستلام والنقل والبيع والإرجاع يحمي تسلسل الحركات', async () => {
    const { command, state, post, api } = await stockFixture('stock-trace');
    const line = { ...feed, qty:3, price:10 };
    await post({ type:'purchase', ref:'PO', party:'المورّد', lines:[line, { ...line, item:'F02' }] });
    await post({ type:'transfer', ref:'MOVE', ...feed, to:'SILO', qty:2 });
    await post({ ...sale, location:'SILO', qty:1 });
    await post({ type:'return_item', ref:'RETURN', invoice:'SO', qty:1, note:'إرجاع' });
    const before = await state();
    await command('stock-batch', 'LOT', 0, batch);
    const bundle = (...args) => command('stock-bundle', ...args);
    const receive = { ref:'PO', lineNo:1, qty:3, batch:'LOT', serials:'S1 S2،S3' };
    for (const invalid of [
      { batch:'MISSING' }, { serials:'S1,S1,S2' }, { serials:'S1,S2' }, { serials:'S1,S2,S3,S4', qty:4 },
      { ref:'NONE' }, { lineNo:0 }, { lineNo:2 }, { qty:0 }, { batch:'', serials:'' },
    ]) await bundle('INVALID', 0, { ...receive, ...invalid }, 400);
    const transfer = { ref:'MOVE', qty:2, batch:'LOT', serials:'S1,S2' };
    const deliver = { ref:'SO', qty:1, batch:'LOT', serials:'S1' };
    await bundle('TRANSFER', 0, transfer, 400);
    await bundle('RECEIVE', 0, receive);
    await bundle('TRANSFER', 0, { ...transfer, serials:'' }, 400);
    await bundle('DUPLICATE', 0, receive, 400);
    await bundle('SHIP', 0, deliver, 400);
    await bundle('TRANSFER', 0, transfer);
    await bundle('SHIP', 0, { ...deliver, serials:'S3' }, 400);
    await bundle('SHIP', 0, deliver);
    await bundle('BACK', 0, { ...deliver, ref:'RETURN', serials:'S2' }, 400);
    await bundle('BACK', 0, { ...deliver, ref:'RETURN' });
    await command('stock-batch', 'LOT', 1, { ...batch, manufactured:'2025-01-11' }, 400);
    await command('stock-batch', 'LOT', 1, { ...batch, expiry:start }, 400);
    const after = await state();
    assert.deepEqual(after.journal, before.journal);
    assert.deepEqual(after.inventory, before.inventory);
    assert.equal(after.documentEdits.MOVE, undefined);
    const result = trace(after);
    assert.deepEqual(result.history.map(row => row.code), ['RECEIVE', 'TRANSFER', 'SHIP', 'BACK']);
    assert.equal(result.batches.get('LOT').qty, 3000);
    assert.deepEqual([...result.batches.get('LOT').bins], [['MAIN',1000], ['SILO',2000]]);
    assert.equal(result.serials.get('S1').ref, 'RETURN');
    assert.equal(result.serials.get('S2').location, 'SILO');
    assert.equal(result.serials.get('S3').location, 'MAIN');
    const balances=traceBalances(after.inventory,result);
    assert.equal(balances.length,2);
    assert.ok(balances.every(row=>row.tracked===row.batch && row.tracked===1000*row.serials && !row.difference));
    await api('void', {ref:'RETURN', reason:'تصحيح'}, 400);
    await bundle('RECEIVE', 1, cancel, 400);
    await bundle('TRANSFER', 1, cancel, 400);
    await bundle('BACK', 1, { action:'cancel', reason:'' }, 400);
    await bundle('BACK', 1, cancel);
    assert.equal(trace(await state()).serials.get('S1').location, '');
    assert.equal(traceBalances(after.inventory,trace(await state())).find(r=>r.location==='SILO').difference,1000);
    await api('void', {ref:'RETURN', reason:'تصحيح'});
    for (const code of ['SHIP', 'TRANSFER', 'RECEIVE']) await bundle(code, 1, cancel);
    const restored = await state();
    assert.equal(trace(restored).history.length, 0);
    assert.ok(restored.documentEdits.MOVE);
  });

  await t.test('الدفعة المنتهية تقبل النقل والإتلاف ويُرفض ربطها بالبيع أو الاستهلاك', async () => {
    const { command, post, state } = await stockFixture('stock-expiry');
    await post({ type:'open_flock', date:start, ref:'BIRDS', code:'F1', barn:'H01', count:50, amount:100,
      producing:'yes', lastDay:'2025-03-31' });
    await post({ ...receipt, date:start, qty:10 });
    await post({ type:'consume', ref:'FEED', ...feed, qty:1, flock:'F1' });
    await post({ type:'transfer', ref:'MOVE', ...feed, qty:1, to:'SILO' });
    await post({ type:'waste', ref:'LOSS', ...feed, qty:1, note:'انتهاء الصلاحية' });
    await post(sale);
    await command('stock-batch', 'LOT', 0, { ...batch, expiry:start });
    const link = (ref, qty, status) => command('stock-bundle', ref, 0, { ref, qty, batch:'LOT' }, status);
    await link('PO', 10);
    await link('FEED', 1, 400);
    await link('SO', 1, 400);
    await link('MOVE', 1);
    await link('LOSS', 1);
    assert.equal(trace(await state()).batches.get('LOT').qty, 9000);
    await command('stock-batch', 'LOT', 1, { ...batch, expiry:date });
    await link('SO', 1);
  });

  await t.test('تغيير رصيد سابق لا يخفض كمية الجرد عن الكمية المتتبعة', async () => {
    const { command, post, state } = await stockFixture('stock-backdated');
    await post({ type:'adjust', ref:'COUNT', ...feed, qty:4, price:10, note:'زيادة موثقة' });
    await command('stock-batch', 'LOT', 0, batch);
    await command('stock-bundle', 'COUNTED', 0, { ref:'COUNT', qty:4, batch:'LOT' });
    await post({ ...receipt, date:start, qty:1 }, 400);
    const after = await state();
    assert.equal(after.materialMoves.length, 1);
    assert.equal(trace(after).batches.get('LOT').qty, 4000);
  });

  await t.test('فحص الجودة وإشعار التعبئة لا يكرّران أثر الفاتورة ويرفضان تجاوز الكمية', async () => {
    const { command, staff, state, post, api } = await stockFixture('stock-packing');
    await staff('warehouse');
    await command('stock-settings', 'settings', 0, { expiryDays:30, requireInspection:'yes' });
    await post(receipt);
    await post(sale);
    const before = await state();
    const inspection = {ref:'SO', qty:3, inspection:'سلامة التغليف', result:'accepted'};
    const slip = {ref:'SO', qty:2, packages:1, carrier:'النقل الداخلي'};
    const inspect = (...args) => command('stock-quality', ...args);
    const pack = (...args) => command('stock-packing', ...args);
    await pack('PACK', 0, slip, 400);
    await inspect('BAD', 0, { ...inspection, qty:4 }, 400);
    await inspect('BAD', 0, { ...inspection, result:'invalid' }, 400);
    await inspect('QC', 0, { ...inspection, result:'rejected' }, 200, 'warehouse');
    await pack('PACK', 0, slip, 400);
    await inspect('QC', 1, cancel);
    await inspect('Z', 0, { ...inspection, qty:1 }, 200, 'warehouse');
    await pack('PACK', 0, slip, 400);
    await inspect('OK', 0, { ...inspection, qty:2 });
    await inspect('A', 0, { ...inspection, result:'rejected' });
    await pack('PACK', 0, slip, 400);
    await inspect('A', 1, cancel);
    await pack('PACK', 0, slip, 403, 'warehouse');
    await pack('PACK', 0, { ...slip, ref:'PO' }, 400);
    await pack('PACK', 0, { ...slip, packages:0 }, 400);
    await pack('PACK', 0, slip);
    assert.ok((await state()).stockRecords.some(row => row.kind === 'stock-packing'));
    assert.ok(!(await state('warehouse')).stockRecords.some(row => row.kind === 'stock-packing'));
    await pack('EXCESS', 0, slip, 400);
    await pack('LAST', 0, { ...slip, qty:1 });
    await command('stock-settings', 'settings', 1, { expiryDays:30, requireInspection:'no' });
    await inspect('OK', 1, cancel, 400);
    await api('void', { ref:'SO', reason:'تصحيح' }, 400);
    const after = await state();
    assert.deepEqual(after.journal, before.journal);
    assert.deepEqual(after.inventory, before.inventory);
    await pack('PACK', 1, cancel);
    await pack('LAST', 1, cancel);
    await inspect('OK', 1, cancel);
    await inspect('Z', 1, cancel);
    await api('void', { ref:'SO', reason:'تصحيح' });
  });
});
