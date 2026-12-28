import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('التسوية من حساب بعملة أجنبية وتصفّح الأقدم ومطابقة حركة عكسية وفكها دون تغيير الدفتر',
  'br-wallet',async ({page,origin,post,submit})=>{
    const start='2025-01-01',day='2025-02-04';
    const state=async()=>await (await page.request.get(origin+'/api/state?mode=demo&month=2025-02&bankFrom=all')).json();
    await post('settings?mode=demo',{name:'Demo Farm',start});
    await post('event?mode=demo',{event:{type:'fx_account',ref:'111',currency:'KWD',precision:3,fxName:'Wallet',date:start}});
    const wallet={fxAccount:'111',currency:'KWD',precision:3};
    await post('accounting/bank-account?mode=demo',{action:'save',account:{ref:'BANK-KW',date:start,accountName:'Operating',
      bank:'Demo',isCompanyAccount:true,fxAccount:'111',isDefault:true,version:0}});
    await post('accounting/bank-statement?mode=demo',{...wallet,rows:[
      {date:start,reference:'OLD',amount:2},{date:day,reference:'REV',amount:-1501},
      {date:day,reference:'DEPOSIT',amount:2000}]});
    const initial=await state();
    const url=origin+'/accounts/bank-reconciliation?mode=demo&month=2025-02&desk=professional';
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.br-desk');
    const control=name=>page.locator('[data-action="acc-br-'+name+'"]');
    const select=desk.locator('[data-acc-filter=account]');
    assert.equal(await select.inputValue(),'fx:111');
    await desk.locator('.callout a[href*="bfFrom=2025-01-01"]').click();
    await desk.getByText('OLD',{exact:true}).waitFor();
    assert.equal(await desk.getByText('REV',{exact:true}).count(),0);
    await page.goBack();
    await control('pair').click();
    const pair=page.locator('#acc-br-pair');
    assert.equal(await pair.locator('[name=amount]').inputValue(),'1.501');
    await pair.locator('[name=amount]').fill('1.500');
    const body=await submit(pair,'accounting/bank-offset');
    assert.equal(body.fxAccount,'111');
    assert.equal(body.allocatedAmount,1500);
    await control('unpair').first().waitFor();
    const linked=await state();
    const remaining=(s,name)=>s.bankFeed.rows.find(r=>r.description===name).remainingAmount;
    assert.equal(remaining(linked,'REV'),1);
    assert.equal(remaining(linked,'DEPOSIT'),500);
    assert.deepEqual(linked.journal,initial.journal);
    await desk.locator('.bf-nav a[href*="bfView=history"]').click();
    await control('unpair').click();
    const undo=page.locator('#acc-br-unpair');
    await undo.locator('[name=reason]').fill('Review');
    await submit(undo,'accounting/bank-offset');
    await control('unpair').waitFor({state:'detached'});
    assert.equal((await state()).bankFeed.rows.find(r=>r.description==='REV').allocations,undefined);
    await select.selectOption('111');
    await page.waitForURL(u=>u.searchParams.get('account')==='111' && !u.searchParams.has('fxAccount'));
    await control('upload').click();
    const upload=page.locator('#acc-feed-statement');
    assert.equal(await upload.locator('[name=account]').inputValue(),'111');
    assert.equal(await upload.locator('details').first().evaluate(el=>el.open),true);
    for (const [name,value] of Object.entries({date0:day,reference0:'CASH-ROW',amount0:'2.01'}))
      await upload.locator('[name="'+name+'"]').fill(value);
    await submit(upload,'accounting/bank-statement');
    await page.waitForURL(u=>u.pathname==='/accounts/bank-reconciliation' && u.searchParams.get('bfView')==='match');
    await desk.getByText('CASH-ROW',{exact:true}).waitFor();
    await page.setViewportSize({width:375,height:812});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.equal(await desk.locator('td[data-label]').first().evaluate(el=>getComputedStyle(el.closest('tr')).display),'grid');
  });
