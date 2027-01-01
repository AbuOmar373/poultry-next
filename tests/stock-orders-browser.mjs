import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('شحن طردين إلى الخارج ببيانين جمركيين وتتبّع مستقل واسترداد ملصق واحد',
  'stock-orders-web',async({page,post,submit,origin})=>{
    const date='2025-01-01',month='?month=2025-01';
    await post('settings',{name:'مزرعة الوادي',start:date});
    // This server starts with no carrier connection in its environment.
    await post('inventory/carrier-settings',{action:'save',version:0,provider:'easypost',
      environment:'test',apiKey:'EZTK-order-fixture-only',
      from:{name:'Valley Farm',street1:'1 First Rd',city:'Los Angeles',state:'CA',zip:'90001',country:'US',phone:'+12135550100'}});
    const purchase={ref:'PO',date,type:'purchase',item:'F01',location:'MAIN',qty:10,price:2,party:'المورّد'};
    await post('event',{event:purchase});
    await post('event',{event:{...purchase,type:'sale',product:'item',ref:'SALE',qty:2,price:5,party:'العميل'}});
    await post('inventory/document',{kind:'stock-packing',code:'PK',version:0,values:{ref:'SALE',qty:2,packages:2}});
    const current=async()=>{
      const state=await (await page.request.get(origin+'/api/state'+month)).json();
      return state.stockRecords.find(r=>r.kind==='stock-shipment');
    };
    await page.goto(origin+'/stock/shipment'+month,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const action=key=>desk.locator('[data-action="stock-shipping-'+key+'"]').click();
    const form=key=>page.locator('#stock-shipping-'+key);
    const save=async key=>{
      const old=await desk.elementHandle();
      const body=await submit(form(key),key==='submit'?'inventory/document':'inventory/carrier');
      await page.waitForFunction(el=>!el.isConnected,old);
      await old.dispose();
      return body;
    };
    await action('submit');
    const create=form('submit');
    await create.locator('[name=externalBooking]').selectOption('yes');
    await create.locator('[name=destination]').fill('Toronto');
    await create.locator('.shipment-review summary').click();
    await create.locator('[name=pickupType]').selectOption('self');
    assert.equal(await create.locator('[name=pickupDate]').isVisible(),false);
    await create.locator('[name=shipmentType]').selectOption('goods');
    await create.locator('[name=incoterm]').selectOption('DAP');
    await create.locator('[name=pallets]').selectOption('yes');
    await create.locator('[name=contentDescription]').fill('Farm supplies');
    await create.locator('[name=target-PK]').check();
    await create.locator('[data-parcel-add]').click();
    const box=create.locator('[data-parcel-row]');
    for (const [key,value] of Object.entries({length:'25.4',width:'15',height:'12',weight:'2',count:'2'}))
      await box.locator('[data-measure='+key+']').fill(value);
    assert.match(await create.locator('[data-parcel-total]').innerText(),/4/);
    assert.equal((await save('submit')).values.parcels[0].count,2);
    assert.equal((await current()).totalWeight,4000);
    const initial=await current();
    assert.equal(initial.incoterm,'DAP');
    assert.equal(initial.valueOfGoods,1000);
    assert.equal(initial.pallets,true);

    await action('carrier-quote');
    const quote=form('carrier-quote'),parts=quote.locator('[data-parcel-row]');
    await quote.waitFor();
    assert.equal(await parts.count(),2);
    assert.equal(await quote.locator('[data-customs]:visible').count(),0);
    await quote.locator('[name=country]').selectOption('CA');
    assert.equal(await quote.locator('[data-customs-field=contentsType] option[value=documents]').count(),0);
    for (const [key,value] of Object.entries({name:'Maple Farm',phone:'+14165550100',street1:'1 King Street',
      city:'Toronto',state:'ON',zip:'M5H 1A1'})) await quote.locator('[name='+key+']').fill(value);
    for (let i=0;i<2;i++) {
      const row=parts.nth(i);
      const input=key=>row.locator('[data-customs-field='+key+']');
      await input('code').selectOption('F01');
      assert.equal(await input('qty').inputValue(),i?'1':'2');
      for (const [key,value] of Object.entries({description:'Sample goods',qty:'1',weight:'1.6',
          tariff:'123456',origin:'US',currency:'USD',value:'5',signer:'Test Sender'})) await input(key).fill(value);
      await input('certify').check();
      await input('description').fill('Example parcel '+(i+1));
      assert.equal(await input('certify').isChecked(),false);
      await input('certify').check();
    }
    const request=await save('carrier-quote');
    assert.equal(request.parcels[1].customs.items[0].weight,'1.6');
    const buy=form('carrier-buy');
    const review=buy.locator('.shipment-review');
    await review.locator('summary').click();
    assert.equal(await review.locator('.shipment-label').count(),2);
    assert.match(await review.innerText(),/5 USD/);
    await review.locator('summary').click();
    await buy.locator('[name=rateId]').check();
    await buy.locator('[name=confirm]').check();
    assert.match(await buy.innerText(),/42\.35 USD/);
    await save('carrier-buy');
    const {external}=await current();
    assert.equal(external.shipmentId,'order_boxes');
    assert.deepEqual(external.parcels.map(p=>p.tracking),['BOX-1','BOX-2']);
    await action('detail');
    const detail=page.locator('#dialog[open]');
    assert.equal(await detail.locator('.shipment-label').count(),2);
    for(const p of external.parcels) await detail.locator('a[href="'+p.labelUrl+'"]').waitFor();
    await detail.locator('[data-action=close-dialog]').first().click();
    await action('carrier-refund');
    const refund=form('carrier-refund');
    await refund.locator('[name=shipmentId]').selectOption('shp_p2');
    await refund.locator('[name=confirm]').check();
    assert.equal((await save('carrier-refund')).shipmentId,'shp_p2');
    const after=(await current()).external;
    assert.equal(after.status,'booked');
    assert.deepEqual(after.parcels.map(p=>p.status),['booked','refunded']);
    assert(after.parcels[0].labelUrl && !after.parcels[1].labelUrl);
    assert.equal(await desk.locator('[data-action=stock-shipping-cancel]').count(),0);
  },{mockShipping:'settings'});
