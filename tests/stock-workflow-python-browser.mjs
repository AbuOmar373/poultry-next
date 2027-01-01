import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('اختيار Python في بيئة معزولة وحفظ نصوصه وتنفيذها على الهاتف','python-stock-web',
  async({page,origin,post,submit})=>{
    const date='2025-03-01',path=origin+'/stock/approvals?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الوادي'});
    await page.setViewportSize({width:390,height:844});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-approvals');
    const form=page.locator('#dialog[open] form[id^="stock-approval-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    await desk.locator('[data-action="stock-approval-rule"]').first().click();
    await input('code').fill('PY');
    await input('name').fill('اعتماد احتياج الأعلاف');
    await input('branching').selectOption('yes');
    assert.equal(await input('workflowRuntime').inputValue(),'standard');
    assert.equal(await input('workflowValidate').getAttribute('maxlength'),'3000');
    await input('workflowRuntime').selectOption('python');
    assert.equal(await input('workflowValidate').getAttribute('maxlength'),'12000');
    await form.locator('[data-workflow-panel] > details summary').click();
    const source=`from math import ceil
def requested(rows):
    return sum(ceil(item.qty) for item in rows)
if requested(doc.items) >= 6:
    doc.priority = "Urgent"`;
    await input('workflowValidate').fill(source);
    await input('routeAction0').fill('تأكيد طلب العلف');
    await input('routeSelf0').selectOption('yes');
    const scripts=form.locator('[data-workflow-route] details').first();
    await scripts.locator('summary').click();
    await input('routeExpression0').fill('any(i.item_code == "F01" for i in doc.items)');
    await input('routeScript0').fill('doc.review_note = f"تدقيق {doc.name}"\nfrappe.msgprint(f"المراجع {frappe.session.user}")');
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    const {values}=await submit(form,'inventory/document');
    assert.equal(values.workflow.runtime,'python');
    assert.equal(values.workflow.validate,source);
    await desk.locator('[data-action="stock-approval-rule"][data-value="PY"]').click();
    assert.equal(await input('workflowRuntime').inputValue(),'python');
    assert.equal(await input('workflowValidate').inputValue(),source);
    await page.keyboard.press('Escape');
    await post('inventory/document',{kind:'stock-request',code:'MR-PY',version:0,
      values:{action:'submit',date,purpose:'purchase',lines:[{location:'MAIN',item:'F01',qty:'5.5'}]}});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await desk.getByText(/الأولوية.*عاجلة/).first().waitFor();
    await desk.getByRole('link',{name:'MR-PY',exact:true}).click();
    await desk.getByRole('button',{name:/تأكيد طلب العلف/}).click();
    await submit(form,'inventory/document');
    await desk.getByText('المراجع owner',{exact:true}).waitFor();
    await desk.getByText(/تدقيق MR-PY/).first().waitFor();
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  },{timeout:120000});
