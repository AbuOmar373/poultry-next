import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تسعير فواتير البيع والشراء بالقائمة والتاريخ والطرف وتثبيت الخصم والسعر اليدوي',
  'stock-price-ui', async ({page,origin,post,submit})=>{
    const month='?month=2025-01';
    const open=path=>page.goto(origin+path+month,{waitUntil:'domcontentloaded'});
    const form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    const price=async(value,line='')=>assert.equal(await field('price'+line).inputValue(),value);
    await post('settings',{name:'مزرعة الرابية',start:'2025-01-01'});
    const save=(code,rate,extra={})=>post('inventory/document',{kind:'stock-price',version:0,code,
      values:{item:'F01',list:'Retail',from:'2025-01-01',buying:false,rate,...extra}});
    await save('BUY','5',{buying:true});
    await save('FIRST','10',{to:'2025-01-15'});
    await save('SECOND','12',{from:'2025-01-16'});
    await save('PARTY','8',{party:'العميل الخاص'});
    await save('BULK','6',{list:'Wholesale'});
    await page.goto(origin+'/items?code=F01&month=2025-01#details',{waitUntil:'domcontentloaded'});
    await page.locator('#item-form #item-tab-accounting').click();
    const hints=page.locator('#item-price-lists option');
    assert.deepEqual(await hints.evaluateAll(options=>options.map(o=>o.value).sort()),['Retail','Wholesale']);

    async function quick(type,ref,party,qty,date) {
      await open('/stock/stock-entry');
      await page.locator('.stock-workspace [data-action=event][data-value="'+type+'"]').first().click();
      await field('ref').fill(ref);
      await field('date').fill(date);
      await field('party').fill(party);
      await field('item').selectOption('F01');
      await field('location').selectOption('MAIN');
      await field('qty').fill(qty);
    }
    await quick('purchase','PO','المورد','8','2025-01-02');
    await price('5');
    assert.match(await form.locator('[data-stock-price]').innerText(),/Retail/);
    const receipt=await submit(form,'event');
    assert(receipt.event.priceRevision);

    await quick('sale','SO','العميل','1','2025-01-15');
    await field('priceList').selectOption('Retail');
    await price('10');
    await field('date').fill('2025-01-16');
    await price('12');
    await field('party').fill('العميل الخاص');
    await price('8');
    await field('price').fill('9');
    await field('qty').fill('2');
    await price('9');
    const sale=await submit(form,'event');
    assert.equal(sale.event.priceRevision,'manual');
    assert.equal(sale.event.priceList,'Retail');

    await open('/accounts/sales-invoices');
    await page.locator('.si-desk [data-action=acc-lines-sale]').first().click();
    await field('ref').fill('LINES');
    await field('date').fill('2025-01-17');
    await field('party').fill('العميل');
    await field('priceList').selectOption('Wholesale');
    for (const n of [1,2]) {
      if (n===2) await form.locator('[data-add-line]').click();
      await field('item_'+n).selectOption('F01');
      await field('location_'+n).selectOption('MAIN');
      await field('qty_'+n).fill(String(n));
      await price('6','_'+n);
    }
    await field('priceList').selectOption('Retail');
    await price('12','_1');
    await price('12','_2');
    await field('discountRate_1').fill('10');
    await field('price_2').fill('11');
    await field('party').fill('العميل الخاص');
    await price('8','_1');
    await price('11','_2');
    await submit(form,'event');
    const {events}=await (await page.request.get(origin+'/api/state'+month)).json();
    assert.equal(events.find(e=>e.ref==='PO').postedPrice.code,'BUY');
    assert.equal(events.find(e=>e.ref==='SO').price,'9');
    const [first,second]=events.find(e=>e.ref==='LINES').lines;
    assert.equal(first.postedPrice.code,'PARTY');
    assert.equal(first.listRate,'8');
    assert.equal(first.price,'7.2');
    assert.equal(second.price,'11');
    assert.equal(second.postedPrice.manual,true);
  });
