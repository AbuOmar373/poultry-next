import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('نص التحقق وتعبير الشرط ورسائل انتقال الموافقة على الهاتف','scripts-web',
  async({page,origin,post,submit})=>{
    const date='2025-03-01',path=origin+'/stock/approvals?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الواحة'});
    await page.setViewportSize({width:390,height:844});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-approvals');
    const form=page.locator('#dialog[open] form[id^="stock-approval-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    await desk.locator('[data-action="stock-approval-rule"]').first().click();
    await input('code').fill('RULE');
    await input('name').fill('مراجعة مشروطة');
    await input('branching').selectOption('yes');
    await form.locator('[data-workflow-panel] > details summary').click();
    await input('workflowValidate').fill('for row in doc.items:\n    if row.item_code == "F01" and row.qty > 5:\n        doc.priority = "Urgent"');
    await input('routeAction0').fill('قرار التدقيق');
    await input('routeSelf0').selectOption('yes');
    const scripts=form.locator('[data-workflow-route] details').first();
    await scripts.locator('summary').click();
    await input('routeExpression0').fill('doc.qty > 5 and "F01" in doc.item_codes');
    await input('routeScript0').fill('doc.review_note = "تم فحص المستند"\nfrappe.msgprint("نتيجة المراجعة " + doc.name)');
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    const {values}=await submit(form,'inventory/document');
    assert.match(values.workflow.validate,/Urgent/);
    assert.match(values.workflow.transitions[0].script,/frappe.msgprint/);
    await desk.getByText('مراجعة مشروطة',{exact:false}).first().waitFor();
    await post('inventory/document',{kind:'stock-request',code:'SCRIPT-MR',version:0,
      values:{action:'submit',date,purpose:'purchase',lines:[{location:'MAIN',item:'F01',qty:6}]}});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await desk.getByText(/الأولوية.*عاجلة/).first().waitFor();
    await desk.getByRole('link',{name:'SCRIPT-MR',exact:true}).click();
    await desk.getByRole('button',{name:/قرار التدقيق/}).click();
    await submit(form,'inventory/document');
    await desk.getByText('نتيجة المراجعة SCRIPT-MR',{exact:true}).waitFor();
    await desk.getByText(/تم فحص المستند/).first().waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  },{timeout:120000});
