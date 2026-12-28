import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تحرير طرف الحركة ومرجعها وتصفية تاريخ المرجع ثم اعتماد معاينة التسوية البنكية',
  'br-transaction',async ({page,origin,post,submit})=>{
    const start='2025-01-01',referenceDate='2025-01-03',date='2025-01-08';
    const url=origin+'/accounts/bank-reconciliation?mode=demo&month=2025-01&desk=professional&account=111&bfView=match';
    const state=async()=>await (await page.request.get(origin+'/api/state?mode=demo&month=2025-01')).json();
    await post('settings?mode=demo',{name:'مزرعة الاختبار',start});
    for (const [n,party] of [[1,'العميل الأول'],[2,'العميل الثاني']]) {
      const invoice='AR-'+n,ref='PAY-'+n;
      await post('event?mode=demo',{event:{type:'open_due',date:start,ref:invoice,party,direction:'ar',amount:'24'}});
      await post('accounting/payment-entry?mode=demo',{action:'submit',version:0,event:{
        type:'receive',ref,date,cashAccount:'111',amount:'24',entries:[{invoice,amount:'24'}],
        partyRef:invoice,referenceNo:'REF-'+n,referenceDate}});
    }
    await post('accounting/bank-statement?mode=demo',{cashAccount:'111',precision:2,currency:'SAR',rows:[
      {date,amount:2400,reference:'STATEMENT-9',memo:'Original deposit'}]});
    const [{id}]=(await state()).bankFeed.rows;
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.br-desk');
    const edit=desk.locator('[data-action="acc-br-transaction"][data-value="'+id+'"]').first();
    await edit.click();
    const form=page.locator('#acc-br-transaction');
    assert.match(await page.locator('#dialog').innerText(),/Original deposit/);
    await form.locator('[name=reference]').fill('REF-2');
    await form.locator('[name=partyType]').selectOption('customer');
    await form.locator('[name=partyRef]').selectOption('AR-2');
    await form.locator('[name=comment]').fill('مراجعة كشف الحساب');
    const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/state');
    const body=await submit(form,'accounting/bank-transaction');
    assert.equal(body.id,id);
    assert.equal(body.partyRef,'AR-2');
    await (await response).finished();
    const [saved]=(await state()).bankFeed.rows;
    assert.deepEqual([saved.description,saved.reference,saved.party,saved.comment],
      ['STATEMENT-9','REF-2','العميل الثاني','مراجعة كشف الحساب']);
    const filters=page.locator('#acc-br-filters');
    const auto=desk.locator('[data-action="acc-feed-auto"][data-value="local:111"]').first();
    const confirm=page.locator('#acc-feed-auto');
    async function preview(day) {
      await filters.locator('[name=brBasis]').check();
      await filters.locator('[name=brFrom]').fill(day);
      await filters.locator('[name=brTo]').fill(day);
      await filters.locator('[type=submit]').click();
      await page.waitForURL(u=>u.searchParams.get('brBasis')==='reference' && u.searchParams.get('brFrom')===day);
      await auto.click();
      await confirm.locator('[data-auto-preview]').waitFor();
      assert.equal(await confirm.locator('[name=referenceFrom]').inputValue(),day);
      return confirm.locator('[data-auto-preview] li');
    }
    const excluded=await preview(date);
    assert.equal(await excluded.count(),0);
    await page.locator('#dialog .dialog-head [data-action=close-dialog]').click();
    const included=await preview(referenceDate);
    assert.equal(await included.count(),1);
    assert.match(await included.textContent(),/PAY-2/);
    const request=await submit(confirm,'accounting/bank-auto');
    assert.deepEqual([request.referenceFrom,request.referenceTo,request.manual],[referenceDate,referenceDate,true]);
    const final=await state();
    assert.equal(final.bankFeed.rows[0].remainingAmount,0);
    assert.equal(final.bankFeed.rows[0].allocations[0].transactionRef,'PAY-2');
  });
