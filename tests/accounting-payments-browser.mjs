import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

const supplier = 'مورد الحبوب';
const customer = 'عميل المزرعة';
const purchase = {type:'purchase',party:supplier,item:'F01',qty:'2',price:'5',location:'MAIN',date:'2025-02-03'};

async function payments({page,origin,post},seed,hold) {
  const period = 'mode=demo&month=2025-02';
  await post('settings?mode=demo',{start:'2025-01-01',name:'مزرعة بيّاض'});
  await post('master?mode=demo',{kind:'account',value:{code:'119',group:'asset',cash:true,name:'مصرف المزرعة'}});
  for (const event of [{type:'capital',date:'2025-01-01',ref:'OPEN',amount:'500',cashAccount:'111'},...seed])
    await post('event?mode=demo',{event});
  if (hold) await post('accounting/purchase-hold?mode=demo',{action:'hold',invoices:[hold],reason:'تدقيق الكمية'});

  const state = async ()=>{
    const response = await page.request.get(origin+'/api/state?'+period);
    assert(response.ok());
    return response.json();
  };
  const desk = page.locator('.acc-detail');
  const dialog = page.locator('#dialog[open]');
  const form = dialog.locator('#acc-payments-entry');
  const row = ref=>desk.locator('[data-payment-ref="'+ref+'"]');
  const pick = ref=>desk.locator('[data-payment-pick="'+ref+'"]');
  const filter = name=>desk.locator('[data-acc-filter="'+name+'"]');
  const field = name=>form.locator('[name="'+name+'"]');
  const allocation = invoice=>form.locator('[data-pe-invoice="'+invoice+'"]');
  const click = (root,name)=>root.locator('[data-action="acc-payments-'+name+'"]').first().click();
  const close = ()=>dialog.locator('.dialog-head [data-action=close-dialog]').click();
  const create = async (type,ref,amount,party)=>{
    await click(desk,'new');
    await field('type').selectOption(type);
    await field('date').fill('2025-02-09');
    await field('ref').fill(ref);
    if (party) await field('party').fill(party);
    await field('cashAccount').selectOption('111');
    if (type==='transfer') await field('toAccount').selectOption('119');
    await field('amount').fill(amount);
    if (party) await form.locator('[data-pe-outstanding]').click();
  };
  const save = async (action,control)=>{
    // The dialog closes before the updated balances and list replace the old DOM.
    const prior = await desk.elementHandle();
    const [response] = await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' &&
        new URL(r.url()).pathname==='/api/accounting/payment-entry'),
      control.click(),
    ]);
    assert.equal(new URL(response.url()).searchParams.get('mode'),'demo');
    if (!response.ok()) assert.fail(response.status()+' '+await response.text());
    const data = response.request().postDataJSON();
    assert.equal(data.action,action);
    await dialog.waitFor({state:'hidden'});
    await page.waitForFunction(el=>!el.isConnected,prior);
    await prior.dispose();
    await desk.waitFor();
    return data;
  };
  const draft = ()=>save('save',form.locator('[data-pe-draft]'));
  const submit = ()=>save('submit',form.locator('button.primary[type=submit]'));
  const confirmAction = async (root,action,reason)=>{
    await click(root,action);
    const confirm = dialog.locator('#acc-payments-'+action);
    if (reason) await confirm.locator('[name=reason]').fill(reason);
    return save(action,confirm.locator('button[type=submit]'));
  };
  await page.setViewportSize({width:1440,height:900});
  await page.goto(origin+'/accounts/payments?desk=professional&'+period,{waitUntil:'domcontentloaded'});
  await desk.waitFor();
  return {state,desk,dialog,form,row,pick,filter,field,allocation,click,close,create,draft,submit,confirmAction};
}

