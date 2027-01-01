import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('مزامنة الشحنة من مؤقت الخادم دون إعادة تحميل الصفحة أو فقدان مسودة الربط',
  'stock-sync-ui',async ({page,origin,post})=>{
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
    await page.goto(origin+'/stock/shipment'+query,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    await desk.locator('[data-action=stock-shipping-settings]').click();
    const key=page.locator('#shipping-api-key');
    await key.fill('EZTK-local-draft-only');
    const draft=await key.elementHandle();
    // A second session buys the quoted label while an owner edits the connection.
    const changed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/state');
    await post('inventory/carrier',{...base,version:(await shipment()).version,action:'buy',rateId:'rate_ups',confirm:true});
    await changed;
    assert.equal(await draft.inputValue(),'EZTK-local-draft-only');
    assert(await draft.evaluate(el=>el.isConnected));
    await page.locator('#stock-shipping-settings [data-action=close-dialog]').click();
    await desk.locator('tbody tr').filter({hasText:'TRACK-1'}).waitFor();
    // The real one-minute Nest timer performs the first GET without a browser request.
    await desk.locator('tbody tr').filter({hasText:'جاهزة للشحن'}).waitFor({timeout:70000});
    await desk.locator('[data-action=stock-shipping-detail]').click();
    const detail=page.locator('#dialog[open]');
    await detail.locator('.shipment-history summary').click();
    assert.match(await detail.innerText(),/Oakland/);
    assert.match(await detail.innerText(),/آخر مزامنة تلقائية ناجحة/);
    const row=await shipment();
    assert.equal(row.external.trackingStatus,'pre_transit');
    assert(row.trackingSchedule.lastSuccess);
    assert(row.trackingSchedule.nextCheckAt);
    assert(!('lease' in row.trackingSchedule));
  },{mockShipping:'automatic',timeout:130000});
