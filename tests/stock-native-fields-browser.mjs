import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('يحفظ المحرر الفعلي حقول نوع المستودع وطلب المواد وقيد النقل مع البنود المضافة على الهاتف',
  'native-forms',async({page,origin,post})=>{
    const date='2025-03-03',query='?month=2025-03';
    await post('settings',{start:'2025-03-01',name:'مزرعة الوادي'});
    await post('locations',{code:'DEST',name:'المستودع الثاني'});
    const data=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [first,second]=(await data()).inventory.slice(0,2);
    await post('event',{event:{date,type:'purchase',qty:10,ref:'TRADE',party:'مورد',location:'MAIN',item:first.code,price:10}});
    const definition=(code,items=[])=>post('inventory/document',{kind:'stock-custom-fields',version:0,code,
      values:{fields:[{fieldname:'custom_reference',label:'رمز الفحص',fieldtype:'Data',reqd:1}],items}});
    const fields=[{fieldname:'custom_line',label:'رمز البند',fieldtype:'Data',reqd:1}];
    await definition('stock-warehouse-type');
    await definition('stock-request',fields);
    await definition('stock-voucher',fields);
    await page.setViewportSize({width:390,height:844});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const open=path=>page.goto(origin+'/stock/'+path+query,{waitUntil:'domcontentloaded'});
    const action=name=>desk.locator('[data-action="stock-'+name+'"]').first().click();
    const input=name=>form.locator('[name="'+name+'"]');
    const line=index=>form.locator('[data-custom-item] input[name$="_custom_line"]').nth(index);
    const save=async(selector='button.primary[type=submit]')=>{
      const before=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(i=>i.name)),[]);
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inventory/document')),
        form.locator(selector).click()]);
      assert(response.ok(),await response.text());
      assert(!Object.keys(response.request().postDataJSON().values).some(k=>/^(cf_|ci_)/.test(k)));
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    };
    await open('warehouse-type');
    await action('warehouse-type-new');
    await input('code').fill('COLD');
    await input('name').fill('تبريد');
    await input('cf_custom_reference').fill('ROOM-7');
    assert.deepEqual((await save()).customFields,{custom_reference:'ROOM-7'});
    await action('warehouse-type-edit');
    assert.equal(await input('cf_custom_reference').inputValue(),'ROOM-7');
    await form.locator('[data-action=close-dialog]').click();
    await open('material-request');
    await action('request-new');
    await input('code').fill('MAT');
    await input('purpose').selectOption('purchase');
    await input('cf_custom_reference').fill('F-1');
    await form.locator('[data-action="stock-request-add"]').click();
    for (const [index,product] of [first,second].entries()) {
      await input('item'+index).selectOption(product.code);
      await input('qty'+index).fill('1');
      await input('location'+index).selectOption('MAIN');
      await line(index).fill('ROW-'+index);
    }
    const req=await save('button[value=draft]');
    assert.deepEqual(req.customFields.items,[{custom_line:'ROW-0'},{custom_line:'ROW-1'}]);
    await action('request-edit');
    assert.equal(await line(1).inputValue(),'ROW-1');
    await form.locator('[data-action=stock-request-remove]').first().click();
    assert.deepEqual((await save()).customFields.items,[{custom_line:'ROW-1'}]);
    await open('stock-entry');
    await action('voucher-edit');
    await input('code').fill('TRANSFER');
    await input('location').selectOption('MAIN');
    await input('to').selectOption('DEST');
    const scan=form.locator('[data-voucher-scan]');
    await scan.fill(first.code);
    await scan.press('Enter');
    await input('cf_custom_reference').fill('STK');
    await line(0).fill('L-1');
    const result=await save('[data-draft]');
    assert.equal(result.customFields.items[0].custom_line,'L-1');
    await action('voucher-edit');
    // Read the actual record back, independently of the create dialog.
    assert.equal((await data()).stockRecords.find(r=>r.code==='TRANSFER').customFields.custom_reference,'STK');
  });
