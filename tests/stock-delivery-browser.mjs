import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تحسين مسار رحلة ومعاينة إشعار وصول منفصل وإرساله إلى بريد الاختبار',
  'stock-route-ui',async ({page,origin,post,submit,mailbox})=>{
    const date='2025-03-01', query='?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الوادي'});
    const setup=(kind,code,values)=>post('inventory/document',{kind,code,values,version:0});
    const from={type:'supplier',name:'Farm',phone:'+966500000000',street1:'Farm Road',city:'Riyadh',country:'SA'};
    for (const [code,lat] of [['FAR',24.95],['NEAR',24.71],['MID',24.80]]) {
      await setup('stock-shipment',code,{action:'submit',date,standalone:true,shipmentType:'documents',carrier:'Local',
        pickupParty:from,deliveryParty:{...from,type:'customer',name:'Client '+code,lat,lng:46.7,
          ...(code!=='MID' && {email:code.toLowerCase()+'@example.test'})},
        parcels:[{count:1,length:20,width:15,height:1,weight:0.5}]});
    }
    const state=async()=> (await (await page.request.get(origin+'/api/state'+query)).json()).stockRecords;
    const trip=async()=> (await state()).find(r=>r.kind==='stock-trip');
    const open=view=>page.goto(origin+'/stock/'+view+query,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const action=key=>desk.locator('[data-action="stock-shipping-'+key+'"]').click();
    const form=page.locator('#dialog[open] form');
    const input=name=>form.locator('[name="'+name+'"]');
    const save=async (path='inventory/document')=>{
      const old=await desk.elementHandle();
      const data=await submit(form,path);
      await page.waitForFunction(el=>!el.isConnected,old);
      await old.dispose();
      return data;
    };
    await open('delivery-settings');
    await desk.locator('[data-action=stock-setup-delivery-settings]').click();
    for (const [name,value] of Object.entries({speed:'45',originLat:'24.7',originLng:'46.7',stopDelay:'5'}))
      await input(name).fill(value);
    await form.locator('.stock-mail-settings summary').click();
    assert(!(await input('autoNotify').isChecked()));
    assert(!(await input('attachDeliveryNote').isChecked()));
    await input('attachDeliveryNote').check();
    await input('noticeSubject').fill('Trip {trip} · {shipment}');
    await input('noticeBody').fill('Hello {customer} · {arrival} · {driver} · {vehicle}');
    await save();
    await open('delivery-trip');
    await action('submit');
    for (const [name,value] of Object.entries({code:'ROUTE',driver:'Driver A',vehicle:'ABC123',driverPhone:'+966500000000',
      'target-FAR':'1','target-NEAR':'2','target-MID':'3'})) await input(name).fill(value);
    await save();
    await action('route');
    assert.equal(await input('originLat').inputValue(),'24.7');
    assert.equal(await input('lat-1').inputValue(),'24.71');
    assert.equal(await input('speed').inputValue(),'45');
    await input('returnHome').uncheck();
    await input('optimize').check();
    await form.locator('[data-route-preview]').click();
    const preview=form.locator('[data-route-result]');
    await preview.locator('.stock-route').waitFor();
    assert.match(await preview.innerText(),/NEAR/);
    assert.match(await preview.innerText(),/FAR/);
    assert.deepEqual((await preview.locator('svg text').allTextContents()).sort(),['0','1','2','3']);
    const viewport=page.viewportSize();
    await page.setViewportSize({width:390,height:850});
    assert(await preview.locator('.table-wrap').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert(await preview.locator('tbody tr:first-child td:last-child').isVisible());
    await page.setViewportSize(viewport);
    assert.equal((await trip()).route,undefined);
    await save('inventory/route');
    const plan=await trip();
    assert.deepEqual(plan.refs,['NEAR','MID','FAR']);
    assert(plan.route.distance<plan.route.originalDistance);
    await action('dispatch');
    await save();
    assert.equal(await desk.locator('[data-action=stock-shipping-route]').count(),0);
    await action('notifications');
    const cards=form.locator('.stock-mail-item');
    await cards.first().waitFor();
    assert.equal(await cards.count(),3);
    assert.equal(await cards.locator('details').count(),0);
    assert.match(await cards.first().innerText(),/Client NEAR/);
    assert.match(await cards.first().innerText(),/Driver A/);
    assert.match(await cards.first().innerText(),/08:0/);
    assert(!(await cards.first().innerText()).includes('far@example.test'));
    await cards.nth(1).locator('input[type=email]').fill('mid@example.test');
    page.once('dialog',d=>d.accept());
    await cards.nth(1).locator('[data-notice-shipment=MID]').click();
    await cards.nth(1).locator('input[type=checkbox]').waitFor();
    assert.equal(mailbox.length,0);
    assert.match(await cards.nth(1).innerText(),/mid@example.test/);
    assert(await input('confirm').isDisabled());
    await input('recipient').first().check();
    await input('confirm').check();
    await input('recipient').last().check();
    assert(!(await input('confirm').isChecked()));
    await input('recipient').last().uncheck();
    await input('confirm').check();
    const sent=await save('inventory/notifications');
    assert.equal(sent.recipients.length,1);
    // Observe the actual server timer, never an external relay.
    const until=Date.now()+40000;
    while (Date.now()<until && (await trip()).notices?.[0]?.status!=='sent')
      await new Promise(resolve=>setTimeout(resolve,350));
    assert.equal((await trip()).notices[0].status,'sent');
    assert.deepEqual(mailbox.map(m=>m.recipient),['near@example.test']);
    assert.match(mailbox[0].text,/Hello Client NEAR/);
    assert.equal(mailbox[0].pdf,undefined);
    await action('detail');
    assert.match(await page.locator('#dialog[open]').innerText(),/near@example.test/);
  },{mockMailbox:true,timeout:115000});
