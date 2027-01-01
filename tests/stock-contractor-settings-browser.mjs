import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تعيين المقاول من تصنيف الصنف والبحث عنه وتحرير الإسناد من الهاتف',
  'contract-ui',async({page,origin,post,submit})=>{
    await post('settings',{start:'2025-03-01',name:'مزرعة الرياض'});
    await post('locations',{code:'SUB',name:'مستودع العهدة'});
    await post('inventory/document',{kind:'stock-warehouse',code:'REJECTED',version:0,
      values:{name:'المرفوضات',isRejected:true}});
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+'/stock/item?month=2025-03',{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const edit=()=>desk.locator('[data-action=stock-catalogue-item][data-value=F01]').click();
    const form=page.locator('#dialog[open] #stock-catalogue-item-form');
    const field=name=>form.locator('[name="'+name+'"]');
    const save=async()=>{
      const previous=await desk.elementHandle();
      const request=await submit(form,'inventory/document');
      await page.waitForFunction(el=>!el.isConnected,previous);
      await previous.dispose();
      return request.values.subcontract;
    };
    await edit();
    assert(await field('supplier').isHidden());
    await field('subcontract').selectOption('yes');
    assert(await field('supplier').isVisible());
    assert.equal(await field('warehouse').locator('option[value=REJECTED]').count(),0);
    assert(!await form.evaluate(el=>el.checkValidity()));
    await field('supplier').fill('مصنع الرياض');
    await field('warehouse').selectOption('SUB');
    await field('rate').fill('3.0125');
    await field('leadDays').fill('3');
    assert.deepEqual(await save(),{supplier:'مصنع الرياض',warehouse:'SUB',rate:'3.0125',leadDays:3,currency:'SAR'});
    const filter=desk.locator('#stock-catalogue-filters');
    await filter.locator('[name=status]').selectOption('subcontract');
    await filter.locator('[name=term]').fill('مصنع الرياض');
    await filter.locator('button[type=submit]').click();
    await page.waitForURL(/status=subcontract/);
    assert.equal(await desk.locator('tbody tr').count(),1);
    await desk.locator('tbody a[href*="/stock/subcontracting-order?item=F01"]').waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await edit();
    assert.equal(await field('subcontract').inputValue(),'yes');
    assert.equal(await field('leadDays').inputValue(),'3');
    assert.equal(await field('supplier').inputValue(),'مصنع الرياض');
    await field('subcontract').selectOption('no');
    assert(await field('rate').isDisabled());
    assert.equal(await save(),null);
    await desk.locator('[data-action=stock-catalogue-item][data-value=F01]').waitFor({state:'hidden'});
  });
