import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تجميع نواقص النقل وحجز كمية من البند ثم إيقاف الطلب واستئنافه',
  'stock-allocations-web',async({page,origin,post,submit})=>{
    const date='2025-01-01',period='?month=2025-01';
    await post('settings',{start:date,name:'مزرعة الروضة'});
    await post('locations',{code:'SILO',name:'صومعة رقم 1'});
    await post('event',{event:{type:'open_stock',ref:'OPEN',date,item:'F01',location:'MAIN',qty:6,amount:50}});
    const open=view=>page.goto(origin+'/stock/'+view+period,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const button=name=>desk.locator('[data-action="stock-request-'+name+'"]').first();
    const form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    const save=async()=>{
      const before=await desk.elementHandle();
      const saved=await submit(form,'inventory/document');
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return saved.values;
    };
    await open('reorder');
    await button('rule').click();
    await field('code').fill('RESTOCK');
    await field('item').selectOption('F01');
    await field('location').selectOption('SILO');
    await field('source').selectOption('MAIN');
    await field('level').fill('5');
    await field('orderQty').fill('2');
    await save();
    await button('reorder').click();
    await field('code').fill('MR-01');
    assert(await field('rule-0').isChecked());
    assert.deepEqual((await save()).rules,[{code:'RESTOCK',version:1,qty:7}]);
    assert.equal(await button('reorder').count(),0);
    await open('pick-list');
    await button('allocate').click();
    await field('reservedQty').fill('4');
    await field('pickedQty').fill('5');
    assert(!(await form.evaluate(form=>form.checkValidity())));
    await field('pickedQty').fill('2');
    const allocated=await save();
    assert.equal(allocated.index,0);
    assert.equal(allocated.action,'allocate');
    await desk.getByText('MR-01',{exact:true}).first().click();
    assert.match(await desk.innerText(),/محجوز جزئيًا/);
    await button('post').click();
    assert.equal(await field('qty').inputValue(),'2');
    await page.locator('#dialog[open] [data-action=close-dialog]').first().click();
    page.once('dialog',d=>d.accept());
    await button('stop').click();
    await button('resume').waitFor();
    assert.equal(await button('post').count(),0);
    page.once('dialog',d=>d.accept());
    await button('resume').click();
    await button('reserve').waitFor();
    assert.equal(await button('release').count(),0);
  });

itemBrowserTest('حجز أرقام تسلسلية من دفعة واستبعادها من الطلب الآخر ونقل الكمية المنتقاة',
  'stock-serial-holds-web',async({page,origin,post,submit})=>{
    const date='2025-01-01';
    await post('settings',{name:'مزرعة الروضة',start:date});
    await post('locations',{code:'SILO',name:'صومعة رقم 1'});
    await page.goto(origin+'/items?code=F01&month=2025-01#details',{waitUntil:'domcontentloaded'});
    const card=page.locator('#item-form');
    await card.locator('[name=hasBatchNo]').check();
    await card.locator('[name=hasSerialNo]').check();
    const [saved]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/master'),
      card.locator('.item-heading [type=submit]').click(),
    ]);
    assert(saved.ok(),await saved.text());
    const item='F01',location='MAIN',batch='LOT';
    await post('inventory/document',{kind:'stock-batch',code:batch,version:0,values:{item,manufactured:date}});
    await post('event',{event:{type:'open_stock',ref:'OPEN',date,item,location,qty:3,amount:50,
      tracking:[{batch,serials:['A1','A2','A3']}]}});
    for (const code of ['MR-A','MR-B']) await post('inventory/document',{kind:'stock-request',code,version:0,
      values:{action:'submit',purpose:'transfer',date,lines:[{item,location,to:'SILO',qty:2}]}});
    const open=ref=>page.goto(origin+'/stock/material-request?month=2025-01&ref='+ref,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const form=page.locator('#dialog[open] form');
    const serials=form.locator('[data-track-serials]');
    async function allocate(ref,qty) {
      await open(ref);
      await desk.locator('[data-action=stock-request-allocate]').first().click();
      await form.locator('[name=reservedQty]').fill(qty);
      await form.locator('[data-track-suggest]').click();
      assert.equal(await form.locator('[data-track-batch]').inputValue(),batch);
    }
    await allocate('MR-A','2');
    assert.equal(await serials.inputValue(),'A1\nA2');
    await form.locator('[name=pickedQty]').fill('1');
    const result=await submit(form,'inventory/document');
    assert.equal(result.values.tracking[0].qty,'2');
    await allocate('MR-B','1');
    assert.equal(await serials.inputValue(),'A3');
    await submit(form,'inventory/document');
    await open('MR-A');
    await desk.getByText(/LOT.*A1.*A2/).first().waitFor();
    await desk.locator('[data-action=stock-request-post]').first().click();
    assert.equal(await serials.inputValue(),'A1');
    assert.equal(await form.locator('[data-track-qty]').inputValue(),'1');
    const {event}=await submit(form,'event');
    assert.equal(event.stockRequest.code,'MR-A');
    const state=await (await page.request.get(origin+'/api/state?month=2025-01')).json();
    const remaining=state.stockRecords.find(r=>r.kind==='stock-request' && r.code==='MR-A').lines[0];
    assert.deepEqual(remaining.tracking[0].serials,['A2']);
  });
