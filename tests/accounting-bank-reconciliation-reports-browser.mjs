import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('كشف التسوية وملخص المطابقة حسب الدفتر وتاريخ القطع مع مقارنة الرصيد والتصدير',
  'bank-report-tabs',async({page,origin,post,submit})=>{
    const start='2025-01-01',first='2025-01-03',cutoff='2025-01-15',end='2025-01-31';
    await post('settings?mode=demo',{name:'مزرعة الاختبار',start});
    const add=event=>post('event?mode=demo',{event:{date:start,...event}});
    for (const ref of ['MAIN','ALT']) await add({type:'finance_book',ref,name:ref});
    await add({type:'capital',cashAccount:'111',ref:'DEPOSIT',amount:'100'});
    await add({type:'clearance',ref:'OPEN-CLEAR',date:first,cashAccount:'111',transactionRef:'DEPOSIT'});
    await add({type:'journal',ref:'BANK-REF',date:first,book:'MAIN',note:'إيداعان',
      lines:[{account:'111',debit:'5'},{account:'301',credit:'8'},{account:'111',debit:'3',book:'ALT'}]});
    await add({type:'clearance',ref:'LATER',date:end,cashAccount:'111',transactionRef:'BANK-REF',lineNo:1});

    const path=origin+'/accounts/bank-reconciliation?mode=demo&month=2025-01&desk=professional&account=111&bfView=';
    const desk=page.locator('.br-desk'),filters=desk.locator('#acc-br-filters');
    const field=name=>filters.locator('[name="'+name+'"]');
    const lines=desk.locator('tr').filter({hasText:'BANK-REF'});
    const summary=desk.locator('.br-balances');
    const download=async()=>{
      const [file]=await Promise.all([page.waitForEvent('download'),page.locator('[data-action=acc-export]').click()]);
      return Buffer.concat(await (await file.createReadStream()).toArray()).toString();
    };
    await page.goto(path+'reconciliation&bfFrom='+start+'&bfTo='+end,{waitUntil:'domcontentloaded'});
    await lines.first().waitFor();
    assert.equal(await lines.count(),1);
    assert.match(await lines.innerText(),/ALT/);
    if (!await field('brBook').isVisible()) await filters.locator('details summary').click();
    await field('brBook').selectOption('MAIN');
    await field('brInvoices').check();
    await field('bfFrom').fill(first);
    await field('bfTo').fill(cutoff);
    await filters.locator('[type=submit]').click();
    await lines.filter({hasText:'MAIN'}).waitFor();
    assert.equal(await lines.count(),1);
    assert.equal(new URL(page.url()).searchParams.get('brInvoices'),'1');
    const csv=await download();
    assert.match(csv,/MAIN/);
    assert.doesNotMatch(csv,/ALT/);
    await summary.locator('[data-action=acc-feed-balance]').click();
    const balance=page.locator('#acc-feed-balance');
    await balance.locator('[name=amount]').fill('100');
    const saved=await submit(balance,'accounting/bank-balance');
    assert.equal(saved.date,cutoff);
    assert.equal(saved.amount,10000);
    await summary.locator('[data-action=acc-feed-drop-balance]').waitFor();
    assert.equal(await summary.locator('.bad').count(),0);
    await desk.locator('table a[href*="bfView=invalid"]').click();
    await desk.getByText('لا توجد مطابقات بتواريخ غير صحيحة.',{exact:true}).waitFor();
    const params=new URL(page.url()).searchParams;
    assert.equal(params.get('brBook'),'MAIN');
    assert.equal(params.get('bfTo'),cutoff);
    await page.goto(path+'summary&bfFrom='+start+'&bfTo='+end,{waitUntil:'domcontentloaded'});
    await lines.nth(1).waitFor();
    await desk.locator('tr').filter({hasText:'DEPOSIT'}).getByText('OPEN-CLEAR',{exact:true}).waitFor();
    const totals=await download();
    assert.match(totals,/LATER/);
    assert.match(totals,/ALT/);
    await page.setViewportSize({width:375,height:812});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });
