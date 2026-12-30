import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('يُنشئ كشف البنك قيدًا موزعًا وسندًا بمتبقٍ مقدم وتحويلًا مع رسوم ويربطها بالحركات',
  'bank-entry',async ({page,origin,post,submit})=>{
    const start='2025-01-01',date='2025-01-10';
    await post('settings?mode=demo',{start,name:'مزرعة الاختبار'});
    await post('master?mode=demo',{kind:'account',value:{code:'119',group:'asset',cash:true,name:'البنك الآخر'}});
    for (const event of [
      {type:'capital',ref:'CAP',date:start,amount:'500',cashAccount:'111'},
      {type:'open_due',ref:'AP',direction:'ap',party:'Vendor',amount:'23',date:start},
    ]) await post('event?mode=demo',{event});
    const path='accounting/bank-entry';
    const state=async()=>{
      const response=await page.request.get(origin+'/api/state?mode=demo&month=2025-01');
      assert(response.ok());
      return response.json();
    };
    await post('accounting/bank-statement?mode=demo',{cashAccount:'111',currency:'SAR',precision:2,rows:[
      {date,reference:'BANK-FEE',amount:-250},{date,reference:'BANK-AP',amount:-3000},
      {date,reference:'BANK-TRANSFER',amount:-2025},
    ]});
    const rows=(await state()).bankFeed.rows;
    const form=page.locator('#acc-feed-entry');
    const field=name=>form.locator('[name="'+name+'"]');
    const open=async(reference,kind,ref)=>{
      const id=rows.find(row=>row.description===reference).id;
      await page.goto(origin+'/accounts/bank-feed?mode=demo&month=2025-01&desk=professional&account=111'+
        '&bfView=match&bfRow='+id,{waitUntil:'domcontentloaded'});
      const button=kind==='journal'?'entry':kind;
      const action=page.locator('[data-bf-focus="'+id+'"] [data-action="acc-feed-'+button+'"]').first();
      await action.waitFor({state:'attached'});
      const hidden=action.locator('xpath=ancestor::details[not(@open)]');
      while (await hidden.count()) await hidden.first().locator('summary').first().click();
      await action.click();
      await form.waitFor();
      assert.equal(await field('kind').inputValue(),kind);
      await field('ref').fill(ref);
    };
    await open('BANK-FEE','journal','FEE');
    const expand=page.locator('#dialog [data-entry-expand]');
    await expand.click();
    assert.equal(await expand.getAttribute('aria-expanded'),'true');
    await page.keyboard.press('Escape');
    assert.equal(await expand.getAttribute('aria-expanded'),'false');
    await expand.click();
    await field('postingDate').fill('2025-01-05');
    await field('referenceDate').fill('2025-01-08');
    assert.equal(await field('postingDate').getAttribute('max'),date);
    await field('counter0').selectOption('519');
    await field('debit0').fill('2');
    assert(await form.locator('[type=submit]').isDisabled());
    await form.locator('[data-entry-add]').click();
    assert.equal(await field('debit1').inputValue(),'0.50');
    await field('counter1').selectOption('513');
    const receipt=Buffer.from('%PDF-1.4\n%%EOF');
    await form.locator('[data-bank-files]').setInputFiles({name:'bank.pdf',mimeType:'application/pdf',buffer:receipt});
    const journal=await submit(form,path);
    assert.equal(journal.postingDate,'2025-01-05');
    assert.equal(journal.referenceDate,'2025-01-08');
    assert.equal(journal.lines.length,2);
    // The dialog closes before the refreshed feed contains the receipt.
    await page.locator('.toast').filter({hasText:'تم الحفظ'}).waitFor();
    await page.locator('.bf-nav a[href*="bfView=history"]').click();
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-action=acc-feed-receipt]').click()]);
    assert.equal(download.suggestedFilename(),'bank.pdf');
    assert.deepEqual(Buffer.concat(await (await download.createReadStream()).toArray()),receipt);

    await open('BANK-AP','payment','PAY');
    await field('partyRef').selectOption('AP');
    await form.locator('[data-entry-distribute]').click();
    assert.equal(await field('invoiceAmount0').inputValue(),'23.00');
    assert(await form.locator('[type=submit]').isDisabled());
    await field('asAdvance').check();
    const payment=await submit(form,path);
    assert.deepEqual(payment.entries,[{invoice:'AP',amount:'23.00'}]);
    assert.equal(payment.advanceAmount,700);

    await open('BANK-TRANSFER','transfer','TR');
    await field('account').selectOption('119');
    await field('fee').fill('0.25');
    await field('feeAccount').selectOption('519');
    const transfer=await submit(form,path);
    assert.equal(transfer.account,'119');
    const final=await state();
    assert.equal(final.paymentEntries.find(p=>p.ref==='TR').receivedAmount,'20.00');
    assert(final.bankFeed.rows.every(r=>r.remainingAmount===0));
    assert.deepEqual(final.bankFeed.rows.find(r=>r.description==='BANK-AP')
      .allocations.map(a=>a.transactionRef),['PAY','PAY-2']);

    for (const [cashAccount,reference,amount] of [['111','MOVE-A',-1150],['119','MOVE-B',1150]]) {
      await post('accounting/bank-statement?mode=demo',{cashAccount,precision:2,currency:'SAR',
        rows:[{reference,date,amount}]});
    }
    await page.goto(origin+'/accounts/bank-feed?mode=demo&month=2025-01&account=111&desk=professional&bfView=match',
      {waitUntil:'domcontentloaded'});
    await page.locator('[data-bf-focus] [data-action=acc-feed-apply]').click();
    assert.equal(await field('kind').inputValue(),'transfer');
    assert.equal(await field('matchPeer').isChecked(),false);
    await field('matchPeer').check();
    await field('ref').fill('PAIRED');
    assert.equal((await submit(form,path)).peer.cashAccount,'119');
    const pair=(await state()).bankFeed.rows.filter(r=>r.description.startsWith('MOVE-'));
    assert.equal(pair.length,2);
    assert(pair.every(r=>r.remainingAmount===0 && r.allocations[0].transactionRef==='PAIRED'));
  });
