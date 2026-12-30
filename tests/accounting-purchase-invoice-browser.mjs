import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { addMonths, today } from '../lib/engine.mjs';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

const period = 'month=2025-02';
const supplier = 'مورد الحبوب';

async function purchases({page,origin,post,submit},seed=[]) {
  await post('settings',{start:'2025-01-01',name:'مزرعة بيّاض'});
  await post('event',{event:{type:'capital',date:'2025-01-01',ref:'OPEN',amount:'500',cashAccount:'111'}});
  for (const ref of seed) await post('event',{event:{
    type:'purchase',ref,party:supplier,date:'2025-02-03',dueDate:'2025-03-20',supplierBill:'BILL-'+ref,
    billDate:'2025-02-02',item:'F01',qty:'2',location:'MAIN',price:'5',
  }});
  const snapshot = async ()=>{
    const response = await page.request.get(origin+'/api/state?'+period,{headers:{Origin:origin}});
    assert(response.ok());
    return response.json();
  };
  const desk = page.locator('.si-desk');
  const row = ref=>desk.locator('[data-sales-ref="'+ref+'"]');
  const pick = ref=>row(ref).locator('[data-sales-pick]');
  const dialog = page.locator('#dialog[open]');
  const field = name=>dialog.locator('[name="'+name+'"]');
  const close = ()=>dialog.locator('.dialog-head [data-action=close-dialog]').click();
  const button = (root,action)=>root.locator('[data-action="'+action+'"]').first();
  const open = ref=>button(row(ref),'acc-sales-open').click();
  const batch = name=>button(desk.locator('.si-batch'),'acc-sales-'+name).click();
  const save = async (name,endpoint=name)=>{
    // A saved dialog closes before the account balances finish refreshing.
    const prior = await desk.elementHandle();
    const body = await submit(dialog.locator('#acc-sales-'+name),'accounting/purchase-'+endpoint);
    await page.waitForFunction(el=>!el.isConnected,prior);
    await prior.dispose();
    await desk.waitFor();
    return body;
  };
  const exportSelection = async ()=>{
    const [download] = await Promise.all([
      page.waitForEvent('download'),desk.locator('.si-batch [data-action=acc-export]').click(),
    ]);
    assert.match(download.suggestedFilename(),/purchase-invoices.*\.csv$/i);
    return readFile(await download.path(),'utf8');
  };
  await page.setViewportSize({width:1440,height:900});
  await page.goto(origin+'/accounts/purchase-invoices?desk=professional&'+period,{waitUntil:'domcontentloaded'});
  await desk.waitFor();
  return {snapshot,desk,row,pick,dialog,field,close,button,open,batch,save,exportSelection};
}

