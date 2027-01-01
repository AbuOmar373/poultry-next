import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture, date, feed } from './fixtures/stock-api.mjs';
import { createFields } from '../app/_components/fields.js';
import { createFormat } from '../app/_components/format.js';
import { createWidgets } from '../app/_components/controls.js';
import { createStockSetup } from '../app/stock/_components/setup.js';
import { createCatalogue } from '../app/stock/_components/catalogue.js';

test('إعدادات المخازن وروابط الفحص والشحن', async t => {
  await isolate(t);
  const { command, api, post, staff, state } = await stockFixture('stock-setup');
  await staff('warehouse');
  await staff('accountant');
  const save = (kind, ...args) => command('stock-' + kind, ...args);
  const add = (kind, id, values, status, role) => save(kind, id, 0, values, status, role);

  await t.test('رقم القطعة والمصنّع والتعرفة والتصنيف والتحقق من نسخة السجل', async () => {
    const maker = { name:'مصنع', country:'SA', website:'https://example.test' };
    await add('manufacturer','M',maker,403,'warehouse');
    await add('manufacturer','M',{ ...maker, website:'javascript:alert(1)' },400);
    await add('manufacturer','M',maker,200,'accountant');
    await add('manufacturer','M',maker,409);
    const part = { item:'F01', manufacturer:'M', partNumber:'PART-1', isDefault:true };
    await add('item-manufacturer','L',part);
    await add('item-manufacturer','COPY',{ ...part, isDefault:false },400);
    await add('item-manufacturer','COPY',{ ...part, partNumber:'2' },400);
    await add('item-manufacturer','COPY',{ ...part, manufacturer:'UNKNOWN' },400);
    await add('item','F01',{ tariff:'12345' },400);
    await add('customs-tariff-number','12345',{ description:'أعلاف' });
    await add('item','F01',{ tariff:'12345' });
    const entry = { name:'نقل داخلي', purpose:'transfer', location:'MAIN', to:'SILO' };
    await add('entry-type','ET',{ ...entry, to:'MAIN' },400);
    await add('entry-type','ET',{ ...entry, purpose:'unknown' },400);
    await add('entry-type','ET',entry);
  });

  await t.test('التحقق من تركيبة السمات ووحدة المتغير وحماية الخيارات المستخدمة', async () => {
    const create = (code, fields, status = 201) => api('items',{ code, name:code, group:'other', unit:'كجم', ...fields }, status);
    await create('T',{ hasVariants:true });
    for (const code of ['V1','V2']) await create(code,{ variantOf:'T' });
    await add('attribute','CLR',{ name:'لون', options:'أحمر،أخضر' });
    await add('attribute','SIZE',{ name:'حجم', options:'كبير،صغير' });
    await add('item-variant-settings','settings',{ allowDifferentUom:false, attributes:['SIZE','CLR'] });
    await create('WRONG',{ variantOf:'T', unit:'حبة' },400);
    const color = { attribute:'CLR', option:'أحمر' };
    const size = { attribute:'SIZE', option:'كبير' };
    await add('item','V1',{ attributes:[] },400);
    await add('item','V1',color,400);
    await add('item','V1',{ attributes:[size,size] },400);
    await add('item','V1',{ attributes:[size,color] });
    await add('item','V2',{ attributes:[color,size] },400);
    await add('item','V2',{ attributes:[{ ...color, option:'أخضر' },size] });
    await save('attribute','CLR',1,{ name:'لون', options:'أخضر' },400);
    await create('OTHER',{ hasVariants:true });
    await create('V3',{ variantOf:'OTHER' });
    await add('item','V3',{ attributes:[color,size] });
    const variant = (await state()).items.find(item=>item.code==='V3');
    await api('items',{ ...variant, originalCode:'V3', variantOf:'T' },400);
    await api('items',{ ...variant, originalCode:'V3', unit:'حبة' },400);
    await save('item-variant-settings','settings',1,{ allowDifferentUom:true });
    await api('items',{ ...variant, originalCode:'V3', unit:'حبة' });
    await save('item-variant-settings','settings',2,{ allowDifferentUom:false },400);
  });

  await post({ type:'purchase', ref:'PO', party:'المورد', ...feed, qty:12, price:10 });
  await post({ type:'sale', ref:'INV', party:'العميل', product:'item', ...feed, qty:10, price:20 });
  await t.test('الفحص الإلزامي يحسب القرار من جميع القراءات ويحمي التعبئة', async () => {
    await add('quality-inspection-parameter','TEMP',{ name:'الحرارة', unit:'°C' });
    await add('quality-inspection-parameter','COLOR',{ name:'اللون' });
    const template = { name:'فحص علف', item:'F01', criteria:[
      { parameter:'TEMP', min:'-1', max:'10' }, { parameter:'COLOR', expected:'طبيعي' },
    ] };
    const make = criteria => add('quality-inspection-template','TMP',{ ...template, criteria },400);
    await make([]);
    await make([{ parameter:'TEMP', min:8, max:3 }]);
    await make([...template.criteria,template.criteria[1]]);
    await add('quality-inspection-template','TMP',template);
    await add('quality-inspection-template','COPY',{ ...template, name:'نسخة' },400);
    await add('quality-inspection-template','GENERAL',{ ...template, name:'عام', item:'' });
    const inspect = { ref:'INV', qty:10, inspection:'بدون اعتماد', result:'accepted' };
    await add('quality','QC',inspect,400,'warehouse');
    const readings = [{ parameter:'TEMP', values:['-1','10'] }, { parameter:'COLOR', value:'طبيعي' }];
    const result = { ...inspect, template:'TMP', templateVersion:1, readings };
    await add('quality','QC',{ ...result, templateVersion:0 },400);
    await add('quality','QC',{ ...result, template:'GENERAL' },400);
    await add('quality','QC',{ ...result, readings:[{ ...readings[0], values:Array(11).fill(0) },readings[1]] },400);
    await add('quality','QC',{ ...result, readings:[{ ...readings[0], values:['NaN'] },readings[1]] },400);
    await add('quality','QC',{ ...result, readings:[readings[0]] },400);
    const rejected = await add('quality','QC',{ ...result, readings:[
      { parameter:'TEMP', values:['0','10.001'] }, readings[1],
    ] },200,'warehouse');
    assert.equal(rejected.result,'rejected');
    const pack = { ref:'INV', qty:4, packages:2 };
    await add('settings','settings',{ requireInspection:true, expiryDays:14 });
    await add('packing','PK',pack,400);
    await save('quality','QC',1,{ action:'cancel', reason:'إعادة الفحص' });
    const accepted = await add('quality','OK',result,200,'warehouse');
    assert.equal(accepted.result,'accepted');
    await add('packing','PK',pack);
    await add('packing','PK2',{ ...pack, qty:2, packages:1 });
    await save('quality','OK',1,{ action:'cancel', reason:'خطأ' },400);
    await save('quality-inspection-template','TMP',1,{ ...template, criteria:[template.criteria[1]] });
    const saved = (await state()).stockRecords.find(r => r.code === 'OK');
    assert.deepEqual(saved.readings,accepted.readings);
  });

  await t.test('تقدير الشحن من وزن الطرود والمبلغ النسبي للفواتير وتعليمات الرحلة دون ترحيل مكرر', async () => {
    const before = await state();
    const parcel = { name:'طرد', weight:'2.5', length:'30', width:'20', height:'10' };
    await add('shipment-parcel-template','BOX',{ ...parcel, weight:0 },400);
    await add('shipment-parcel-template','BOX',parcel);
    const rule = { name:'بالوزن', basis:'weight', bands:[{ from:0, to:5, amount:10 }, { from:5, amount:20 }] };
    await add('shipping-rule','R',{ ...rule, bands:[...rule.bands,{ from:3, amount:9 }] },400);
    await add('shipping-rule','R',rule);
    await add('shipping-rule','FIX',{ name:'ثابت', basis:'fixed', amount:7 });
    await add('shipping-rule','NET',{ name:'بالقيمة', basis:'net', bands:[{ from:40, to:45, amount:'4.15' }] });
    const settings = { carrier:'نقل', stopDelay:15, instructions:'تبريد', rule:'R', parcel:'BOX', requireTracking:true };
    await add('delivery-settings','settings',settings);
    await save('shipping-rule','R',1,{ ...rule, disabled:true },400);
    const order = { action:'submit', date, destination:'الرياض', refs:['PK'] };
    await add('shipment','SH',order,400);
    await add('shipment','SH',{ ...order, tracking:'A', parcel:'' },400);
    await add('shipment','SH',{ ...order, tracking:'A', ruleVersion:0 },400);
    const fixed = await add('shipment','FIXED',{ ...order, rule:'FIX', tracking:'A', amount:1, parcel:'' });
    assert.equal(fixed.shipping.amount,700);
    await save('shipment','FIXED',1,{action:'cancel',date,reason:'تصحيح'});
    const first={length:22,width:30,height:15,weight:1.375,count:2};
    const grouped={...order,tracking:'BOXES',parcels:[first,{...first,count:1,weight:2.5}],
      pickupDate:'2099-12-01',pickupFrom:'09:30',pickupTo:'12:00'};
    for (const patch of [{parcels:[]},{parcels:[{...first,count:0}]},{parcels:[{...first,count:101}]},
      {parcels:[{...first,weight:0}]},{pickupTo:'09:30'},{pickupFrom:'25:10'},{pickupDate:'2000-01-01'}])
      await add('shipment','MULTI',{...grouped,...patch},400);
    const groupedResult=await add('shipment','MULTI',grouped);
    assert.equal(groupedResult.totalWeight,5250);
    assert.equal(groupedResult.packages,3);
    assert.equal(groupedResult.shipping.amount,2000);
    assert.equal(groupedResult.pickupFrom,'09:30');
    await save('shipment','MULTI',1,{action:'cancel',date,reason:'تصحيح'});
    const weight = await add('shipment','SH',{ ...order, tracking:'A' });
    assert.equal(weight.parcel.totalWeight,5000);
    assert.equal(weight.shipping.amount,2000);
    assert.equal(weight.carrier,'نقل');
    const value = await add('shipment','SH2',{ ...order, tracking:'B', refs:['PK2'], rule:'NET' });
    assert.equal(value.shipping.value,4000);
    assert.equal(value.shipping.amount,415);
    const trip = await add('trip','TRIP',{ action:'submit', date, refs:['SH','SH2'], driver:'أمين', vehicle:'123' });
    assert.equal(trip.stopDelay,15);
    assert.equal(trip.instructions,'تبريد');
    assert.deepEqual((await state()).journal,before.journal);
    const limited = (await state('warehouse')).stockRecords;
    assert.ok(limited.some(r => r.kind === 'stock-quality-inspection-template'));
    assert.ok(!limited.some(r => r.tariff || /shipment|shipping|delivery-settings|manufacturer|tariff/.test(r.kind)));
  });
  await t.test('عرض الإعدادات وربط إجراءاتها بقيد المخزون والتصفية', async () => {
    const opened = [];
    const ui = { model:{ state:await state(), month:'2025-01', TYPE:{ transfer:'نقل' } },
      permissions:{ finance:() => true, eventTypes:() => ['transfer'] },
      i18n:{ tr:String, locale:() => 'en' }, routing:{ withPeriod:path => path },
      stock:{ link:(view,label)=>label, active:()=>'' }, dialogs:{ openDialog:(...args) => opened.push(args) } };
    ui.format = createFormat(ui);
    ui.fields = createFields(ui);
    ui.widgets = createWidgets(ui);
    const setup = createStockSetup(ui);
    for (const view of ['item-variant-settings','stock-entry-type','quality-inspection-parameter','quality-inspection-template',
      'manufacturer','item-manufacturer','customs-tariff-number','delivery-settings','shipping-rule','shipment-parcel-template'])
      assert.match(setup.render(view),/stock-setup-/);
    setup.action('stock-setup-start','ET');
    assert.deepEqual(opened[0],['event','transfer',{ location:'MAIN', to:'SILO', note:'نقل داخلي' }]);
    const catalogue = createCatalogue(ui);
    assert.match(catalogue.render('item',new URLSearchParams({ ref:'12345',type:'tariff' })),/PART-1/);
    assert.match(catalogue.render('item',new URLSearchParams({ ref:'CLR',type:'item-attribute' })),/أحمر/);
  });
});
