import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('مقارنة أسعار الشحن وطلب الملصق وتحديث التتبّع ثم الاسترداد دون الاتصال بالناقل',
  'stock-carriers-ui',async ({page,origin,post,submit})=>{
    const date='2025-03-01', query='?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الشحن'});
    const purchase={date,type:'purchase',ref:'PUR',item:'F01',location:'MAIN',qty:2,party:'المورّد',price:10};
    await post('event',{event:purchase});
    await post('event',{event:{...purchase,type:'sale',ref:'SALE',party:'Recipient',product:'item',qty:1}});
    const setup=(kind,code,values)=>post('inventory/document',{kind,code,values,version:0});
    await setup('stock-packing','BOX',{ref:'SALE',qty:1,packages:1});
    await setup('stock-delivery-settings','settings',{carrier:'EasyPost',requireTracking:true});
    const shipment=async()=>{
      const state=await (await page.request.get(origin+'/api/state'+query)).json();
      assert(!JSON.stringify(state).includes('EZTK-local-fixture-only'));
      return state.stockRecords.find(r=>r.kind==='stock-shipment');
    };
    await page.goto(origin+'/stock/shipment'+query,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const action=key=>desk.locator('[data-action="stock-shipping-'+key+'"]').click();
    const operation=key=>page.locator('#stock-shipping-carrier-'+key);
    const send=async key=>{
      const before=await desk.elementHandle();
      const request=await submit(operation(key),'inventory/carrier');
      await page.waitForFunction(element=>!element.isConnected,before);
      await before.dispose();
      return request;
    };
    await action('submit');
    const create=page.locator('#stock-shipping-submit');
    await create.locator('[name=externalBooking]').selectOption('yes');
    await create.locator('[name=destination]').fill('San Francisco');
    await create.locator('[name=target-BOX]').check();
    const command=await submit(create,'inventory/document');
    assert.equal(command.values.externalBooking,true);
    assert.equal(command.values.carrier,'EasyPost');
    await action('carrier-quote');
    const quote=operation('quote');
    for (const [key,value] of Object.entries({
      name:'Recipient',street1:'2 Second Rd',city:'San Francisco',state:'CA',zip:'94103',phone:'+14155550100',
      length:'25.4',width:'12.7',height:'15.24',weight:'1',
    })) await quote.locator('[name="'+key+'"]').fill(value);
    assert.equal((await send('quote')).address.country,'US');
    const buy=operation('buy');
    await buy.waitFor();
    assert.match(await buy.innerText(),/UPS/);
    assert.match(await buy.innerText(),/FedEx/);
    await buy.locator('[name=rateId][value=rate_other]').check();
    await buy.locator('[name=confirm]').check();
    await buy.locator('[name=rateId][value=rate_ups]').check();
    assert.equal(await buy.locator('[name=confirm]').isChecked(),false);
    await buy.locator('[name=confirm]').check();
    const booking=await send('buy');
    assert.equal(booking.confirm,true);
    assert.equal(booking.rateId,'rate_ups');
    const booked=await shipment();
    assert.equal(booked.external.status,'booked');
    assert.equal(booked.external.selected.amount,'10.99');
    assert.equal(booked.tracking,'TRACK-1');
    await action('detail');
    const details=page.locator('#dialog[open]');
    assert.match(await details.innerText(),/TRACK-1/);
    for (const link of [booked.external.labelUrl,booked.external.trackingUrl]) {
      assert(link);
      await details.locator('a[href="'+link+'"]').waitFor();
    }
    await details.locator('[data-action=close-dialog]').first().click();
    await action('carrier-sync');
    await send('sync');
    assert.equal((await shipment()).external.trackingStatus,'pre_transit');
    await action('detail');
    await details.locator('.shipment-history summary').click();
    assert.match(await details.innerText(),/2027-04-03 19:00 UTC/);
    assert.match(await details.innerText(),/Oakland · CA · US/);
    assert.match(await details.innerText(),/Label ready/);
    await details.locator('[data-action=close-dialog]').first().click();
    await action('carrier-refund');
    await operation('refund').locator('[name=confirm]').check();
    assert.equal((await send('refund')).confirm,true);
    const {external}=await shipment();
    assert.equal(external.status,'refunded');
    assert.equal(external.labelUrl,undefined);
    await desk.locator('[data-action=stock-shipping-carrier-quote]').waitFor();
    assert.equal(await desk.locator('[data-action=stock-shipping-carrier-refund]').count(),0);
  },{mockShipping:true});