itemBrowserTest('سند دفع لعدة فواتير مع رصيد مقدم ومسودة وطباعة وإلغاء وتعديل',
  'payments-supplier',async fixture=>{
    const {page} = fixture;
    const refs = ['PUR-A','PUR-B'];
    const {state,desk,dialog,form,row,pick,filter,field,allocation,click,close,create,draft,submit,confirmAction} =
      await payments(fixture,[
        {type:'payment_mode',ref:'BANK',name:'تحويل مصرفي',modeType:'bank',defaultAccount:'111',date:'2025-02-01'},
        ...refs.map(ref=>({...purchase,ref})),
        {...purchase,ref:'HELD'},
        {...purchase,ref:'OTHER',party:'مورد آخر'},
      ],'HELD');
    const before = await state();
    const ref = 'PAY-AB';
    await create('pay',ref,'24.50',supplier);
    await field('paymentMode').selectOption('BANK');
    for (const key of ['referenceNo','referenceDate']) assert(await field(key).evaluate(el=>el.validity.valueMissing));
    await field('referenceNo').fill('TXN-2405');
    await field('referenceDate').fill('2025-02-09');
    for (const invoice of refs) assert.equal(Number(await allocation(invoice).inputValue()),10);
    for (const invoice of ['HELD','OTHER']) assert.equal(await allocation(invoice).count(),0);
    assert.match(await form.locator('[data-pe-unallocated]').innerText(),/4\.50/);
    const command = await draft();
    assert.deepEqual(command.event.entries.map(e=>e.invoice).sort(),refs);
    const saved = await state();
    assert.deepEqual(saved.balances,before.balances);
    assert.deepEqual(saved.invoices,before.invoices);
    assert.deepEqual(saved.paymentDrafts.map(d=>d.ref),[ref]);

    await page.reload({waitUntil:'domcontentloaded'});
    await click(row(ref),'draft');
    assert.equal(await field('party').inputValue(),supplier);
    assert.equal(await field('paymentMode').inputValue(),'BANK');
    assert.equal(await field('referenceNo').inputValue(),'TXN-2405');
    assert.equal(await field('referenceDate').inputValue(),'2025-02-09');
    assert.equal(Number(await field('amount').inputValue()),24.50);
    for (const invoice of refs) assert.equal(Number(await allocation(invoice).inputValue()),10);
    const posted = await submit();
    assert.equal(posted.originalRef,ref);
    assert.equal(posted.version,saved.paymentDrafts[0].version);
    const paid = await state();
    assert.equal(paid.paymentDrafts.length,0);
    assert.equal(paid.balances['111'],before.balances['111']-2450);
    assert.deepEqual(paid.inventory,before.inventory);
    for (const invoice of paid.invoices) assert.equal(invoice.balance,refs.includes(invoice.ref)?0:1000);
    assert.deepEqual(paid.collections.advances.map(a=>a.balance),[450]);
    // Three ledger movements belong to one entry in the register.
    assert.equal(paid.paymentEntries.find(e=>e.ref===ref).refs.length,3);
    assert.equal(await desk.locator('[data-payment-ref]').count(),1);
    await filter('status').selectOption('unallocated');
    await row(ref).waitFor();
    assert.match(await row(ref).innerText(),/24\.50/);
    await pick(ref).check();
    await click(desk.locator('.si-batch'),'print');
    const print = await dialog.locator('.acc-invoice').innerText();
    for (const text of [ref,supplier,...refs,'24.50','4.50']) assert(print.includes(text),text);
    await close();
    await filter('status').selectOption('');
    await click(row(ref),'open');
    assert.equal(await dialog.locator('[data-action=acc-collections-unlink_payment]').count(),2);
    assert.equal(await dialog.locator('[data-action=acc-clear]').count(),3);
    assert.equal(await dialog.locator('a[href^="/accounts/day-book"]').count(),3);
    const reason = 'تصحيح السند';
    await confirmAction(dialog,'cancel',reason);
    const cancelled = await state();
    assert.equal(cancelled.cancelledPayments.find(p=>p.ref===ref).voidReason,reason);
    assert.deepEqual(cancelled.balances,before.balances);
    assert.deepEqual(cancelled.invoices,before.invoices);
    assert.equal(cancelled.collections.advances.length,0);
    await click(row(ref),'amend');
    assert.notEqual(await field('ref').inputValue(),ref);
    await field('ref').fill('PAY-REV');
    const revised = await submit();
    assert.equal(revised.event.amendedFrom,ref);
    await row('PAY-REV').waitFor();
    assert.deepEqual((await state()).balances,paid.balances);
    assert.equal(await row(ref).locator('[data-action=acc-payments-amend]').count(),0);
    const kanban = desk.locator('[data-action=acc-payments-view][data-value=board]');
    await kanban.locator('xpath=ancestor::details[1]').locator('summary').click();
    await kanban.click();
    const board = desk.locator('.si-board');
    await board.waitFor();
    assert.equal(await board.locator('section').count(),2);
    for (const id of [ref,'PAY-REV']) await board.locator('[data-payment-ref="'+id+'"]').waitFor();
    assert.doesNotMatch(await board.innerText(),/NaN|undefined|Infinity/);
  });