itemBrowserTest('مسودة المشتريات وبيانات فاتورة المورد والنقل والخصم والطباعة والتعديل والسداد الفوري',
  'pi-draft-browser', async fixture=>{
    const {page,submit} = fixture;
    const {snapshot,desk,row,pick,dialog,field,close,button,open,batch,save} = await purchases(fixture);
    const before = await snapshot();
    const form = dialog.locator('#acc-lines-purchase');
    const draft = 'accounting/purchase-draft';
    const saveDraft = async ref=>{
      await field('ref').fill(ref);
      const [response] = await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/'+draft),
        form.locator('[data-save-draft]').click(),
      ]);
      if (!response.ok()) assert.fail(await response.text());
      const body = response.request().postDataJSON();
      assert.equal(body.action,'save');
      assert.equal(body.payment,undefined);
      await row(ref).waitFor();
    };
    await button(desk,'acc-lines-purchase').click();
    await field('date').fill('2025-02-11');
    await field('party').fill(supplier);
    await field('supplierBill').fill('SUP-007');
    await field('billDate').fill('2025-02-09');
    await field('item_1').selectOption('F01');
    await field('price_1').fill('');
    await saveDraft('PI-DRAFT');
    await page.reload({waitUntil:'domcontentloaded'});
    await button(row('PI-DRAFT'),'acc-lines-purchase-draft').click();
    assert.equal(await field('supplierBill').inputValue(),'SUP-007');
    assert.equal(await field('billDate').inputValue(),'2025-02-09');
    assert.equal(await field('item_1').inputValue(),'F01');
    assert.equal(await field('price_1').inputValue(),'');
    await form.locator('.sales-addresses summary').click();
    const details = {purchaseOrder:'PO-17',contactName:'علي',billingAddress:'الرياض',terms:'عند الاستلام'};
    for (const [name,value] of Object.entries(details)) await field(name).fill(value);
    await field('qty_1').fill('2');
    await field('price_1').fill('20');
    await field('discountRate_1').fill('7.5');
    await field('freight_1').fill('3');
    await field('taxRate_1').fill('15');
    assert.match(await form.locator('[data-invoice-totals]').innerText(),/46\.00/);
    await field('includePayment').check();
    assert.equal(await field('paidAmount').inputValue(),'46.00');
    await saveDraft('PI-1');
    const saved = await snapshot();
    assert.deepEqual(saved.purchaseDrafts.map(d=>d.ref),['PI-1']);
    assert.deepEqual(saved.salesDrafts,[]);
    assert.deepEqual(saved.inventory,before.inventory);
    assert.deepEqual(saved.balances,before.balances);
    await button(row('PI-1'),'acc-lines-purchase-draft').click();
    assert(!await field('includePayment').isChecked());
    assert.equal(Number(await field('freight_1').inputValue()),3);
    assert.equal(await field('discountRate_1').inputValue(),'7.5');
    for (const [name,value] of Object.entries(details)) assert.equal(await field(name).inputValue(),value);
    const command = await submit(form,draft);
    assert.equal(command.action,'submit');
    assert.equal(command.originalRef,'PI-1');
    assert.equal(command.version,saved.purchaseDrafts[0].version);
    const posted = await snapshot();
    assert.deepEqual(posted.purchaseDrafts,[]);
    const invoice = posted.invoices.find(i=>i.ref==='PI-1');
    assert.deepEqual([invoice.net,invoice.tax,invoice.total,invoice.balance],[4000,600,4600,4600]);
    assert.equal(Number(posted.events.find(e=>e.ref==='PI-1').lines[0].price),18.5);
    await button(row('PI-1'),'acc-invoice').click();
    const print = await dialog.locator('.acc-invoice').innerText();
    for (const token of [supplier,'SUP-007','PO-17','46.00',details.terms]) assert(print.includes(token),token);
    await close();

    await pick('PI-1').check();
    await batch('cancel');
    await field('reason').fill('تصحيح المرجع');
    await save('cancel');
    const cancelled = await snapshot();
    assert.deepEqual(cancelled.inventory,before.inventory);
    assert.equal(cancelled.cancelledPurchases[0].voidReason,'تصحيح المرجع');
    await button(row('PI-1'),'acc-lines-purchase-amend').click();
    assert.equal(await field('supplierBill').inputValue(),'SUP-007');
    await field('ref').fill('PI-2');
    const amended = await submit(form,draft);
    assert.equal(amended.event.amendedFrom,'PI-1');
    await open('PI-2');
    await button(dialog,'acc-lines-purchase-copy').click();
    assert.equal(await field('supplierBill').inputValue(),'');
    assert.equal(await field('billDate').inputValue(),'');
    assert(!await field('includePayment').isChecked());
    await field('ref').fill('PI-3');
    await field('supplierBill').fill('SUP-008');
    await field('billDate').fill('2025-02-10');
    await field('includePayment').check();
    await field('cashAccount').selectOption('111');
    await field('paidAmount').fill('12.50');
    const paid = await submit(form,draft);
    assert.deepEqual(paid.payment,{cashAccount:'111',amount:12.5});
    const final = await snapshot();
    assert.equal(final.invoices.find(i=>i.ref==='PI-3').balance,3350);
    assert.equal(final.invoices.find(i=>i.ref==='PI-2').balance,4600);
    assert.equal(final.events.find(e=>e.type==='pay').invoice,'PI-3');
  });

