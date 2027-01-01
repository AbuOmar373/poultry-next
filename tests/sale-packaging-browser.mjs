import assert from 'node:assert/strict';
import { addMonths } from '../lib/engine.mjs';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('اختيار مقاس الطبق والكرتون وصرف مواد التعبئة والبيض في فاتورة البيع',
  'sale-packages', async ({ page, origin, post, submit }) => {
    const state = async () => (await page.request.get(origin + '/api/state')).json();
    const { start: date } = await state();
    for (const [code, name, unit] of [['LARGE','طبق كبير','طبق'], ['C12','كرتون 12 طبق','كرتون']])
      await post('master', { kind:'item', value:{ code, name, group:'packing', unit } });
    for (const event of [
      {type:'open_flock', ref:'F', code:'F1', barn:'H01', count:'100', amount:'0',
        producing:'yes', lastDay:addMonths(date,1)},
      {type:'open_egg', ref:'E', flock:'F1', qty:'1500', amount:'150'},
      ...['P01','LARGE','C12'].map(item => ({type:'open_stock', ref:'O-'+item, item,
        location:'MAIN', qty:item === 'C12' ? '2' : '30', amount:'15'})),
    ]) await post('event', { event:{ date, ...event } });
    await post('inventory/document',{kind:'stock-price',code:'EGG-R',version:0,
      values:{item:'POULTRY-EGGS',list:'Eggs',from:date,buying:false,rate:'0.50'}});
    await page.goto(origin + '/sales', {waitUntil:'domcontentloaded'});
    const form = page.locator('#event-form[data-type=sale]');
    const field = name => form.locator('[name='+name+']');
    const pack = name => form.locator('[data-packaging-field='+name+']');
    async function sale() {
      await page.locator('.workspace [data-action=event][data-value=sale]').click();
      await field('item').selectOption('POULTRY-EGGS');
      await field('flock').selectOption('F1');
      await field('party').fill('عميل المزرعة');
      assert.equal(await field('uom').inputValue(), 'طبق');
      assert.equal(await field('price').inputValue(), '15');
      assert.equal(await pack('trayItem').inputValue(), '');
      assert.equal(await pack('cartonItem').count(), 0);
    }
    await sale();
    await field('uom').selectOption('حبة');
    assert.equal(await field('price').inputValue(), '0.5');
    assert.equal(await form.locator('.sale-packaging').count(),0);
    await field('uom').selectOption('طبق');
    await pack('trayItem').selectOption('LARGE');
    await field('qty').fill('2');
    await field('price').fill('18');
    const traySale = (await submit(form, 'event')).event;
    assert.deepEqual(traySale.packaging,{trayItem:'LARGE',location:'MAIN'});
    await sale();
    await pack('trayItem').selectOption('P01');
    await field('uom').selectOption('كرتون');
    assert.equal(await pack('cartonItem').inputValue(),'C12');
    assert.equal(await pack('trayItem').inputValue(),'P01');
    await field('qty').fill('3');
    assert.match(await form.locator('.sale-packaging [role=status]').innerText(), /36.*الكراتين.*3/);
    assert(await form.locator('.sale-packaging .bad').isVisible());
    await field('qty').fill('2');
    assert.equal(await form.locator('.sale-packaging .bad').count(),0);
    assert.deepEqual(await form.locator('.sale-packaging small').allTextContents(),['المتاح 30','المتاح 2']);
    assert.equal(await field('price').inputValue(),'180');
    const carton = (await submit(form, 'event')).event;
    const after = await state();
    const stock = code => after.inventory.find(row => row.code === code).qty / 1000;
    assert.deepEqual([after.report.eggQty,stock('LARGE'),stock('P01'),stock('C12')],[720,28,6,0]);
    assert.equal(after.invoices.find(r => r.ref === carton.ref).total,36000);
    assert.equal(after.events.find(r => r.ref === carton.ref).postedPrice.code,'EGG-R');
    assert.deepEqual(after.events.find(r => r.ref === carton.ref).postedPackaging,[
      {item:'P01',location:'MAIN',qty:'24'}, {item:'C12',location:'MAIN',qty:'2'},
    ]);
    const detail = page.locator('.workspace tbody tr').filter({hasText:carton.ref}).locator('details').first();
    await detail.locator('summary').click();
    assert.match(await detail.innerText(),/24 × أطباق بيض فارغة/);
  });
