import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('حزم المنتجات وقائمة الأسعار وضمان التسلسل وتقسيم الدفعات وتقارير التدقيق',
  'stock-products-web', async ({page,origin,post,submit})=>{
    const date='2025-01-01', period='?month=2025-01';
    await post('settings',{start:date,name:'مزرعة الروضة'});
    const setup=(kind,code,values)=>post('inventory/document',{kind:'stock-'+kind,code,version:0,values});
    for (const [item,qty] of [['F01',8],['M01',5]]) {
      await post('event',{event:{ref:'OPEN-'+item,date,type:'open_stock',item,location:'MAIN',qty,amount:qty*10}});
    }
    for (const [batch,qty,serials] of [['FIRST',3,'A1 A2 A3'],['SECOND',5,'A4 A5 A6 A7 A8']]) {
      await setup('batch',batch,{item:'F01',manufactured:date});
      await setup('bundle','ALLOC-'+batch,{ref:'OPEN-F01',batch,qty,serials});
    }
    const desk=page.locator('.stock-workspace');
    const form=page.locator('#dialog[open] form');
    const input=name=>form.locator('[name="'+name+'"]');
    const action=(key,root=desk)=>root.locator('[data-action="stock-extra-'+key+'"]').first().click();
    const open=async view=>{
      await page.locator('.sidebar .stock-nav a[href^="/stock/'+view+'?"]').evaluate(el=>el.click());
      await page.waitForURL(origin+'/stock/'+view+period);
      await desk.locator('h1').first().waitFor();
    };
    const save=async()=>{
      const before=await desk.elementHandle();
      const command=await submit(form,'inventory/document');
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return command;
    };
    await page.goto(origin+'/stock/product-bundle'+period,{waitUntil:'domcontentloaded'});
    await action('product');
    await input('code').fill('KIT');
    await input('name').fill('حزمة تغذية');
    await input('item0').selectOption('F01');
    await input('qty0').fill('1.5');
    await action('add',form);
    await input('item1').selectOption('M01');
    await input('qty1').fill('2');
    await action('add',form);
    await form.locator('[data-action=stock-extra-remove]').last().click();
    const saved=await save();
    assert.equal(saved.kind,'stock-product');
    assert.deepEqual(saved.values.lines.map(row=>[row.item,Number(row.qty)]),[['F01',1.5],['M01',2]]);
    await action('product',desk.locator('tbody'));
    assert.equal(await input('item1').inputValue(),'M01');
    assert.equal(Number(await input('qty0').inputValue()),1.5);
    await input('qty1').fill('1');
    assert.equal((await save()).version,1);
    await desk.locator('header a[href*="product-bundle-balance"]').click();
    assert.equal(await desk.locator('tbody tr').count(),2);
    assert.deepEqual(await desk.locator('tbody td:last-child').allTextContents(),['5','5']);
    await open('item-where-used');
    assert.equal(await desk.locator('tbody tr').filter({hasText:'KIT'}).count(),2);

    await open('item-price-stock');
    await desk.locator('header a[href*="price-list-rates"]').click();
    await page.waitForURL(origin+'/stock/price-list-rates'+period);
    await action('price');
    await input('code').fill('RATE1');
    await input('item').selectOption('KIT');
    assert(await input('buying').locator('option[value=yes]').isDisabled());
    await input('item').selectOption('F01');
    assert(await input('buying').locator('option[value=yes]').isEnabled());
    await input('list').fill('أسعار التجزئة');
    await input('rate').fill('12.3456');
    await input('from').fill('2025-01-09');
    const price=await save();
    assert.equal(price.kind,'stock-price');
    assert.equal(price.values.buying,false);
    await open('item-price-stock');
    await desk.getByText('أسعار التجزئة',{exact:true}).waitFor();
    assert.match(await desk.locator('tbody').innerText(),/12\.3456/);
    await desk.locator('#stock-filters [name=to]').fill('2025-01-08');
    await desk.locator('#stock-filters button[type=submit]').click();
    await desk.getByText('أسعار التجزئة',{exact:true}).waitFor({state:'hidden'});

    await open('serial-status');
    await action('coverage',desk.locator('tbody tr').filter({hasText:'A1'}));
    await input('warranty').fill('2025-02-03');
    await input('service').fill('2025-01-25');
    assert.equal((await save()).code,'A1');
    await open('serial-warranty');
    assert.match(await desk.locator('tbody').innerText(),/2025-02-03/);
    await open('serial-service');
    assert.match(await desk.locator('tbody').innerText(),/منتهي الصلاحية/);
    await desk.getByText('A1',{exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/stock/serial-ledger');
    assert.equal(await desk.locator('tbody tr').count(),1);
    assert.match(await desk.locator('tbody').innerText(),/A1/);

    await open('batch-split-tree');
    await action('split');
    await input('parentBundle').selectOption('ALLOC-FIRST');
    assert(await input('childBundle').locator('option[value=ALLOC-FIRST]').isDisabled());
    await input('childBundle').selectOption('ALLOC-SECOND');
    assert.equal((await save()).kind,'stock-split');
    assert.equal(await desk.locator('tbody tr').count(),2);
    assert.match(await desk.locator('tbody tr').last().innerText(),/SECOND.*FIRST/s);
    await open('batch-comparison');
    const batch=desk.locator('tbody tr').filter({hasText:'F01'});
    assert.equal(await batch.locator('td:last-child').innerText(),'0');
    await open('serial-comparison');
    assert.equal(await batch.locator('td:last-child').innerText(),'0');
    await open('bundle-errors');
    assert.equal(await desk.locator('tbody tr').count(),0);
    await open('stock-valuation-comparison');
    assert.equal(await desk.locator('tbody tr').filter({hasText:'مطابق'}).count(),2);
    const [download]=await Promise.all([page.waitForEvent('download'),action('export')]);
    assert.match(download.suggestedFilename(),/stock-valuation-comparison\.csv$/);
    assert.equal(await download.failure(),null);
    await open('ledger-invariants');
    assert.equal(await desk.locator('tbody tr').count(),0);
  });