itemBrowserTest('إيصال الشراء وتعليق سداد المورد وتغيير تاريخ الإفراج ثم سداد عدة فواتير',
  'pi-hold-browser', async fixture=>{
    const {page,origin} = fixture;
    const refs = ['PO-A','PO-B'];
    const {snapshot,desk,row,pick,dialog,field,button,open,batch,save,close,exportSelection} = await purchases(fixture,refs);
    const before = await snapshot();
    const checkBoth = async ()=>{
      await desk.locator('[data-sales-all]').check();
      for (const ref of refs) assert(await pick(ref).isChecked());
    };
    const changeHold = async (action,values={})=>{
      await open('PO-A');
      await button(dialog,'acc-sales-'+action).click();
      for (const [key,value] of Object.entries(values)) await field(key).fill(value);
      const command = await save(action,'hold');
      assert.equal(command.action,action);
      assert.deepEqual(command.invoices,['PO-A']);
    };

    await checkBoth();
    await batch('delivery');
    await field('date').fill('2025-02-06');
    await field('ref').fill('PR-1');
    const receipt = await save('delivery','receipt');
    assert.deepEqual(receipt.invoices.slice().sort(),refs);
    const issued = await snapshot();
    assert.equal(issued.purchaseReceipts[0].ref,'PR-1');
    assert.deepEqual(issued.inventory,before.inventory);
    assert.deepEqual(issued.balances,before.balances);
    await open('PO-A');
    await button(dialog,'acc-sales-delivery-view').click();
    const receiptPrint = await dialog.locator('.acc-invoice').innerText();
    for (const ref of [...refs,'PR-1',supplier]) assert(receiptPrint.includes(ref),ref);
    await button(dialog,'acc-sales-delivery-cancel').click();
    await field('reason').fill('إعادة مراجعة مستند الاستلام');
    await save('delivery-cancel','receipt-cancel');
    assert.equal((await snapshot()).purchaseReceipts[0].cancelled,true);

    const reason = 'فرق في الكمية';
    // Holds must remain active today even when the invoice is historical.
    const current = today(), extended = addMonths(current,2);
    await changeHold('hold',{reason,releaseDate:addMonths(current,1)});
    await page.reload({waitUntil:'domcontentloaded'});
    await row('PO-A').locator('[data-status=temporary]').waitFor();
    assert.equal(await row('PO-A').locator('[data-action=settle]').count(),0);
    await button(row('PO-B'),'settle').waitFor();
    await open('PO-A');
    await button(dialog,'acc-sales-release').waitFor();
    assert.equal(await dialog.locator('[data-action=acc-collections-payment_order]').count(),0);
    await close();
    const held = await snapshot();
    assert.equal(held.purchaseHolds[0].reason,reason);
    assert.deepEqual(held.balances,before.balances);
    await changeHold('reschedule',{releaseDate:extended});
    assert.equal((await snapshot()).purchaseHolds[0].releaseDate,extended);
    // The same check must apply to a direct payment request outside the list.
    const blocked = await page.request.post(origin+'/api/event',{headers:{Origin:origin},data:{
      event:{type:'pay',date:'2025-02-21',ref:'BLOCKED',invoice:'PO-A',cashAccount:'111',amount:'1'},
    }});
    assert.equal(blocked.status(),400);
    assert.deepEqual((await snapshot()).balances,before.balances);
    await desk.locator('[data-acc-filter=status]').selectOption('hold');
    await row('PO-B').waitFor({state:'hidden'});
    await row('PO-A').waitFor();
    await button(desk,'acc-sales-clear').click();
    await changeHold('release');
    assert.deepEqual((await snapshot()).purchaseHolds,[]);
    await button(row('PO-A'),'settle').waitFor();
    await open('PO-A');
    await button(dialog,'acc-collections-payment_order').click();
    const order = dialog.locator('#acc-collections-payment_order [name=invoice]');
    assert.equal(await order.inputValue(),'PO-A');
    assert.equal(await order.locator('option[value=PO-B]').count(),0);
    await close();

    await checkBoth();
    await batch('payment');
    await field('ref').fill('PAY-AB');
    await field('date').fill('2025-02-22');
    await field('cashAccount').selectOption('111');
    await field('amount0').fill('4.50');
    await field('amount1').fill('10');
    const command = await save('payment');
    assert.deepEqual(command.entries.map(i=>i.invoice).sort(),refs);
    const posted = await snapshot();
    assert.equal(posted.events.filter(e=>e.type==='pay').length,2);
    const [partial,full] = command.entries.map(({invoice})=>posted.invoices.find(i=>i.ref===invoice));
    assert.equal(partial.balance,550);
    assert.equal(full.balance,0);
    assert.deepEqual(posted.inventory,before.inventory);
    await pick(partial.ref).check();
    const csv = await exportSelection();
    for (const text of ['BILL-'+partial.ref,supplier,'5.5']) assert(csv.includes(text),text);
    assert(!csv.includes(full.ref));

    await page.setViewportSize({width:375,height:812});
    await row(partial.ref).locator('[data-status=partial]').click();
    await row(full.ref).waitFor({state:'hidden'});
    await row(partial.ref).waitFor();
    assert.equal(await desk.locator('[data-acc-filter=status]').inputValue(),'partial');
    await button(desk,'acc-sales-clear').click();
    await desk.locator('#si-search').fill('BILL-'+full.ref);
    await row(partial.ref).waitFor({state:'hidden'});
    await row(full.ref).locator('[data-status=paid]').waitFor();
    assert.equal(await desk.evaluate(el=>getComputedStyle(el).direction),'rtl');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.doesNotMatch(await desk.innerText(),/NaN|undefined|Infinity/);
  });

