import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تسجيل عرض لبند طلب واحد ومراجعة مكوّن قائمة مواد في تقرير البحث',
  'stock-supply-web',async({page,origin,post,submit})=>{
    const date='2025-01-01',query='?month=2025-01';
    await post('settings',{start:date,name:'المزرعة'});
    const state=await (await page.request.get(origin+'/api/state'+query)).json();
    const [a,b]=state.inventory.map(i=>i.code);
    await post('inventory/document',{kind:'stock-request',code:'MR1',version:0,values:{action:'submit',date,
      purpose:'purchase',lines:[a,b].map(item=>({item,location:'MAIN',qty:4}))}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const action=name=>desk.locator('[data-action=stock-supply-'+name+']').first().click();
    const field=k=>form.locator('[name="'+k+'"]');
    const open=path=>page.goto(origin+'/stock/'+path+query,{waitUntil:'domcontentloaded'});
    const save=async()=>{
      const old=await desk.elementHandle();
      await submit(form,'inventory/document');
      await page.waitForFunction(el=>!el.isConnected,old);
      await old.dispose();
    };
    await open('unquoted-requests');
    await action('quote');
    await field('supplier').fill('مورد محلي');
    await field('rate_0').fill('12.5');
    await save();
    assert.match(await desk.innerText(),/البنود بلا عرض · 1/);
    assert.match(await desk.innerText(),/مورد محلي/);
    await action('cancel');
    await field('reason').fill('تعديل');
    await save();
    assert.match(await desk.innerText(),/البنود بلا عرض · 2/);
    await open('bom-search');
    await action('bom');
    await field('code').fill('BOM1');
    await field('output').selectOption(a);
    await field('part_0').selectOption(b);
    await save();
    assert.match(await desk.innerText(),/BOM1/);
    await desk.locator('select[name=item]').selectOption(a);
    await desk.locator('#stock-filters button[type=submit]').click();
    await page.waitForURL(url=>url.searchParams.get('item')===a);
    assert.doesNotMatch(await desk.innerText(),/BOM1/);
  });
