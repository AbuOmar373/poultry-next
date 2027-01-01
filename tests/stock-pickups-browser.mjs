import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('عرض رسوم استلام الطرد وحجز موعد لدى الناقل ومزامنته وإلغاؤه مع إبقاء الملصق',
  'stock-pickups-ui',async ({page,origin,post,submit})=>{
    const date='2025-03-01', query='?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الشحن'});
    const purchase={date,type:'purchase',ref:'PUR',item:'F01',location:'MAIN',qty:2,party:'المورّد',price:10};
    await post('event',{event:purchase});
    await post('event',{event:{...purchase,type:'sale',ref:'SALE',party:'Recipient',product:'item',qty:1}});
    const setup=(kind,code,values)=>post('inventory/document',{kind,code,values,version:0});
    await setup('stock-packing','BOX',{ref:'SALE',qty:1,packages:1});
    await setup('stock-delivery-settings','settings',{carrier:'EasyPost',requireTracking:true});
    await setup('stock-shipment','SHP',{action:'submit',date,carrier:'EasyPost',externalBooking:true,destination:'San Francisco',refs:['BOX']});
    const shipment=async()=>{
      const state=await (await page.request.get(origin+'/api/state'+query)).json();
      return state.stockRecords.find(r=>r.kind==='stock-shipment');
    };
    const base={code:'SHP',provider:'easypost',environment:'test'};
    await post('inventory/carrier',{...base,version:(await shipment()).version,action:'quote',
      address:{name:'Recipient',street1:'2 Second Rd',city:'San Francisco',state:'CA',zip:'94103',phone:'+14155550100',country:'US'},
      parcel:{length:'25.4',width:'12.7',height:'15.24',weight:'1'}});
    await post('inventory/carrier',{...base,version:(await shipment()).version,action:'buy',rateId:'rate_ups',confirm:true});
    const label=(await shipment()).external.labelUrl;
    await page.goto(origin+'/stock/shipment'+query,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const button=key=>desk.locator('[data-action="stock-shipping-'+key+'"]');
    const operation=key=>page.locator('#stock-shipping-pickup-'+key);
    const send=async key=>{
      const before=await desk.elementHandle();
      const request=await submit(operation(key),'inventory/pickup');
      await page.waitForFunction(element=>!element.isConnected,before);
      await before.dispose();
      assert.equal(request.action,key);
      assert.equal(request.shipmentId,'shp_ui');
      assert.equal(request.environment,'test');
      return request;
    };
    await button('pickup-quote').click();
    const quote=operation('quote');
    assert.match(await quote.innerText(),/1 First Rd/);
    const window={pickupDate:new Date(Date.now()+2*86400000).toISOString().slice(0,10),pickupFrom:'09:00',
      pickupTo:'12:00',instructions:'Front desk'};
    await quote.locator('[name=timeZone]').selectOption('America/Los_Angeles');
    for (const [key,value] of Object.entries(window)) await quote.locator('[name="'+key+'"]').fill(value);
    await quote.locator('[name=isAccountAddress]').check();
    const request=await send('quote');
    assert.equal(request.timeZone,'America/Los_Angeles');
    assert.equal(request.isAccountAddress,true);
    for (const [key,value] of Object.entries(window)) assert.equal(request[key],value);
    const buy=operation('buy');
    await buy.waitFor();
    assert.match(await buy.innerText(),/4\.50 USD/);
    assert.match(await buy.innerText(),/7\.25 USD/);
    assert.match(await buy.innerText(),/America\/Los_Angeles/);
    assert.equal(await buy.evaluate(form=>form.checkValidity()),false);
    await buy.locator('[value=pickuprate_rush]').check();
    await buy.locator('[name=confirm]').check();
    await buy.locator('[value=pickuprate_standard]').check();
    assert.equal(await buy.locator('[name=confirm]').isChecked(),false);
    await buy.locator('[name=confirm]').check();
    const booking=await send('buy');
    assert.equal(booking.rateId,'pickuprate_standard');
    assert.equal(booking.confirm,true);
    const {pickup}=(await shipment()).external;
    assert.equal(pickup.status,'scheduled');
    assert.equal(pickup.confirmation,'UPS-CONF-2048');
    assert.equal(await button('carrier-refund').count(),0);
    assert.equal(await button('pickup-quote').count(),0);
    await button('detail').click();
    const details=page.locator('#dialog[open]');
    assert.match(await details.innerText(),/UPS-CONF-2048/);
    assert.match(await details.innerText(),/Front desk/);
    await details.locator('[data-action=close-dialog]').first().click();
    await button('pickup-sync').click();
    await send('sync');
    await button('pickup-cancel').click();
    const cancel=operation('cancel');
    assert.equal(await cancel.evaluate(form=>form.checkValidity()),false);
    await cancel.locator('[name=confirm]').check();
    assert.equal((await send('cancel')).confirm,true);
    const {external}=await shipment();
    assert.equal(external.pickup.status,'canceled');
    assert.equal(external.status,'booked');
    assert.equal(external.labelUrl,label);
    await button('pickup-quote').waitFor();
    await button('carrier-refund').waitFor();
  },{mockShipping:true});