itemBrowserTest('اعتماد سند قبض جزئي وتحويل داخلي مع تصفية السندات والتصدير على الجوال',
  'payments-transfer',async fixture=>{
    const {page} = fixture;
    const {state,desk,row,pick,filter,allocation,field,click,create,draft,confirmAction} = await payments(fixture,[
      {...purchase,ref:'PUR'},
      {...purchase,type:'sale',product:'item',ref:'SI',party:customer,date:'2025-02-05',price:'15'},
    ]);
    await create('receive','REC','7.25',customer);
    assert.equal(Number(await allocation('SI').inputValue()),7.25);
    await draft();
    await create('transfer','MOVE','15');
    assert.equal(Number(await field('receivedAmount').inputValue()),15);
    await field('receivedAmount').fill('14.75');
    await field('feeAccount').selectOption('519');
    await field('referenceNo').fill('BANK-097');
    await field('referenceDate').fill('2025-02-09');
    await draft();
    await filter('status').selectOption('draft');
    for (const ref of ['REC','MOVE']) await pick(ref).check();
    const submitted = await confirmAction(desk.locator('.si-batch'),'submit');
    assert.deepEqual(submitted.drafts.map(d=>d.originalRef).sort(),['MOVE','REC']);
    const after = await state();
    assert.equal(after.paymentDrafts.length,0);
    assert.equal(after.balances['111'],49225);
    assert.equal(after.balances['119'],1475);
    assert.equal(after.balances['519'],25);
    assert.equal(after.invoices.find(i=>i.ref==='SI').balance,2275);
    assert.equal(after.collections.advances.length,0);

    await filter('status').selectOption('');
    await click(row('MOVE'),'copy');
    assert.notEqual(await field('ref').inputValue(),'MOVE');
    assert.equal(await field('referenceNo').inputValue(),'');
    assert.equal(await field('toAccount').inputValue(),'119');
    await field('ref').fill('COPY');
    await draft();
    await confirmAction(row('COPY'),'delete');
    await row('COPY').waitFor({state:'hidden'});
    const removed = await state();
    assert.equal(removed.paymentDrafts.length,0);
    assert.deepEqual(removed.balances,after.balances);
    await page.setViewportSize({width:375,height:812});
    for (const [side,keep,hide] of [['ar','REC','MOVE'],['transfer','MOVE','REC']]) {
      await filter('side').selectOption(side);
      await row(hide).waitFor({state:'hidden'});
      await row(keep).waitFor();
      assert.equal(await desk.evaluate(el=>getComputedStyle(el).direction),'rtl');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.doesNotMatch(await desk.innerText(),/NaN|undefined|Infinity/);
    }
    await filter('side').selectOption('');
    await row('REC').waitFor();
    await desk.locator('[data-payment-filter=text]').fill(customer);
    await row('MOVE').waitFor({state:'hidden'});
    await pick('REC').check();
    const [file] = await Promise.all([
      page.waitForEvent('download'),desk.locator('.si-batch [data-action=acc-export]').click(),
    ]);
    const csv = await readFile(await file.path(),'utf8');
    for (const text of ['REC',customer,'7.25']) assert(csv.includes(text),text);
    assert(!csv.includes('MOVE'));
  });

