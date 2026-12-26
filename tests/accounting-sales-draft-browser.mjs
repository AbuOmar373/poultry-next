import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('مسودة بيع ناقصة ثم خصم واعتماد وتكرار وإلغاء وتعديل الفاتورة', 'si-draft-browser',
  async ({page,origin,post,submit})=>{
    const query = 'mode=demo&month=2025-02';
    const state = async ()=>{
      const result = await page.request.get(origin+'/api/state?'+query,{headers:{Origin:origin}});
      assert(result.ok());
      return result.json();
    };
    const draftPath = 'accounting/sales-draft';
    const desk = page.locator('.si-desk');
    const row = ref=>desk.locator('[data-sales-ref="'+ref+'"]');
    const action = (ref,name)=>row(ref).locator('[data-action="'+name+'"]').first();
    const form = page.locator('#acc-lines-sale');
    const field = key=>form.locator('[name="'+key+'"]');
    const saveDraft = async ref=>{
      await field('ref').fill(ref);
      const [response] = await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/'+draftPath),
        form.locator('[data-save-draft]').click(),
      ]);
      if (!response.ok()) assert.fail(await response.text());
      assert.equal(response.request().postDataJSON().action,'save');
      assert.equal(response.request().postDataJSON().payment,undefined);
      await form.waitFor({state:'hidden'});
      await action(ref,'acc-lines-draft').waitFor();
    };
    await post('settings?mode=demo',{start:'2025-01-01',name:'بيّاض'});
    await post('event?mode=demo',{event:{type:'purchase',ref:'PO',date:'2025-01-02',item:'F01',
      location:'MAIN',qty:'10',price:'2',party:'مورد'}});
    const before = await state();
    await page.setViewportSize({width:1440,height:900});
    await page.goto(origin+'/accounts/sales-invoices?desk=professional&'+query,{waitUntil:'domcontentloaded'});
    await desk.locator('[data-action=acc-lines-sale]').first().click();
    await field('party').fill('مشتري');
    await field('item_1').selectOption('F01');
    const scanner = form.locator('[data-scan-code]');
    await scanner.fill('F01');
    await scanner.press('Enter');
    assert.equal(await field('qty_1').inputValue(),'1');
    await field('price_1').fill('');
    await saveDraft('SD1');

    await page.reload({waitUntil:'domcontentloaded'});
    await action('SD1','acc-lines-draft').click();
    assert.equal(await field('party').inputValue(),'مشتري');
    assert.equal(await field('price_1').inputValue(),'');
    assert.equal(await field('item_1').inputValue(),'F01');
    await field('qty_1').fill('2');
    await field('price_1').fill('20');
    await field('discountRate_1').fill('7.5');
    await field('taxRate_1').fill('15');
    await form.locator('[data-copy-line]').click();
    assert.equal(await field('discountRate_2').inputValue(),'7.5');
    await form.locator('[data-up-line]').last().click();
    assert.equal(await form.locator('[data-invoice-row]').first().getAttribute('data-invoice-row'),'2');
    await form.locator('[data-remove-line]').first().click();
    await form.locator('.sales-addresses summary').click();
    const details = {customerOrder:'PO-100',contactName:'عمر',billingAddress:'الرياض',terms:'عند التسليم'};
    for (const [name,value] of Object.entries(details)) await field(name).fill(value);
    await saveDraft('SI1');
    await row('SD1').waitFor({state:'hidden'});
    const saved = await state();
    assert.deepEqual(saved.inventory,before.inventory);
    assert.equal(saved.balances['112'],before.balances['112']);
    assert.deepEqual(saved.salesDrafts.map(d=>d.ref),['SI1']);
    await action('SI1','acc-lines-draft').click();
    for (const [name,value] of Object.entries(details)) assert.equal(await field(name).inputValue(),value);
    assert.equal(await field('price_1').inputValue(),'20');
    assert.equal(await field('discountRate_1').inputValue(),'7.5');
    const command = await submit(form,draftPath);
    assert.equal(command.action,'submit');
    assert.equal(command.originalRef,'SI1');
    assert.equal(command.version,saved.salesDrafts[0].version);
    const posted = await state();
    assert.equal(posted.salesDrafts.length,0);
    assert.equal(posted.invoices.find(i=>i.ref==='SI1').total,4255);
    const event = posted.events.find(e=>e.ref==='SI1');
    assert.equal(event.lines[0].price,'18.5');
    for (const [name,value] of Object.entries(details)) assert.equal(event[name],value);

    await action('SI1','acc-sales-open').click();
    await page.locator('#dialog [data-action=acc-lines-copy]').first().click();
    assert.notEqual(await field('ref').inputValue(),'SI1');
    assert.equal(await field('price_1').inputValue(),'20');
    await saveDraft('COPY1');
    await action('COPY1','acc-sales-delete').click();
    await submit(page.locator('#acc-sales-delete'),draftPath);
    await row('COPY1').waitFor({state:'hidden'});

    await desk.locator('[data-sales-pick="SI1"]').click();
    await desk.locator('[data-action=acc-sales-cancel]').click();
    const cancel = page.locator('#acc-sales-cancel');
    await cancel.locator('[name=reason]').fill('تعديل الطلب');
    await submit(cancel,'accounting/sales-cancel');
    await action('SI1','acc-lines-amend').click();
    const cancelled = await state();
    assert.equal(cancelled.cancelledSales.find(i=>i.ref==='SI1').voidReason,'تعديل الطلب');
    assert.deepEqual(cancelled.inventory,before.inventory);
    assert.equal(cancelled.salesDrafts.length,0);
    await field('ref').fill('SI2');
    await field('qty_1').fill('1');
    const amendment = await submit(form,draftPath);
    assert.equal(amendment.event.amendedFrom,'SI1');
    await action('SI2','acc-sales-open').waitFor();
    assert.equal((await state()).events.find(e=>e.ref==='SI2').amendedFrom,'SI1');

    // Full collection tracks the invoice until the user enters a partial amount.
    // A saved draft and a duplicate must both require fresh consent to collect.
    await desk.locator('[data-action=acc-lines-sale]').first().click();
    await field('party').fill('مشتري');
    await field('item_1').selectOption('F01');
    await field('qty_1').fill('1');
    await field('price_1').fill('20');
    await field('taxRate_1').fill('15');
    const include = field('includePayment'), paid = field('paidAmount');
    await include.check();
    assert.equal(await paid.inputValue(),'23.00');
    await field('qty_1').fill('2');
    assert.equal(await paid.inputValue(),'46.00');
    await paid.fill('46.01');
    assert(!await paid.evaluate(el=>el.checkValidity()));
    await paid.fill('15.50');
    await field('qty_1').fill('1');
    assert.equal(await paid.inputValue(),'15.50');
    assert(await form.locator('[data-payment-preview] strong').isVisible());
    await saveDraft('SI3');
    await action('SI3','acc-lines-draft').click();
    assert(!await include.isChecked());
    assert(await paid.isDisabled());
    await include.check();
    await field('cashAccount').selectOption('111');
    await paid.fill('15.50');
    const partial = await submit(form,draftPath);
    assert.deepEqual(partial.payment,{cashAccount:'111',amount:15.5});
    assert.equal((await state()).invoices.find(i=>i.ref==='SI3').balance,750);
    await action('SI3','acc-sales-open').click();
    await page.locator('#dialog [data-action=acc-lines-copy]').first().click();
    assert(!await include.isChecked());
    await field('ref').fill('SI4');
    await include.check();
    await field('cashAccount').selectOption('111');
    const full = await submit(form,draftPath);
    assert.equal(full.version,0);
    assert.deepEqual(full.payment,{cashAccount:'111',amount:23});
    assert.equal((await state()).invoices.find(i=>i.ref==='SI4').balance,0);
  });
