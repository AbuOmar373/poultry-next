import assert from 'node:assert/strict';
import { addMonths } from '../lib/engine.mjs';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('منتج بند البيع يحدّد المستودع والقطيع عند التبديل والنسخ واستعادة المسودة',
  'si-products-browser', async ({ page, origin, post }) => {
    const state = async () => (await page.request.get(origin + '/api/state')).json();
    const { start: date, barns } = await state();
    await post('event', { event: { type: 'open_flock', ref: 'FLOCK', code: 'F1', date, barn: barns[0].code,
      count: '100', amount: '0', producing: 'yes', lastDay: addMonths(date, 1) } });
    const manure = { code: 'MANURE', name: 'سماد عضوي', group: 'other', unit: 'كجم', linkedToFlock: true,
      flockProduct: 'manure', standardRate: '0.5', salesUom: 'كيس', uoms: [{ unit: 'كيس', factor: '20' }] };
    await post('master', { kind: 'item', value: manure });
    await post('master', { kind: 'item', value: { code: 'FEED', name: 'علف القطيع', group: 'feed',
      unit: 'كجم', linkedToFlock: true, flockProduct: 'item' } });

    await page.goto(origin + '/accounts/sales-invoices?desk=professional', { waitUntil: 'domcontentloaded' });
    await page.locator('.si-desk [data-action=acc-lines-sale]').first().click();
    const form = page.locator('#acc-lines-sale');
    const field = name => form.locator('[name=' + name + ']');
    const reopen = page.locator('[data-sales-ref="MIXED"] [data-action=acc-lines-draft]').first();
    assert.equal(await form.locator('[name=product_1], [name=eggItem_1], [name=pack_1]').count(), 0);
    await field('ref').fill('MIXED');
    await field('item_1').selectOption('FEED');
    assert(await field('location_1').isVisible());
    assert(await field('flock_1').evaluate(f => f.validity.valueMissing));
    await field('flock_1').selectOption('F1');
    await field('item_1').selectOption(manure.code);
    assert(await field('flock_1').evaluate(f => f.validity.valueMissing));
    assert(await field('location_1').isHidden());
    assert.equal(await field('uom_1').inputValue(), 'كيس');
    assert.equal(await field('price_1').inputValue(), '10');
    await field('qty_1').fill('2');
    assert.match(await form.locator('[data-stock]').innerText(), /40(?:\.0+)?\s*كجم/);
    await field('flock_1').selectOption('F1');
    await form.locator('[data-copy-line]').click();
    assert.equal(await field('item_2').inputValue(), manure.code);
    assert.equal(await field('flock_2').inputValue(), 'F1');
    await field('item_2').selectOption('F01');
    assert(await field('flock_2').isHidden());
    assert.equal(await field('location_2').inputValue(), 'MAIN');
    await field('item_2').selectOption('FEED');
    assert.equal(await field('flock_2').inputValue(), '');
    await field('flock_2').selectOption('F1');
    await form.locator('[data-save-draft]').click();
    await reopen.waitFor();
    const [a, b] = (await state()).salesDrafts.find(row => row.ref === 'MIXED').lines;
    assert.deepEqual([a.product, a.manureItem, a.flock, a.uom, a.expectedFactor, a.location, a.item],
      ['manure', manure.code, 'F1', 'كيس', '20', undefined, undefined]);
    assert.deepEqual([b.product, b.item, b.flock, b.location, b.manureItem], ['item', 'FEED', 'F1', 'MAIN', undefined]);
    await reopen.click();
    assert.equal(await field('item_1').inputValue(), manure.code);
    assert.equal(await field('uom_1').inputValue(), 'كيس');
    assert.equal(await field('flock_2').inputValue(), 'F1');

    // A changed source cannot silently turn the saved flock product into a warehouse sale.
    await post('master', { kind: 'item', originalCode: manure.code, value: { ...manure, flockProduct: 'item' } });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await reopen.click();
    assert(await field('item_1').evaluate(f => f.validity.valueMissing));
    assert.equal(await field('item_2').inputValue(), 'FEED');
  });

