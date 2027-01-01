import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('إعداد مسار بموافقتين ومراجعة طلب مؤجل ثم ترحيله من الهاتف',
  'approvals-web',async({page,origin,post,submit})=>{
    const date='2025-03-01',query='?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الواحة'});
    const path=origin+'/stock/approvals'+query;
    const records=async()=>(await (await page.request.get(origin+'/api/state'+query)).json()).stockRecords;
    const desk=page.locator('.stock-approvals');
    const action=key=>desk.locator('[data-action="stock-approval-'+key+'"]').first();
    const form=page.locator('#dialog[open] form[id^="stock-approval-"]');
    const input=key=>form.locator('[name="'+key+'"]');
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await action('rule').click();
    await input('code').fill('RULE-MR');
    await input('name').fill('طلبات الشراء');
    await input('target').selectOption('stock-voucher');
    assert(await input('purpose').isVisible());
    await input('target').selectOption('stock-request');
    assert(await input('purpose').isHidden());
    await input('minQty').fill('2');
    await input('allowSelf').selectOption('yes');
    await input('stepName0').fill('مراجعة الكمية');
    await input('stepUser0').selectOption('owner');
    await form.locator('[data-add-step]').click();
    await input('stepName1').fill('الاعتماد المالي');
    const rule=await submit(form,'inventory/document');
    assert.equal(rule.kind,'stock-approval-rule');
    assert.equal(rule.values.steps[0].username,'owner');
    await desk.getByText('طلبات الشراء',{exact:false}).first().waitFor();
    await post('inventory/document',{kind:'stock-request',code:'MR-1',version:0,
      values:{action:'submit',date,purpose:'purchase',lines:[{location:'MAIN',item:'F01',qty:4}]}});
    assert(!(await records()).some(r=>r.code==='MR-1'));
    await page.setViewportSize({width:390,height:844});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await desk.getByRole('link',{name:'MR-1',exact:true}).click();
    await action('approve').click();
    await input('reason').fill('تمت مراجعة الكمية');
    await submit(form,'inventory/document');
    await desk.getByText('تمت مراجعة الكمية',{exact:true}).waitFor();
    assert(!(await records()).some(r=>r.code==='MR-1'));
    await action('approve').click();
    await submit(form,'inventory/document');
    await action('approve').waitFor({state:'hidden'});
    assert.equal((await records()).find(r=>r.code==='MR-1').status,'submitted');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });
