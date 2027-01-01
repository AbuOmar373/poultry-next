import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('مراجعة ساعات الفريق والتصحيح وتصدير دفعة الرواتب وإعادة الإرسال بعد فشل محاكى',
  'payroll-web',async({page,origin,post,submit})=>{
    const date='2025-02-02',query='?month=2025-02';
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    await post('settings',{name:'مزرعة الواحة',start:'2025-02-01'});
    const initial=await state();
    assert.equal(initial.payroll.provider,'csv');
    const [raw,finished]=initial.inventory;
    const command=(kind,code,values,version=0)=>post('inventory/document',{kind:'stock-'+kind,code,version,values});
    await post('event',{event:{type:'open_stock',item:raw.code,location:'MAIN',qty:2,amount:20,date:'2025-02-01',ref:'OPEN'}});
    await command('bom','BOM',{action:'submit',date,item:finished.code,qty:1,lines:[{item:raw.code,qty:1}]});
    await command('work-order','WO',{action:'submit',date,bom:'BOM',source:'MAIN',target:'MAIN',qty:2,skipTransfer:true});
    await command('workstation','WS',{action:'save',name:'التجهيز',rate:12,capacity:1,days:[0,1,2,3,4,5,6],
      shifts:[{start:'08:00',end:'16:00'}]});
    await command('employee','A',{action:'save',name:'يوسف',department:'=1+2'});
    await command('employee','B',{action:'save',name:'زيد'});
    const plan={action:'submit',order:'WO',station:'WS',operation:'خلط',sequence:1,minutes:60,start:date+'T08:00'};
    await command('job-card','JC',{...plan,employeeCodes:['A','B']});
    await command('job-card','JC',{action:'log',start:plan.start,end:date+'T09:00',qty:2},1);
    await command('job-card','FIX',{...plan,operation:'تصحيح',correctiveFor:'JC',originalVersion:2,qty:1,minutes:30,
      start:date+'T09:00',employeeCode:'A',reason:'تفاوت الخلطة'});
    await command('job-card','FIX',{action:'log',start:date+'T09:00',end:date+'T09:30',qty:1},1);

    const desk=page.locator('.stock-workspace');
    const form=page.locator('#dialog[open] form');
    const button=op=>desk.locator('[data-action="stock-payroll-'+op+'"]');
    const endpoint='inventory/payroll';
    const open=async path=>{
      await page.goto(origin+'/stock/'+path,{waitUntil:'domcontentloaded'});
      await desk.waitFor();
    };
    await open('employee'+query+'&ref=A');
    await desk.locator('[data-action="stock-shop-employee"]').click();
    await form.locator('[name=payrollId]').fill('HR-007');
    assert.equal((await submit(form,'inventory/document')).values.payrollId,'HR-007');
    await desk.getByText('HR-007',{exact:true}).waitFor();
    await desk.locator('a[href*="/stock/payroll"][href*="employee=A"]').click();
    assert.equal(await desk.locator('#filter-employee').inputValue(),'A');
    const durations=await desk.locator('.panel').first().locator('tbody tr:first-child bdi').allTextContents();
    assert.deepEqual(durations.slice(0,3),['1:00','0:30','1:30']);
    await button('prepare').click();
    await form.locator('[name=code]').fill('PAY-A');
    assert.equal((await submit(form,endpoint)).employee,'A');
    await button('cancel').click();
    await form.locator('[name=reason]').fill('ضم الفريق');
    await submit(form,endpoint);
    await desk.getByText(/ضم الفريق/).waitFor();
    await open('payroll'+query);
    await button('prepare').click();
    await form.locator('[name=code]').fill('PAY-ALL');
    await submit(form,endpoint);
    await button('export').click();
    assert.equal(await button('send').count(),0);
    assert(!await form.evaluate(el=>el.checkValidity()));
    await form.locator('[name=confirm]').check();
    const [download]=await Promise.all([page.waitForEvent('download'),submit(form,endpoint)]);
    const content=await readFile(await download.path(),'utf8');
    assert.equal(content.trim().split('\r\n').length,4);
    assert(content.includes('"A","HR-007"'));
    assert(content.includes('"B","B"'));
    assert(content.includes('"\'=1+2"'));
    assert(content.includes('"30","1"'));
    const [again]=await Promise.all([page.waitForEvent('download'),button('download').click()]);
    assert.equal(await readFile(await again.path(),'utf8'),content);
    assert.equal(await button('cancel').count(),0);
    await open('payroll'+query);
    assert.equal(await button('prepare').count(),0);
    assert.equal(await desk.locator('a[href*="ref=PAY-ALL"]').count(),1);

    // Simulate a provider entirely in the browser. No outbound payroll request is made.
    const snapshot=await state();
    const source=snapshot.stockRecords.find(r=>r.kind==='stock-payroll' && r.code==='PAY-ALL');
    const payroll={provider:'erpnext',company:'Test Farm',environment:'test'};
    let remote={...source,...payroll,code:'REMOTE',status:'prepared',version:1,totalMinutes:90,
      lines:source.lines.filter(l=>l.employeeCode==='A')};
    const records=snapshot.stockRecords.filter(r=>r.kind!=='stock-payroll');
    await page.route('**/api/state?*',route=>route.fulfill({json:{...snapshot,payroll,mode:'live',stockRecords:[...records,remote]}}));
    const attempts=[];
    await page.route('**/api/inventory/payroll',route=>{
      attempts.push(route.request().postDataJSON());
      const ok=attempts.length===2;
      remote={...remote,status:ok?'sent':'failed',version:remote.version+2,receipts:ok?[{employeeCode:'A',ref:'TS-007'}]:[]};
      return route.fulfill({json:remote});
    });
    await page.setViewportSize({width:390,height:844});
    await open('payroll'+query+'&ref=REMOTE');
    await button('send').click();
    assert(!await form.evaluate(el=>el.checkValidity()));
    assert((await form.textContent()).includes('Test Farm'));
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await form.locator('[name=confirm]').check();
    await submit(form,endpoint);
    await desk.locator('.callout.warning').waitFor();
    assert.equal(await button('cancel').count(),0);
    assert.equal(await button('export').count(),0);
    await button('send').click();
    await form.locator('[name=confirm]').check();
    await submit(form,endpoint);
    await desk.getByText('TS-007',{exact:true}).waitFor();
    assert.deepEqual(attempts,[1,3].map(version=>({action:'send',code:'REMOTE',version,confirm:true})));
    assert.equal(await button('send').count(),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  },{timeout:180000});
