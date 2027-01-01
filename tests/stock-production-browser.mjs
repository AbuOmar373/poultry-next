import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تصنيع جزئي وإرجاع مواد التصنيع واستلام إنتاج متعاقد عليه وعكس أجرته',
  'production-web',async({page,origin,post})=>{
    const date='2025-02-01',query='?month=2025-02';
    await post('settings',{start:date,name:'مزرعة الواحة'});
    await post('locations',{code:'WIP',name:'تحت التشغيل'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,output,finished]=(await state()).inventory;
    await post('event',{event:{type:'open_stock',item:raw.code,location:'MAIN',qty:20,amount:200,date,ref:'OPEN'}});
    await post('inventory/document',{kind:'stock-bom',code:'BOM',version:0,
      values:{action:'submit',date,item:output.code,qty:1,lines:[{item:raw.code,qty:2}]}});

    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form[id^="stock-production-"]');
    const input=k=>form.locator('[name="'+k+'"]');
    const action=key=>desk.locator('[data-action="stock-production-'+key+'"]').first().click();
    const save=async(draft=false)=>{
      const before=await desk.elementHandle();
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inventory/document')),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click()]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    };
    const order=async(code,subcontract=false)=>{
      const view=subcontract?'subcontracting-order':'work-order';
      await page.goto(origin+'/stock/'+view+query,{waitUntil:'domcontentloaded'});
      await action('edit');
      await input('code').fill(code);
      await input('date').fill(date);
      await input('bom').selectOption('BOM');
      await input('qty').fill('3');
      await input('source').selectOption('MAIN');
      await input('target').selectOption('MAIN');
      await input('wip').selectOption('MAIN');
      assert(await input('wip').evaluate(el=>!el.validity.valid));
      await input('wip').selectOption('WIP');
      await input('reserve').selectOption('yes');
      if (subcontract) {
        await input('supplier').fill('مصنع الأعلاف');
        await input('rate').fill('2');
      } else {
        assert.equal((await save(true)).status,'draft');
        await desk.locator('[data-action=stock-production-edit][data-value="'+code+'"]').click();
        assert.equal(await input('qty').inputValue(),'3');
      }
      const record=await save();
      assert.equal(record.status,'submitted');
      assert.equal(record.reserve,true);
      assert.equal(Number(record.lines[0].qty),6);
      await desk.locator('a.stock-text').filter({hasText:code}).first().click();
      await action('transfer');
      assert.equal(await input('qty').inputValue(),'3');
      const transfer=await save();
      assert.equal(Number(transfer.lines[0].transferred),6);
      await action('receive');
      await input('qty').fill('1');
      if (subcontract) await input('supplierBill').fill('BILL-1');
      const receipt=await save();
      assert.equal(Number(receipt.produced),1);
      assert.equal(Number(receipt.lines[0].consumed),2);
      return receipt;
    };

    await order('WO-1');
    await action('return');
    assert.equal(await input('qty').inputValue(),'2');
    assert.equal(Number((await save()).lines[0].returned),4);
    await action('stop');
    assert.equal((await save()).status,'stopped');
    await action('resume');
    assert.equal((await save()).status,'in_progress');
    await action('close');
    assert.equal((await save()).status,'closed');
    assert.equal(await desk.locator('[data-action=stock-production-transfer]').count(),0);

    await page.setViewportSize({width:390,height:910});
    const receipt=await order('SCO-1',true);
    const fee=receipt.operations.at(-1);
    assert.equal(fee.supplierBill,'BILL-1');
    assert.equal(Number(fee.extra),2);
    assert(fee.expenseRef);
    assert(await desk.locator('[data-action=settle]').isVisible());
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await action('reverse');
    await input('reason').fill('تعديل الكمية المستلمة');
    const reversed=await save();
    assert.equal(Number(reversed.produced),0);
    assert(reversed.operations.at(-1).cancelled);
    assert.equal(await desk.locator('[data-action=settle]').count(),0);

    await post('inventory/document',{kind:'stock-bom',code:'FINAL',version:0,
      values:{action:'submit',date,item:finished.code,qty:1,lines:[{item:output.code,child:'BOM',qty:1}]}});
    await page.goto(origin+'/stock/work-order'+query,{waitUntil:'domcontentloaded'});
    await action('edit');
    await input('code').fill('DIRECT');
    await input('bom').selectOption('FINAL');
    await input('qty').fill('2');
    await input('source').selectOption('MAIN');
    await input('target').selectOption('MAIN');
    await input('skipTransfer').selectOption('yes');
    await input('multiLevel').selectOption('yes');
    assert(await input('wip').isHidden());
    assert((await form.locator('[data-order-preview]').innerText()).includes(raw.name));
    const direct=await save();
    assert.equal(direct.lines[0].item,raw.code);
    assert.equal(Number(direct.lines[0].qty),4);
    await desk.locator('a.stock-text').filter({hasText:'DIRECT'}).first().click();
    assert.equal(await desk.locator('[data-action=stock-production-transfer]').count(),0);
    await action('reserve');
    assert.equal((await save()).reserve,true);
    await action('release');
    assert.equal((await save()).reserve,false);
    await action('receive');
    const complete=await save();
    assert.equal(complete.status,'completed');
    assert.equal(Number(complete.lines[0].consumed),4);
  },{timeout:150000});
