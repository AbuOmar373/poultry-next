import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('مزامنة Frappe من شاشة الهاتف تتطلب مراجعة الاستبدال وتحتفظ بسرية بيانات الربط','sync-ui',
  async({page,origin,post})=>{
    await post('settings',{name:'المزرعة',start:'2025-03-01'});
    await post('inventory/document',{kind:'stock-custom-fields',code:'stock-sales-order',version:0,
      values:{fields:[{fieldname:'custom_local',label:'الوصف المحلي',fieldtype:'Data'}]}});
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+'/stock/custom-fields?month=2025-03',{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace'),form=page.locator('#stock-frappe-settings');
    const open=action=>desk.locator('[data-action="stock-frappe-'+action+'"]').click();
    const field=name=>form.locator('[name="'+name+'"]');
    async function invoke(action,run) {
      const [r]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inventory/frappe-sync')),run()]);
      assert(r.ok(),await r.text());
      assert.equal(r.request().postDataJSON().action,action);
      assert.doesNotMatch(await r.text(),/private-secret|integration-key/);
    }
    await open('settings');
    await field('apiKey').fill('integration-key');
    await field('apiSecret').fill('private-secret');
    const selected=form.locator('[name=targets]:checked');
    assert.equal(await selected.count(),6);
    // Collect values before changing :checked, which changes the locator's
    // positions. Unselected catalogue entries need no browser action.
    const codes=await selected.evaluateAll(inputs=>inputs.map(input=>input.value));
    for (const code of codes)
      if (code!=='stock-sales-order') await form.locator('[name=targets][value="'+code+'"]').uncheck();
    const preview=()=>invoke('preview',()=>form.locator('[value=preview]').click());
    await preview();
    await field('replace').waitFor();
    assert.equal(await form.evaluate(f=>f.checkValidity()),false);
    await field('intervalMinutes').selectOption('30');
    assert.equal(await form.locator('[value=connect]').isVisible(),false);
    await preview();
    await field('replace').check();
    assert.match(await form.innerText(),/أمر بيع/);
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+2),await form.evaluate(f=>
      [...f.children].map(el=>[el.className,el.clientWidth,el.scrollWidth,f.clientWidth].join(' ')).join(', ')));
    // Simulate a concurrent edit at the server without posting any values.
    await page.route('**/api/inventory/frappe-sync',route=>route.fulfill({
      status:409,json:{error:'تغيّرت التخصيصات منذ المعاينة.'}
    }),{times:1});
    await form.locator('[value=connect]').click();
    await form.locator('[value=preview]').waitFor();
    assert.equal(await field('replace').count(),0);
    await preview();
    await field('replace').check();
    await invoke('connect',()=>form.locator('[value=connect]').click());
    await form.waitFor({state:'hidden'});
    await desk.getByText('شهادة الجودة',{exact:true}).first().waitFor();
    assert.doesNotMatch(await desk.innerText(),/الوصف المحلي|private-secret|integration-key/);
    await open('settings');
    assert.equal(await field('apiKey').inputValue(),'');
    assert.equal(await field('apiSecret').inputValue(),'');
    await form.locator('[data-action=close-dialog]').click();
    await invoke('sync',()=>open('sync'));
    await desk.locator('.frappe-report').getByText(/دون تغيير/).waitFor();
    await invoke('disable',()=>open('disable'));
    await desk.locator('[data-action=stock-frappe-disable]').waitFor({state:'hidden'});
    await invoke('disconnect',async()=>{
      await open('disconnect');
      await page.locator('#action-confirm [data-confirm]').click();
    });
    await desk.locator('[data-action=stock-frappe-disconnect]').waitFor({state:'hidden'});
    assert.match(await desk.innerText(),/شهادة الجودة/);
  },{mockFrappe:true});
