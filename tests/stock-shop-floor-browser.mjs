import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('جدولة محطات التشغيل وبطاقات العمل والعطلات وفترات التنفيذ والمسارات المتسلسلة',
  'shop-floor-web',async({page,origin,post})=>{
    const date='2025-02-02',query='?month=2025-02';
    await post('settings',{name:'مزرعة الواحة',start:'2025-02-01'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,finished]=(await state()).inventory;
    await post('inventory/document',{kind:'stock-bom',code:'BOM',version:0,
      values:{action:'submit',date,item:finished.code,qty:1,lines:[{item:raw.code,qty:1}]}});
    for (const code of ['WO1','WO2']) await post('inventory/document',{kind:'stock-work-order',code,version:0,
      values:{action:'submit',date,bom:'BOM',source:'MAIN',target:'MAIN',qty:2,skipTransfer:true}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form[id^="stock-shop-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    const action=op=>desk.locator('[data-action="stock-shop-'+op+'"]').first().click();
    const open=async path=>{
      await page.goto(origin+'/stock/'+path+query,{waitUntil:'domcontentloaded'});
      await desk.waitFor();
    };
    const save=async()=>{
      const old=await desk.elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(node=>!node.isConnected,old);
      await old.dispose();
      return response.json();
    };
    await open('workstation');
    await action('station');
    await input('code').fill('WS1');
    await input('name').fill('التجهيز');
    await input('rate').fill('6');
    await input('end0').fill('09:00');
    await form.locator('[data-shop-add="shift"]').click();
    await input('start1').fill('10:00');
    await input('end1').fill('12:00');
    await form.locator('[data-shop-add="holiday"]').click();
    await input('holiday0').fill('2025-02-03');
    const station=await save();
    assert.equal(station.shifts.length,2);
    assert.deepEqual(station.holidays,['2025-02-03']);

    await open('job-card');
    await action('card');
    await input('code').fill('JC1');
    await input('order').selectOption('WO1');
    await input('operation').fill('تجهيز العلف');
    await input('employee').fill('محمد');
    await input('start').fill(date+'T08:30');
    await input('auto').selectOption('no');
    assert(!await input('start').evaluate(el=>el.validity.valid));
    await input('auto').selectOption('yes');
    assert.equal(await form.locator('.shop-preview tbody tr').count(),2);
    const card=await save();
    assert.equal(card.end,date+'T10:30');
    assert.equal(Number(card.plannedCost),6);
    await desk.locator('a.stock-text').filter({hasText:'JC1'}).first().click();
    await action('start');
    await input('start').fill(date+'T08:30');
    assert.equal((await save()).status,'in_progress');
    await action('pause');
    await input('end').fill(date+'T09:00');
    await input('qty').fill('1');
    assert.equal((await save()).status,'on_hold');
    await action('resume');
    await input('start').fill(date+'T10:00');
    await save();
    await action('complete');
    assert.equal(await input('qty').inputValue(),'1');
    await input('end').fill(date+'T10:30');
    const done=await save();
    assert.equal(done.status,'completed');
    assert.equal(done.actualMinutes,60);
    assert.equal(Number(done.actualCost),6);
    await action('undo');
    await input('reason').fill('تصحيح فترة التشغيل');
    assert.equal((await save()).status,'on_hold');
    await action('log');
    await input('start').fill(date+'T10:00');
    await input('end').fill(date+'T10:20');
    const corrected=await save();
    assert.equal(corrected.actualMinutes,50);
    assert.equal(Number(corrected.actualCost),5);
    await desk.locator('a[href*="/stock/workstation"]').first().click();
    assert.equal(await desk.locator('.shop-timeline .planned').count(),2);
    assert.equal(await desk.locator('.shop-timeline .actual').count(),2);
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await open('job-card');
    await action('route');
    await input('code').fill('RT');
    await input('name').fill('تجهيز وتعبئة');
    await input('operation0').fill('التجهيز');
    await form.locator('[data-shop-op]').click();
    await input('operation1').fill('التعبئة');
    assert.equal(await input('sequence1').inputValue(),'2');
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.equal((await save()).operations.length,2);
    await action('route-plan');
    assert.equal(await input('order').inputValue(),'WO2');
    await input('start').fill('2025-02-03T08:00');
    await input('prefix').fill('JOB');
    assert.equal(await form.locator('.shop-preview tbody tr').count(),2);
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const result=await save();
    assert.deepEqual(result.runs[0].cards,['JOB-001','JOB-002']);
    assert.equal(result.runs[0].start,'2025-02-04T08:00');
    assert.equal(result.runs[0].end,'2025-02-04T11:00');
    const created=(await state()).stockRecords.filter(r=>r.kind==='stock-job-card' && r.routing==='RT');
    assert.equal(created.length,2);
    assert.equal(await desk.locator('[data-action=stock-shop-route-plan]').count(),0);
  },{timeout:150000});