itemBrowserTest('مرشح مرتجعات المشتريات وإشعارات الخصم يستبعد زيادات السعر ويصدّر المبالغ بالسالب',
  'pi-returns-browser', async fixture=>{
    const {snapshot,desk,row,dialog,field,button,exportSelection} = await purchases(fixture,['PI']);
    const adjust = async (type,ref,date,value)=>{
      const returning = type==='return_item';
      const action = returning ? 'acc-return' : 'acc-lines-note';
      await button(row('PI'),action).click();
      await field('ref').fill(ref);
      await field('date').fill(date);
      if (!returning) await field('type').selectOption(type);
      await field(returning?'qty':'amount').fill(value);
      await field('note').fill(returning?'عبوة معيبة':'تصحيح قيمة من المورد');
      const {event} = await fixture.submit(dialog.locator('#'+action),'event');
      assert.equal(event.invoice,'PI');
      assert.equal(event.type,type);
      await row(ref).waitFor();
    };
    await adjust('return_item','RET','2025-02-06','1');
    const afterReturn = await snapshot();
    assert.equal(afterReturn.invoices[0].balance,500);
    await adjust('credit_note','REDUCE','2025-02-07','1.50');
    await adjust('debit_note','INCREASE','2025-02-08','0.25');
    const afterNotes = await snapshot();
    assert.equal(afterNotes.invoices[0].balance,375);
    assert.deepEqual(afterNotes.inventory,afterReturn.inventory);
    await desk.locator('[data-acc-filter=status]').selectOption('debits');
    await row('PI').waitFor({state:'hidden'});
    assert.equal(await row('INCREASE').count(),0);
    await desk.locator('[data-sales-all]').check();
    const csv = await exportSelection();
    assert.match(csv,/"RET".*"-5"/);
    assert.match(csv,/"REDUCE".*"-1\.5"/);
    assert.doesNotMatch(csv,/"INCREASE"/);
  });

itemBrowserTest('توزيع تكلفة النقل قبل الضريبة وتسجيل مرجع فاتورة المورد الإلكترونية',
  'pi-freight-browser', async fixture=>{
    const {desk,dialog,button,field,open,row,snapshot} = await purchases(fixture);
    await button(desk,'acc-lines-purchase').click();
    const form = dialog.locator('#acc-lines-purchase');
    await field('party').fill(supplier);
    await field('ref').fill('FRT');
    await field('date').fill('2025-02-05');
    await field('supplierBill').fill('EXT-111');
    await form.locator('[data-add-line]').click();
    for (const index of [1,2]) {
      await field('item_'+index).selectOption('F01');
      await field('qty_'+index).fill(index===1?'2':'1');
      await field('price_'+index).fill(index===1?'20':'10');
      await field('taxRate_'+index).fill('15');
    }
    await field('discountRate_1').fill('25');
    await form.locator('.pi-freight summary').click();
    await form.locator('[data-freight-amount]').fill('4');
    await form.locator('[data-freight-apply]').click();
    assert.equal(Number(await field('freight_1').inputValue()),3);
    assert.equal(Number(await field('freight_2').inputValue()),1);
    const body = await fixture.submit(form,'event');
    assert.deepEqual(body.event.lines.map(r=>Number(r.freight)),[3,1]);
    await row('FRT').waitFor();
    assert.equal((await snapshot()).invoices.find(i=>i.ref==='FRT').total,5060);
    await open('FRT');
    await button(dialog,'acc-collections-electronic_record').click();
    assert.equal(await field('invoice').inputValue(),'FRT');
    await field('externalRef').fill('UUID-FRT');
    await fixture.submit(dialog.locator('#acc-collections-electronic_record'),'event');
    assert.equal((await snapshot()).collections.electronic.find(i=>i.invoice==='FRT').externalRef,'UUID-FRT');
  });
