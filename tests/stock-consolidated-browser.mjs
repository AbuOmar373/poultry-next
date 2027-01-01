import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تجميع إشعارات المورد والعميل جزئيًا ثم إلغاء فاتورة مشتركة من الإشعار الثاني',
  'consolidated-web',async({page,origin,post})=>{
    const month='?month=2025-03',date='2025-03-01';
    await post('settings',{name:'مزرعة السهل',start:date});
    const desk=page.locator('.stock-workspace');
    const dialog=page.locator('#dialog[open]');
    const form=dialog.locator('form');
    const field=name=>form.locator('[name="'+name+'"]');
    const state=async()=>(await page.request.get(origin+'/api/state'+month)).json();
    const select=code=>desk.locator('[data-fulfil-select][value="'+code+'"]');
    const action=(name,value='')=>desk.locator('[data-action="stock-fulfil-'+name+'"][data-value="'+value+'"]').first().click();
    const seed=(kind,code,party,qty,price,day=date)=>post('inventory/document',{
      kind,code,version:0,values:{action:'submit',party,date:day,lines:[{item:'F01',location:'MAIN',qty,price}]}});
    const open=async view=>{
      await page.goto(origin+'/stock/'+view+month,{waitUntil:'domcontentloaded'});
      await desk.waitFor();
    };
    async function save() {
      const previous=await desk.elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/inventory/document'),
        form.locator('button.primary[type=submit]').click(),
      ]);
      if (!response.ok()) assert.fail(await response.text());
      await page.waitForFunction(old=>!old.isConnected,previous);
      await previous.dispose();
      return response.request().postDataJSON();
    }
    const purchase='stock-purchase-receipt',delivery='stock-delivery-note';
    await seed(purchase,'P1','شركة الأعلاف',5,10,'2025-03-05');
    await seed(purchase,'P2','شركة الأعلاف',4,5);
    await seed(purchase,'P3','مورد آخر',1,12);
    await open('purchase-receipt');
    assert.equal(await select('P3').count(),0);
    await select('P1').check();
    await select('P2').check();
    await action('consolidate');
    assert.deepEqual(await form.locator('.stock-fulfil-source').evaluateAll(elements=>
      elements.map(e=>e.firstChild.textContent)),['P1','P2']);
    assert.equal(await field('date').getAttribute('min'),'2025-03-05');
    await field('ref').fill('AP1');
    await field('qty_0').fill('2');
    await field('taxRate_0').fill('15');
    await field('supplierBill').fill('SUP-77');
    const purchaseBody=await save();
    assert.equal(purchaseBody.code,'P1');
    assert.equal(purchaseBody.values.additional[0].code,'P2');
    assert.equal(purchaseBody.values.additional[0].version,1);
    const posted=await state();
    assert.equal(posted.materialMoves.length,3);
    assert.equal(posted.invoices.length,1);
    assert.equal(posted.invoices[0].total,4300);
    await action('view','P2');
    assert.match(await dialog.innerText(),/SUP-77/);
    assert.match(await dialog.innerText(),/P1.*P2/);
    assert.match(await dialog.innerText(),/كامل الفاتورة/);
    await dialog.locator('[data-action="stock-fulfil-cancel-bill"]').click();
    assert.match(await form.locator('.stock-fulfil-hint').innerText(),/P2.*P1/);
    await field('reason').fill('تصحيح الكميات');
    const undone=await save();
    assert.equal(undone.code,'P2');
    assert.deepEqual(undone.values.additional,[{code:'P1',version:2}]);
    const restored=await state();
    assert.equal(restored.invoices.length,0);
    for (const id of ['P1','P2']) assert.equal(restored.stockRecords.find(n=>n.code===id).status,'unbilled');
    await seed(delivery,'D1','مزرعة الأمل',2,20,'2025-03-05');
    await seed(delivery,'D2','مزرعة الأمل',3,10);
    await page.setViewportSize({width:390,height:844});
    await open('delivery-note');
    await select('D1').check();
    await select('D2').check();
    await action('consolidate');
    assert.equal(await field('supplierBill').count(),0);
    await field('ref').fill('SI1');
    await field('qty_0').fill('1');
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await save();
    const done=await state();
    assert.equal(done.materialMoves.length,5);
    assert.equal(done.invoices[0].total,5000);
    assert.equal(done.stockRecords.find(n=>n.code==='D1').status,'partial');
    assert.equal(done.stockRecords.find(n=>n.code==='D2').status,'billed');
  },{timeout:145000});