itemBrowserTest('قبض بالدولار لفاتورة بالدينار الكويتي مع حفظ دقة البنود والرصيد المقدم',
  'payments-foreign',async fixture=>{
    const date = '2025-02-01';
    const {state,form,row,field,allocation,click,desk,submit} = await payments(fixture,[
      {ref:'USD-W',type:'fx_account',currency:'USD',precision:2,fxName:'دولار',date},
      {ref:'USD-R',type:'fx_rate',currency:'USD',purpose:'market',fxRate:'3.75',date},
      {ref:'KWD-W',type:'fx_account',currency:'KWD',precision:3,fxName:'دينار',date},
      {ref:'KWD-R',type:'fx_rate',currency:'KWD',purpose:'market',fxRate:'12.5',date},
      {...purchase,ref:'PUR'},
      {...purchase,type:'sale',product:'item',ref:'SI',party:customer,date:'2025-02-05',
        invoiceRateRef:'KWD-R',qty:'1',price:'1.200'},
    ]);
    await click(desk,'new');
    await field('type').selectOption('receive');
    await field('ref').fill('FX-REC');
    await field('date').fill('2025-02-09');
    await field('party').fill(customer);
    await field('fxAccount').selectOption('USD-W');
    assert.equal(await field('invoiceCurrency').inputValue(),'KWD');
    assert.equal(await field('paymentRateRef').inputValue(),'USD-R');
    assert.equal(await field('settlementRateRef').inputValue(),'KWD-R');
    await field('amount').fill('4.50');
    await form.locator('[data-pe-outstanding]').click();
    assert.equal(await allocation('SI').inputValue(),'1.200');
    assert.match(await form.locator('[data-pe-unallocated]').innerText(),/0\.50/);
    const command = await submit();
    assert.equal(command.event.fxAccount,'USD-W');
    assert.equal(command.event.entries[0].amount,'1.200');
    await row('FX-REC').waitFor();
    const after = await state();
    const invoice = after.invoices.find(i=>i.ref==='SI');
    assert.deepEqual([invoice.balance,invoice.foreign.balance],[0,0]);
    assert.deepEqual(after.fx.settlements.map(s=>[s.invoice,s.currency,s.amount,s.paymentCurrency,s.paymentAmount]),
      [['SI','KWD',1200,'USD',400]]);
    assert.deepEqual(after.collections.advances.map(a=>[a.foreign.currency,a.foreign.balance]),[['USD',50]]);
    assert.equal(after.fx.accounts.find(a=>a.ref==='USD-W').book,1688);
    assert.equal(after.balances['111'],50000);
  });

itemBrowserTest('البحث واستبعاد فاتورة ثم عرض سند جزئي المطابقة وفحص كشف الحركات',
  'payments-filter',async fixture=>{
    const {state,desk,dialog,form,row,filter,field,allocation,click,close,create,submit} = await payments(fixture,[
      {...purchase,ref:'P-101'}, {...purchase,ref:'P-102'},
      {type:'pay',ref:'LEGACY',date:'2025-02-05',amount:'3.00',cashAccount:'111',invoice:'P-101'},
      {type:'clearance',ref:'MATCH',date:'2025-02-06',allocatedAmount:150,cashAccount:'111',transactionRef:'LEGACY'},
    ]);
    await filter('status').selectOption('partial');
    await click(row('LEGACY'),'open');
    await dialog.locator('[data-action=acc-clear]').click();
    await dialog.locator('[name=allocatedAmount]').waitFor();
    await close();
    await filter('status').selectOption('');
    await create('pay','PICK','8.00',supplier);
    await form.locator('[data-pe-references] details summary').click();
    await field('invoiceSearch').fill('١٠٢');
    await field('invoiceSearch').press('Enter');
    assert.equal(await allocation('P-101').count(),0);
    assert.equal(Number(await allocation('P-102').inputValue()),8);
    await form.locator('[data-pe-reset]').click();
    await form.locator('[data-pe-remove="P-101"]').click();
    await field('amount').fill('9.00');
    assert.equal(Number(await allocation('P-102').inputValue()),9);
    const saved = await submit();
    assert.deepEqual(saved.event.entries.map(e=>e.invoice),['P-102']);
    assert.deepEqual((await state()).invoices.map(i=>i.balance),[700,100]);
    const movements = desk.locator('[data-action=acc-payments-view][data-value=movements]');
    await movements.locator('xpath=ancestor::details[1]').locator('summary').click();
    await movements.click();
    for (const ref of ['LEGACY','PICK']) await desk.locator('tbody [data-action=detail][data-value="'+ref+'"]').waitFor();
    assert.doesNotMatch(await desk.innerText(),/NaN|undefined|Infinity/);
  });
