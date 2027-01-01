import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('شحنة مستقلة من مورد إلى عميل مع اقتراح عناوين السجل وتثبيتها عند طلب عروض الناقل',
  'stock-parties-ui',async ({page,origin,post,submit})=>{
    const date='2025-01-05',query='?month=2025-01';
    await post('settings',{start:date,name:'مزرعة الشحن'});
    await post('event',{event:{date,type:'purchase',ref:'PO',item:'F01',location:'MAIN',qty:2,price:10,
      party:'Farm Supplier',contactName:'Supply Desk',contactPhone:'+966500000101',
      shippingAddress:'Supplier Street',shippingCity:'Riyadh',shippingCountry:'SA'}});
    await page.goto(origin+'/stock/shipment'+query,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const action=key=>desk.locator('[data-action="stock-shipping-'+key+'"]').click();
    await action('submit');
    const form=page.locator('#stock-shipping-submit');
    const field=key=>form.locator('[name="'+key+'"]');
    assert.equal(await field('shipmentSource').inputValue(),'standalone');
    await field('externalBooking').selectOption('yes');
    await field('shipmentType').selectOption('goods');
    await field('pickup-type').selectOption('supplier');
    await field('pickup-ref').selectOption('PO');
    assert.equal(await field('pickup-name').inputValue(),'Farm Supplier');
    assert.equal(await field('pickup-name').evaluate(el=>el.readOnly),true);
    assert.equal(await field('pickup-city').inputValue(),'Riyadh');
    assert.equal(await field('pickup-contact').inputValue(),'Supply Desk');
    assert.equal(await field('pickup-country').inputValue(),'SA');
    await field('delivery-type').selectOption('customer');
    await field('delivery-country').selectOption('SA');
    for (const [key,value] of Object.entries({name:'New Customer',contact:'Receiving Desk',
      phone:'+966500000102',email:'customer@example.test',street1:'Delivery Street',
      city:'Jeddah',lat:'21.4858',lng:'39.1925'})) await field('delivery-'+key).fill(value);
    await form.locator('[data-parcel-add]').click();
    for (const [key,value] of Object.entries({weight:'1',length:'25',width:'12',height:'15'}))
      await form.locator('[data-measure="'+key+'"]').fill(value);
    assert.equal(await form.evaluate(el=>el.checkValidity()),false);
    await field('declaredValue').fill('200.75');
    const request=await submit(form,'inventory/document');
    assert.equal(request.values.standalone,true);
    assert.deepEqual(request.values.refs,[]);
    assert.equal(request.values.pickupParty.ref,'PO');
    assert(!Object.hasOwn(request.values.pickupParty,'name'));
    assert.equal(request.values.destination,'Jeddah');
    assert(!Object.keys(request.values).some(k=>k.startsWith('delivery-') || k.startsWith('pickup-')));
    await action('detail');
    const details=page.locator('#dialog[open]');
    assert.match(await details.innerText(),/Receiving Desk/);
    assert.match(await details.innerText(),/Supply Desk/);
    assert.match(await details.innerText(),/21\.4858/);
    await details.locator('[data-action=close-dialog]').first().click();
    await action('carrier-quote');
    const quote=page.locator('#stock-shipping-carrier-quote');
    await quote.waitFor();
    assert.match(await quote.innerText(),/Supplier Street/);
    assert.equal(await quote.locator('[name=name]').inputValue(),'Receiving Desk');
    assert.equal(await quote.locator('[name=street1]').inputValue(),'Delivery Street');
    assert(await quote.locator('[name=city]').evaluate(el=>el.readOnly));
    assert.equal(await quote.locator('[name=country]').inputValue(),'SA');
    assert.equal(await quote.locator('[data-customs]:visible').count(),0);
  },{mockShipping:true});
