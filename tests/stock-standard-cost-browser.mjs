import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تسجيل تكلفة معيارية ومراجعة الفرق وتاريخ السريان ثم إلغاء التحديث',
  'standard-cost-web',async ({page,origin,post,submit})=>{
    const start='2025-01-01',date='2025-01-02';
    await post('settings',{start,name:'مزرعة المقارنة'});
    const open=()=>page.goto(origin+'/stock/item-standard-cost?month=2025-01',{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const action=(key,id='')=>desk.locator('[data-action="stock-standard-'+key+'"][data-value="'+id+'"]').click();
    const form=page.locator('#dialog[open] form');
    const input=name=>form.locator('[name="'+name+'"]');
    const save=async()=>{
      const old=await desk.elementHandle();
      const body=await submit(form,'inventory/document');
      await page.waitForFunction(el=>!el.isConnected,old);
      await old.dispose();
      return body;
    };
    await open();
    await action('new');
    await input('item').selectOption('F01');
    await input('code').fill('FIRST');
    await input('date').fill(start);
    await input('rate').fill('5.25');
    const first=await save();
    assert.equal(first.kind,'stock-standard-cost');
    await post('event',{event:{type:'purchase',ref:'IN',item:'F01',location:'MAIN',qty:4,price:5,date,party:'المورد'}});
    await open();
    await action('new','F01');
    assert.equal(await input('rate').inputValue(),'5.25');
    await input('code').fill('NEXT');
    await input('date').fill('2025-01-03');
    await input('rate').fill('6.25');
    const next=await save();
    assert.equal(next.values.previous,'FIRST');
    await action('detail','NEXT');
    const details=page.locator('#dialog .stock-paper');
    assert.match(await details.innerText(),/FIRST/);
    assert.match(await details.innerText(),/25\.00/);
    await page.locator('#dialog [data-action=close-dialog]').first().click();
    await action('cancel','NEXT');
    await input('reason').fill('تصحيح');
    await save();
    assert.match(await desk.innerText(),/ملغاة/);
    assert.equal(await desk.locator('[data-action=stock-standard-cancel]').count(),0);
  });
