import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('ربط موظفين بفترة عمل وجدولة تصحيح بعد عطلة وتحميل التكلفة دون تكرار الإنتاج',
  'operator-web',async({page,origin,post})=>{
    const date='2025-02-02',query='?month=2025-02';
    await post('settings',{name:'مزرعة الواحة',start:'2025-02-01'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,finished]=(await state()).inventory;
    const command=(kind,code,values,version=0)=>post('inventory/document',{kind:'stock-'+kind,code,version,values});
    await post('event',{event:{type:'open_stock',item:raw.code,location:'MAIN',qty:2,amount:20,date:'2025-02-01',ref:'OPEN'}});
    await command('bom','BOM',{action:'submit',date,item:finished.code,qty:1,lines:[{item:raw.code,qty:1}]});
    await command('work-order','WO',{action:'submit',date,bom:'BOM',source:'MAIN',target:'MAIN',qty:2,skipTransfer:true});
    await command('workstation','WS',{action:'save',name:'التجهيز',rate:12,capacity:1,days:[0,1,2,3,4,5,6],
      shifts:[{start:'08:00',end:'16:00'}]});
    await command('employee','B',{action:'save',name:'يوسف'});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form[id^="stock-shop-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    const action=op=>desk.locator('[data-action="stock-shop-'+op+'"]').first().click();
    const open=async path=>{
      await page.goto(origin+'/stock/'+path+query,{waitUntil:'domcontentloaded'});
      await desk.waitFor();
    };
    const save=async()=>{
      const old=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(el=>[...el.querySelectorAll(':invalid')].map(i=>i.name)),[]);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(node=>!node.isConnected,old);
      await old.dispose();
      return response.json();
    };
    await open('employee');
    await action('employee');
    await input('code').fill('A');
    await input('username').selectOption('owner');
    assert(await input('name').inputValue());
    await input('name').fill('أحمد');
    await input('department').fill('الإنتاج');
    await input('designation').fill('مسؤول التشغيل');
    await input('joiningDate').fill(date);
    await form.locator('[data-shop-add="holiday"]').click();
    await input('holiday0').fill(date);
    const employee=await save();
    assert.equal(employee.username,'owner');
    assert.deepEqual(employee.holidays,[date]);
    await open('job-card');
    await action('card');
    await input('code').fill('JC');
    await input('operation').fill('تجهيز العلف');
    await input('crew_A').check();
    await input('crew_B').check();
    await input('auto').selectOption('no');
    assert(!await input('start').evaluate(el=>el.validity.valid));
    await input('auto').selectOption('yes');
    const card=await save();
    assert.equal(card.start,'2025-02-03T08:00');
    assert.deepEqual(card.employeeCodes.slice().sort(),['A','B']);
    await action('log');
    assert.equal(await form.locator('[data-team] :checked').count(),2);
    const done=await save();
    assert.equal(done.actualMinutes,60);
    assert.equal(Number(done.actualCost),12);
    assert.equal(done.status,'completed');
    await page.setViewportSize({width:390,height:844});
    await action('corrective');
    await input('code').fill('FIX');
    await input('operation').fill('إعادة الخلط');
    await input('reason').fill('تفاوت الخلطة');
    await input('qty').fill('1');
    await input('rate').fill('30');
    await input('includeCost').selectOption('yes');
    await input('minutes').fill('30');
    await input('crew_B').uncheck();
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const repair=await save();
    assert.equal(repair.correctiveFor,'JC');
    assert.equal(repair.start,'2025-02-03T09:00');
    assert.deepEqual(repair.employeeCodes,['A']);
    await desk.locator('a.stock-text[href*="ref=FIX"]').first().click();
    await action('log');
    assert.equal((await save()).actualCost,'15');
    await desk.locator('a.stock-text[href*="/stock/employee"][href*="ref=A"]').first().click();
    assert.equal(await desk.locator('a.stock-text[href*="/stock/job-card"][href*="ref="]').count(),2);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await desk.locator('a[href*="/stock/job-card"][href*="employee=A"]').first().click();
    assert.equal(await desk.locator('#stock-filters [name=employee]').inputValue(),'A');
    await command('work-order','WO',{action:'receive',date:'2025-02-03',qty:2},1);
    const final=await state();
    const item=final.inventory.find(i=>i.code===finished.code);
    assert.equal(item.qty,2000);
    assert.equal(item.value,4700);
    const order=final.stockRecords.find(r=>r.kind==='stock-work-order');
    assert.equal(Number(order.operations[0].correctiveCost),15);
  },{timeout:180000});