itemBrowserTest('تحتفظ مسودة البيع بتغليف كل بند وتخصم المواد من مستودعاتها عند الاعتماد فقط',
  'si-packaging-browser', async ({page,origin,post,submit})=>{
    const state = async () => (await page.request.get(origin + '/api/state')).json();
    const {start:date} = await state();
    await post('locations',{code:'PACK',name:'مستودع التعبئة'});
    for (const value of [
      {code:'BOX',name:'كرتون فارغ',group:'packing',unit:'كرتون'},
      {code:'P02',name:'طبق بديل',group:'packing',unit:'طبق'},
      {code:'TESTPACK',name:'بيض مشترى',group:'other',unit:'حبة',
        uoms:[{unit:'طبق',factor:'12'},{unit:'كرتون',factor:'96'}],
        salePackaging:{trayUnit:'طبق',trayItem:'P01',cartonUnit:'كرتون',cartonItem:'BOX'}},
    ]) await post('master',{kind:'item',value});
    for (const [item,location,qty] of [
      ['TESTPACK','MAIN','300'],['P01','MAIN','40'],['BOX','MAIN','8'],['P02','PACK','10'],
    ]) await post('event',{event:{type:'open_stock',ref:'OPEN-'+item,date,item,location,qty,amount:qty}});
    const before = await state();
    await page.goto(origin+'/accounts/sales-invoices?desk=professional',{waitUntil:'domcontentloaded'});
    await page.locator('.si-desk [data-action=acc-lines-sale]').first().click();
    const form = page.locator('#acc-lines-sale');
    const field = name => form.locator('[name='+name+']');
    const pack = (id,key) => form.locator(`[data-invoice-row="${id}"] [data-packaging-field="${key}"]`);
    await field('ref').fill('PACK-SI');
    await field('party').fill('عميل');
    await field('item_1').selectOption('TESTPACK');
    await field('uom_1').selectOption('كرتون');
    assert.equal(await field('qty_1').getAttribute('step'),'1');
    await field('qty_1').fill('1.5');
    assert(await field('qty_1').evaluate(input=>input.validity.stepMismatch));
    await field('qty_1').fill('2');
    await field('price_1').fill('60');
    await field('taxRate_1').fill('0');
    assert.equal(await pack(1,'trayItem').inputValue(),'P01');
    assert.equal(await pack(1,'cartonItem').inputValue(),'BOX');
    assert.equal(await pack(1,'location').inputValue(),'MAIN');
    await form.locator('[data-copy-line]').click();
    assert.equal(await pack(2,'cartonItem').inputValue(),'BOX');
    await field('uom_2').selectOption('طبق');
    assert(await pack(2,'cartonItem').isHidden());
    await pack(2,'location').selectOption('PACK');
    await pack(2,'trayItem').selectOption('P02');
    await field('qty_2').fill('3');
    await field('uom_2').selectOption('حبة');
    assert(await pack(2,'trayItem').isHidden());
    await field('uom_2').selectOption('طبق');
    assert.equal(await pack(2,'trayItem').inputValue(),'P02');
    assert.equal(await pack(2,'location').inputValue(),'PACK');
    await field('price_2').fill('8');
    await form.locator('[data-save-draft]').click();
    const reopen = page.locator('[data-sales-ref="PACK-SI"] [data-action=acc-lines-draft]').first();
    await reopen.waitFor();
    const saved = await state();
    const expected = [{trayItem:'P01',cartonItem:'BOX',location:'MAIN'},{trayItem:'P02',location:'PACK'}];
    assert.deepEqual(saved.salesDrafts[0].lines.map(line=>line.packaging),expected);
    assert.deepEqual(saved.inventory,before.inventory);
    await page.reload({waitUntil:'domcontentloaded'});
    await reopen.click();
    assert.equal(await pack(1,'cartonItem').inputValue(),'BOX');
    assert.equal(await pack(2,'trayItem').inputValue(),'P02');
    assert.equal(await pack(2,'location').inputValue(),'PACK');
    const {event} = await submit(form,'accounting/sales-draft');
    assert.deepEqual(event.lines.map(line=>line.packaging),expected);
    assert(event.lines.every(line=>!line.postedPackaging));
    const posted = await state();
    assert.equal(posted.invoices.find(row=>row.ref===event.ref).total,14400);
    const balance = (code,location='MAIN') => posted.inventory.find(row=>row.code===code).locations[location];
    assert.deepEqual([balance('TESTPACK'),balance('P01'),balance('BOX'),balance('P02','PACK')],[72000,24000,6000,7000]);
  });

itemBrowserTest('مسودة بيع ناقصة ثم خصم واعتماد وتكرار وإلغاء وتعديل الفاتورة', 'si-draft-browser',
  async ({page,origin,post,submit})=>{
    const query = 'month=2025-02';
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
    await post('settings',{start:'2025-01-01',name:'بيّاض'});
    await post('event',{event:{type:'purchase',ref:'PO',date:'2025-01-02',item:'F01',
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
