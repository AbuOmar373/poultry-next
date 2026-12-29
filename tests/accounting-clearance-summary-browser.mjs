import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('ملخص المطابقة يعرض صافي السند وتاريخ اكتماله اللاحق ويفصل بنود القيد والمحفظة',
  'clearance-summary',async({page,origin,post})=>{
    const start='2025-01-01',paid='2025-01-12',posting='2025-02-07',later='2025-03-05';
    await post('settings?mode=demo',{name:'مزرعة النخيل',start});
    const add=event=>post('event?mode=demo',{event:{date:start,...event}});
    await add({type:'open_cash',ref:'OPENING',amount:'1000'});
    const party='مورد الأعلاف';
    const entries=[{invoice:'BILL-A',amount:'70'},{invoice:'BILL-B',amount:'30'}];
    for (const {invoice,amount} of entries) await add({type:'open_due',ref:invoice,direction:'ap',party,amount});
    await post('accounting/payment-entry?mode=demo',{action:'submit',version:0,event:{
      type:'pay',date:paid,ref:'PAY-NET',cashAccount:'111',amount:'100',withholdingRate:'10',
      party,entries,referenceNo:'00042',referenceDate:paid}});
    await add({type:'clearance',ref:'FIRST',date:paid,cashAccount:'111',transactionRef:'PAY-NET'});
    await add({type:'journal',ref:'PAIR',date:posting,note:'إيداعان',lines:[
      {account:'111',debit:'4.12'},{account:'213',credit:'6.13'},{account:'111',debit:'2.01'}]});
    await add({type:'clearance',ref:'PART',date:posting,cashAccount:'111',transactionRef:'PAIR',lineNo:3,allocatedAmount:100});
    await add({type:'fx_account',ref:'111',currency:'KWD',precision:3,fxName:'حساب الدينار'});
    await add({type:'fx_rate',ref:'RATE',currency:'KWD',fxRate:'12',purpose:'market'});
    await add({type:'fx_buy',ref:'BUY-KWD',date:'2025-02-10',cashAccount:'111',fxAccount:'111',rateRef:'RATE',units:'2.125'});
    await add({type:'clearance',ref:'FINAL',date:later,cashAccount:'111',transactionRef:'PAY-NET-2'});
    await add({type:'capital',ref:'LATER-DEPOSIT',date:later,cashAccount:'111',amount:'75'});

    const path=origin+'/accounts/bank-clearance-summary?mode=demo&month=2025-02&desk=professional';
    const desk=page.locator('.bc-desk'),form=desk.locator('#acc-bc-filters');
    const field=name=>form.locator('[name="'+name+'"]');
    const apply=async(key,value)=>{
      await form.locator('[type=submit]').click();
      await page.waitForURL(url=>url.searchParams.get(key)===value);
    };
    const rows=desk.locator('.bc-entries tbody tr');
    const pair=rows.filter({hasText:'PAIR'});
    const payment=rows.filter({hasText:'PAY-NET'});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await payment.waitFor();
    assert.equal(await field('bankAccount').inputValue(),'111');
    assert.equal(await field('bfFrom').inputValue(),start);
    assert.equal(await field('bfTo').inputValue(),'2025-02-28');
    assert.equal(await pair.count(),2);
    assert.equal(await rows.count(),4);
    assert.equal(await rows.filter({hasText:/OPENING|LATER-DEPOSIT/}).count(),0);
    const cells=payment.locator('td');
    assert.match(await cells.nth(2).innerText(),/2025-01-12/);
    assert.match(await cells.nth(3).innerText(),/00042/);
    assert.match(await cells.nth(4).innerText(),/2025-03-05/);
    assert.match(await cells.nth(5).innerText(),/مورد الأعلاف/);
    assert.match(await cells.nth(6).innerText(),/[-−]90\.00/);
    await payment.locator('[data-action=acc-banking-receipt]').click();
    const receipt=page.locator('#dialog[open] .si-print');
    assert.match(await receipt.innerText(),/BILL-A/);
    assert.match(await receipt.innerText(),/BILL-B/);
    await page.locator('#dialog[open] .dialog-head [data-action=close-dialog]').click();
    await payment.locator('summary').click();
    assert.match(await payment.locator('.bc-parts').innerText(),/FINAL/);
    await payment.locator('summary').click();
    await pair.first().locator('[data-action=detail][data-value=PAIR]').first().click();
    await page.locator('#dialog[open] .dialog-head [data-action=close-dialog]').click();

    if (!await field('bfState').isVisible()) await form.locator('details summary').click();
    await field('bfState').selectOption('partial');
    await apply('bfState','partial');
    await page.reload({waitUntil:'domcontentloaded'});
    await pair.waitFor();
    assert.equal(await rows.count(),1);
    assert.match(await pair.locator('td').nth(6).innerText(),/2\.01/);
    await field('bfFrom').fill(paid);
    await field('bfTo').fill(paid);
    if (!await field('bfState').isVisible()) await form.locator('details summary').click();
    await field('bfState').selectOption('cleared');
    await apply('bfState','cleared');
    await payment.waitFor();
    assert.equal(await rows.count(),1);
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-action=acc-export]').click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert.match(csv,/تاريخ الترحيل.*رقم الشيك أو المرجع.*تاريخ المطابقة.*الحساب المقابل.*المبلغ/);
    assert.match(csv,/PAY-NET.*2025-01-12.*00042.*2025-03-05.*"-90(?:\.00)?"/);
    assert.doesNotMatch(csv,/PAIR|BUY-KWD|LATER-DEPOSIT|undefined|NaN/);

    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await field('bankAccount').selectOption('fx:111');
    await field('bfFrom').fill('2025-02-01');
    await field('bfTo').fill('2025-02-28');
    if (!await field('bfState').isVisible()) await form.locator('details summary').click();
    await field('bfState').selectOption('');
    await apply('fxAccount','111');
    assert.equal(new URL(page.url()).searchParams.has('account'),false);
    await rows.filter({hasText:'BUY-KWD'}).waitFor();
    assert.equal(await rows.count(),1);
    assert.match(await rows.locator('td').nth(6).innerText(),/2\.125/);
    assert.match(await desk.innerText(),/KWD/);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await desk.locator('a[href*="bcView=month"]').click();
    await desk.getByText('الرصيد المتوقع في كشف البنك',{exact:true}).first().waitFor({state:'attached'});
    await desk.locator('a[href*="bcView=entries"]').first().click();
    await form.waitFor();
    assert.doesNotMatch(await desk.innerText(),/undefined|NaN|Infinity/);
  });
