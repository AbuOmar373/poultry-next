import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('ربط الناقل من شاشة المزرعة واختباره وتعطيله مع حماية المفتاح المحفوظ',
  'stock-connect-web',async ({page,origin})=>{
    const name='stock-shipping-settings';
    const secret='EZTK-local-connection-test';
    const state=async()=>{
      const result=await (await page.request.get(origin+'/api/state')).json();
      assert(!JSON.stringify(result).includes(secret));
      return result;
    };
    const open=async view=>{
      await page.goto(origin+'/stock/'+view,{waitUntil:'domcontentloaded'});
      await page.locator('.stock-workspace [data-action="'+name+'"]').click();
      await form.waitFor();
    };
    const form=page.locator('#'+name);
    const key=form.locator('#shipping-api-key');
    const input=k=>form.locator('[name="'+k+'"]');
    async function send(action) {
      const desk=await page.locator('.stock-workspace').elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url()===origin+'/api/inventory/carrier-settings'),
        form.locator('button[type=submit][value="'+action+'"]').click(),
      ]);
      assert(response.ok(),response.status()+' '+await response.text());
      assert(!(await response.text()).includes(secret));
      if (action!=='test') {
        await form.waitFor({state:'hidden'});
        await page.waitForFunction(el=>!el.isConnected,desk);
      }
      await desk.dispose();
      const body=response.request().postDataJSON();
      assert.equal(body.action,action);
      return body;
    }
    assert.equal((await state()).shippingSettings.hasKey,false);
    await open('delivery-settings');
    assert(await input('autoTracking').isChecked());
    assert.equal(await key.getAttribute('type'),'password');
    assert(await key.evaluate(el=>el.required));
    assert.equal(await input('environment').inputValue(),'test');
    await key.fill(secret);
    await input('country').selectOption('US');
    assert(await input('state').evaluate(el=>el.required));
    await input('country').selectOption('SA');
    assert.equal(await input('state').evaluate(el=>el.required),false);
    for (const [k,v] of Object.entries({name:'Sender',phone:'+966500000000',city:'Riyadh',street1:'Main Street',
      email:'farm@example.test',street2:'12'})) await input(k).fill(v);
    const verification=await send('test');
    assert.equal(verification.from.country,'SA');
    await form.locator('[data-verification]').waitFor();
    assert.equal((await state()).shippingSettings.hasKey,false);
    const saved=await send('save');
    assert.equal(saved.apiKey,secret);
    assert.equal(saved.autoTracking,true);
    assert.equal((await state()).shippingConnection.autoTracking,true);
    const settings=(await state()).shippingSettings;
    assert(settings.enabled && settings.hasKey);
    assert.equal(settings.from.email,'farm@example.test');
    assert.equal(settings.from.street2,'12');

    await open('shipment');
    assert.equal(await key.inputValue(),'');
    assert(!(await page.content()).includes(secret));
    assert.equal(await key.evaluate(el=>el.required),false);
    await input('environment').selectOption('production');
    assert(await key.evaluate(el=>el.required));
    const sent=[];
    page.on('request',req=>{
      if (req.url().endsWith('/api/inventory/carrier-settings')) sent.push(req.postDataJSON().environment);
    });
    await key.fill('EZAK-local-unsubmitted');
    const confirmation=page.waitForEvent('dialog');
    const activate=form.locator('button[value=save]').click();
    await (await confirmation).dismiss();
    await activate;
    assert(!sent.includes('production'));
    await input('environment').selectOption('test');
    assert.equal(await key.inputValue(),'');
    assert.equal((await send('test')).apiKey,undefined);
    page.once('dialog',dialog=>dialog.accept());
    const disabled=await send('disable');
    assert.equal(disabled.apiKey,undefined);
    const off=await state();
    assert(!off.shippingConnection && !off.shippingSettings.enabled);
    assert.equal(off.shippingSettings.hasKey,true);

    await open('shipment');
    assert.equal(await form.locator('[value=disable]').count(),0);
    await input('city').fill('Jeddah');
    await input('autoTracking').uncheck();
    const updated=await send('save');
    assert.equal(updated.autoTracking,false);
    assert(!(await state()).shippingConnection.autoTracking);
    assert.equal(updated.apiKey,undefined);
    assert.equal((await state()).shippingConnection.from.city,'Jeddah');
  },{mockShipping:'settings'});
