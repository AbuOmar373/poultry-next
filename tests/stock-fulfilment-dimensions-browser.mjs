import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('حفظ أبعاد الاستلام في المسودة وتتبّع التسليم والمرتجع حسب الرف',
  'fulfil-dim-web',async({page,origin,post})=>{
    await post('settings',{start:'2025-03-01',name:'مزرعة الرفوف'});
    await post('locations',{code:'QA',name:'مستودع المرفوضات'});
    await post('inventory/document',{kind:'stock-inventory-dimension',code:'RACK',version:0,
      values:{action:'save',name:'الرف',mandatory:true,validateNegative:true,
        options:[{code:'R1',name:'الرف الأخضر'},{code:'R2',name:'الرف الثاني'}]}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const open=async view=>{
      await page.goto(origin+'/stock/'+view+'?month=2025-03',{waitUntil:'domcontentloaded'});
      await desk.waitFor();
    };
    const field=name=>form.locator('[name="'+name+'"]');
    const action=(op,code='')=>desk.locator('[data-action="stock-fulfil-'+op+'"][data-value="'+code+'"]').first().click();
    async function save(draft=false) {
      const before=await desk.elementHandle();
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inventory/document')),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click()]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    }
    async function note(code,day,qty) {
      await action('edit');
      await field('code').fill(code);
      await field('date').fill('2025-03-'+day);
      await field('party').fill('مزارع النخيل');
      await field('item_0').selectOption('F01');
      await field('location_0').selectOption('MAIN');
      await field('qty_0').fill(qty);
      await field('price_0').fill('10');
      const tag=field('inventoryDimensions_0_0');
      assert.equal(await tag.evaluate(el=>el.required),false);
      await tag.selectOption('R1');
    }
    await open('purchase-receipt');
    await note('PR-DIM','02','5');
    await field('rejectedQty_0').fill('1');
    await field('rejectedLocation_0').selectOption('QA');
    const draft=await save(true);
    assert.deepEqual(draft.lines[0].inventoryDimensions,{RACK:'R1'});
    await action('edit','PR-DIM');
    assert.equal(await field('inventoryDimensions_0_0').inputValue(),'R1');
    const receipt=await save();
    assert.deepEqual(receipt.lines[0].inventoryDimensions,{RACK:'R1'});
    await action('view','PR-DIM');
    await page.locator('.stock-fulfil-paper').getByText(/الرف الأخضر/).first().waitFor();

    await page.setViewportSize({width:390,height:844});
    await open('delivery-note');
    await note('DN-DIM','03','2');
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.deepEqual((await save()).lines[0].inventoryDimensions,{RACK:'R1'});
    await action('return','DN-DIM');
    await form.getByText(/الرف الأخضر/).first().waitFor();
    await field('qty_0').fill('1');
    await save();
    await page.goto(origin+'/stock/dimension-valuation?month=2025-03&type=ledger&tag=R1',{waitUntil:'domcontentloaded'});
    await desk.locator('#stock-filters').waitFor();
    assert.equal(await desk.locator('tbody tr').count(),4);
    for (const [view,ref] of [['purchase-receipt','PR-DIM'],['delivery-note','DN-DIM']]) {
      const records=desk.locator('tbody tr').filter({has:page.locator('a[href*="/stock/'+view+'?"][href*="ref='+ref+'"]')});
      assert(await records.count()>0);
      assert.equal(await records.locator('[data-action=stock-inventory-dimension-assign]').count(),0);
    }
  },{timeout:135000});
