import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('رفض جزء من استلام المقاول وإرجاع الأرقام المرفوضة واستبدالها من الهاتف',
  'rejection-web',async({page,origin,post})=>{
    const date='2025-03-01',query='?month=2025-03';
    await post('settings',{name:'مزرعة الواحة',start:date});
    for (const code of ['DONE','VENDOR','REJECT']) await post('locations',{code,name:code});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,product]=(await state()).items;
    const item=product.code;
    await post('items',{...product,originalCode:item,hasSerialNo:true,hasBatchNo:true});
    const record=(kind,code,values,version=0)=>post('inventory/document',{kind,code,version,values});
    await post('event',{event:{type:'open_stock',date,item:raw.code,location:'MAIN',qty:3,amount:30,ref:'OPEN'}});
    await record('stock-batch','BATCH',{item,manufactured:date,expiry:'2025-12-31'});
    await record('stock-bom','BASE',{date,action:'submit',item,qty:1,lines:[{item:raw.code,qty:1}]});
    await record('stock-subcontract-order','ORDER',{date,action:'submit',supplier:'المصنع',rate:3,bom:'BASE',qty:3,
      source:'MAIN',target:'DONE',wip:'VENDOR'});
    await record('stock-subcontract-order','ORDER',{date,action:'transfer',qty:3},1);
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form[id^="stock-production-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    const action=key=>desk.locator('[data-action="stock-production-'+key+'"]');
    const save=async()=>{
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(el=>el.name)),[]);
      const before=await desk.elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    };
    const identify=async (n,serials)=>{
      const card=form.locator('[data-order-materials] > [data-index="'+n+'"]');
      await card.locator('[data-track-batch]').selectOption('BATCH');
      await card.locator('[data-track-serials]').fill(serials);
    };
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+'/stock/subcontracting-order'+query+'&ref=ORDER',{waitUntil:'domcontentloaded'});
    await action('receive').click();
    await input('date').fill(date);
    await input('rejectedQty').fill('2');
    await input('rejectedLocation').selectOption('REJECT');
    await input('rejectionReason').fill('تالف');
    await input('lossQty').fill('2');
    assert(!(await form.evaluate(f=>f.checkValidity())));
    await input('lossQty').fill('0');
    await identify(1,'FG1');
    await identify(2,'FG2 FG3');
    const first=await save();
    assert.deepEqual([first.produced,first.pendingRejected],['1','2']);
    await desk.getByText('تالف',{exact:true}).first().waitFor();
    for (const serial of ['FG2','FG3']) {
      await action('return-rejected').click();
      await input('date').fill(date);
      await input('qty').fill('1');
      await input('reason').fill('استبدال');
      assert.equal(await form.locator('[data-track-serials]').inputValue(),serial);
      const row=await save();
      assert.equal(row.operations.at(-1).action,'return-rejected');
    }
    assert.equal(await action('return-rejected').count(),0);
    await action('receive').click();
    await input('date').fill(date);
    assert.equal(await input('extra').getAttribute('placeholder'),'0');
    assert(await input('supplierBill').isDisabled());
    await identify(1,'FG2 FG3');
    const result=await save();
    assert.equal(result.status,'completed');
    assert.equal(result.operations.at(-1).extra,'0');
    assert.equal((await state()).inventory.find(i=>i.code===item).locations.DONE,3000);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });
