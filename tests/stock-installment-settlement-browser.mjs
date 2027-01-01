import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تحصيل قسط لاحق وحفظ مسودة صرف بخصم تاريخ المرجع والسداد عند اعتماد فاتورة مشتريات',
  'term-payment',async({page,origin,post,submit})=>{
    const date='2025-03-01',month='month=2025-03',supplier='مورد الحبوب';
    await post('settings',{name:'مزرعة البستان',start:date});
    const add=fields=>post('event',{event:{date,...fields}});
    await add({type:'capital',cashAccount:'111',ref:'CAP',amount:'1000'});
    await add({type:'payment_term',ref:'SPLIT',name:'دفعتان',installments:[
      {days:10,percent:40,discountType:'percentage',discount:'2',discountValidity:5},
      {days:20,percent:60,discountType:'amount',discount:'3',discountValidity:10},
    ]});
    const item={item:'F01',location:'MAIN',termRef:'SPLIT',dueDate:'2025-03-21'};
    await add({...item,type:'purchase',party:supplier,ref:'PI',qty:'2',price:'50'});
    await add({...item,type:'sale',product:'item',party:'عميل المزرعة',ref:'SI',qty:'1',price:'100'});
    const state=async()=>(await page.request.get(origin+'/api/state?'+month)).json();
    const invoice=async ref=>(await state()).invoices.find(i=>i.ref===ref);
    const dialog=page.locator('#dialog[open]');
    const field=name=>dialog.locator('[name="'+name+'"]');
    const go=path=>page.goto(origin+'/accounts'+path+'?'+month+(path?'&desk=professional':''),{waitUntil:'domcontentloaded'});
    const amount=async(name,value)=>assert.equal(Number(await field(name).inputValue()),value);
    const valid=async form=>assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(i=>i.name)),[]);
    const balance=async(ref,balances,discount)=>{
      const bill=await invoice(ref);
      assert.deepEqual(bill.paymentSchedule.map(r=>r.balance),balances);
      assert.equal(bill.discounted,discount);
    };

    await go('');
    await page.locator('.acc-shortcuts [data-action=event][data-value=receive]').click();
    const quick=dialog.locator('#event-form[data-type=receive]');
    await field('invoice').selectOption('SI');
    await field('date').fill('2025-03-02');
    await field('ref').fill('RCPT');
    await field('installmentNo').selectOption('2');
    await amount('amount',60);
    const preview=quick.locator('[data-installment-preview]');
    assert.match(await preview.innerText(),/57\.00/);
    await field('amount').fill('61');
    assert.equal(await quick.evaluate(f=>f.checkValidity()),false);
    await field('amount').fill('60');
    await field('date').fill('2025-03-12');
    assert.doesNotMatch(await preview.innerText(),/57\.00/);
    await field('date').fill('2025-03-02');
    await valid(quick);
    const {event}=await submit(quick,'event');
    assert.equal(Number(event.installmentNo),2);
    await balance('SI',[4000,0],300);
    assert.equal((await state()).balances['111'],105700);

    await go('/payments');
    const desk=page.locator('.acc-detail');
    const form=dialog.locator('#acc-payments-entry');
    const row=desk.locator('[data-payment-ref="PAY"]');
    const control=(node,action)=>node.locator('[data-action="acc-payments-'+action+'"]').first().click();
    const installment=form.locator('[data-pe-installment="PI"]');
    await control(desk,'new');
    await field('type').selectOption('pay');
    await field('date').fill('2025-03-12');
    await field('ref').fill('PAY');
    await field('party').fill(supplier);
    await field('cashAccount').selectOption('111');
    await field('amount').fill('');
    await form.locator('[data-pe-outstanding]').click();
    await installment.selectOption('1');
    await amount('amount',40);
    await field('referenceNo').fill('TRX');
    await field('referenceDate').fill('2025-03-06');
    await amount('amount',38);
    assert.match(await form.locator('[data-pe-discount-total]').innerText(),/2\.00/);
    await valid(form);
    const [draft]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/accounting/payment-entry'),
      form.locator('[data-pe-draft]').click(),
    ]);
    assert(draft.ok(),await draft.text());
    assert.equal(Number(draft.request().postDataJSON().event.entries[0].installmentNo),1);
    await form.waitFor({state:'hidden'});
    await row.waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await control(row,'draft');
    assert.equal(await installment.inputValue(),'1');
    await amount('amount',38);
    await valid(form);
    await submit(form,'accounting/payment-entry');
    await balance('PI',[0,6000],200);
    assert.equal((await state()).balances['111'],101900);
    await row.locator('[data-action=acc-payments-open]').first().click();
    const receipt=await dialog.locator('.pe-receipt').innerText();
    for (const text of ['38.00','2.00','40.00']) assert(receipt.includes(text),receipt);

    await go('/purchase-invoices');
    await page.locator('.si-desk [data-action=acc-lines-purchase]').first().click();
    const line=dialog.locator('#acc-lines-purchase');
    await field('date').fill('2025-03-13');
    await field('ref').fill('DIRECT');
    await field('party').fill(supplier);
    await field('termRef').selectOption('SPLIT');
    await field('item_1').selectOption('F01');
    await field('qty_1').fill('1');
    await field('price_1').fill('100');
    await field('includePayment').check();
    await field('cashAccount').selectOption('111');
    await field('installmentNo').selectOption('2');
    await amount('paidAmount',60);
    assert.match(await line.locator('[data-payment-preview]').innerText(),/57\.00/);
    await valid(line);
    const direct=await submit(line,'accounting/purchase-draft');
    assert.equal(Number(direct.payment.installmentNo),2);
    await balance('DIRECT',[4000,0],300);
    assert.equal((await state()).balances['111'],96200);
  });

itemBrowserTest('مطابقة دفعة مقدمة بالقسط اللاحق دون خصم وتسوية القسط الأول من كشف البنك بعد الخصم',
  'terms-bank',async({page,origin,post,submit})=>{
    const date='2025-03-01',party='مورد الحبوب';
    await post('settings',{name:'مزرعة البستان',start:date});
    const add=fields=>post('event',{event:{date,...fields}});
    await add({type:'capital',cashAccount:'111',ref:'CAP',amount:'1000'});
    await add({type:'payment_term',ref:'SPLIT',name:'دفعتان',installments:[
      {days:10,percent:40,discountType:'percentage',discount:'2',discountValidity:5},
      {days:20,percent:60,discountType:'amount',discount:'3',discountValidity:10},
    ]});
    await add({type:'purchase',ref:'PUR',party,qty:'1',item:'F01',location:'MAIN',price:'100',
      termRef:'SPLIT',dueDate:'2025-03-21'});
    await add({type:'advance',ref:'ADV',party,amount:'70',cashAccount:'111',direction:'ap'});
    const state=async()=>(await page.request.get(origin+'/api/state?month=2025-03')).json();
    const invoice=async()=>(await state()).invoices.find(i=>i.ref==='PUR');
    const field=name=>page.locator('#dialog[open] [name="'+name+'"]');
    const go=(view,query='')=>page.goto(origin+'/accounts/'+view+'?month=2025-03&desk=professional'+query,
      {waitUntil:'domcontentloaded'});
    await go('payment-reconciliation');
    await page.locator('[data-action=acc-collections-allocate_advance][data-value=ADV]').first().click();
    await field('ref').fill('MATCH');
    await field('date').fill('2025-03-02');
    await field('invoice').selectOption('PUR');
    await field('installmentNo').selectOption('2');
    assert.equal(await field('amount').inputValue(),'60.00');
    const match=await submit(page.locator('#acc-collections-allocate_advance'),'event');
    assert.equal(Number(match.event.installmentNo),2);
    assert.deepEqual((await invoice()).paymentSchedule.map(r=>r.balance),[4000,0]);
    assert.equal((await state()).collections.advances[0].balance,1000);

    await post('accounting/bank-statement',{cashAccount:'111',currency:'SAR',precision:2,rows:[
      {date:'2025-03-03',reference:'BANK-PAY',amount:-3800},
    ]});
    const id=(await state()).bankFeed.rows[0].id;
    await go('bank-feed','&account=111&bfView=match&bfRow='+id);
    const action=page.locator('[data-bf-focus="'+id+'"] [data-action=acc-feed-payment]').first();
    await action.waitFor({state:'attached'});
    const hidden=action.locator('xpath=ancestor::details[not(@open)]');
    while (await hidden.count()) await hidden.first().locator('summary').first().click();
    await action.click();
    await field('ref').fill('BANK');
    await field('partyRef').selectOption('PUR');
    await field('installmentNo0').selectOption('1');
    const bank=page.locator('#acc-feed-entry');
    assert.equal(await field('invoiceAmount0').inputValue(),'40.00');
    assert.match(await bank.locator('[data-entry-discount]').innerText(),/2\.00/);
    const payment=await submit(bank,'accounting/bank-entry');
    assert.equal(Number(payment.entries[0].installmentNo),1);
    const bill=await invoice();
    assert.deepEqual([bill.paid,bill.discounted,bill.balance],[10000,200,0]);
    assert.equal((await state()).bankFeed.rows[0].remainingAmount,0);
  });

itemBrowserTest('توزيع سند قبض على أقساط من فاتورة واحدة بعملة أجنبية ثم تعديل المسودة والطباعة والإلغاء وإعادة الاعتماد',
  'split-invoice',async({page,origin,post,submit})=>{
    const date='2025-03-01';
    await post('settings',{name:'مزرعة البستان',start:date});
    const add=fields=>post('event',{event:{date,...fields}});
    await add({type:'fx_account',ref:'USD',currency:'USD',precision:2,fxName:'دولار'});
    await add({type:'fx_rate',ref:'RATE',currency:'USD',fxRate:'3.75',purpose:'market'});
    await add({type:'payment_term',ref:'SPLIT',name:'ثلاث دفعات',installments:[
      {days:10,percent:20,discountType:'percentage',discount:'2',discountValidity:5},
      {days:20,percent:30},
      {days:30,percent:50,discountType:'amount',discount:'3',discountValidity:10},
    ]});
    const item={item:'F01',location:'MAIN',qty:'1'};
    await add({...item,type:'purchase',ref:'PI',party:'مورد',price:'50'});
    await add({...item,type:'sale',ref:'SI',product:'item',party:'عميل',price:'100',
      invoiceRateRef:'RATE',termRef:'SPLIT',dueDate:'2025-03-31'});
    const state=async()=>(await page.request.get(origin+'/api/state?month=2025-03')).json();
    const balances=async()=>(await state()).invoices.find(b=>b.ref==='SI').paymentSchedule.map(p=>p.foreign.balance);
    const dialog=page.locator('#dialog[open]');
    const form=dialog.locator('#acc-payments-entry'),desk=page.locator('.acc-detail');
    const field=name=>dialog.locator('[name="'+name+'"]');
    const action=(node,name)=>node.locator('[data-action="acc-payments-'+name+'"]').first().click();
    const row=ref=>desk.locator('[data-payment-ref="'+ref+'"]');
    const amounts=form.locator('[data-pe-invoice="SI"]'),selects=form.locator('[data-pe-installment="SI"]');
    const values=inputs=>inputs.evaluateAll(nodes=>nodes.map(n=>Number(n.value)));
    const verify=async(parts,paid,total)=>{
      assert.deepEqual(await values(selects),parts);
      assert.deepEqual(await values(amounts),paid);
      assert.equal(Number(await field('amount').inputValue()),total);
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(i=>i.name)),[]);
    };
    await page.goto(origin+'/accounts?month=2025-03',{waitUntil:'domcontentloaded'});
    await page.locator('.acc-shortcuts [data-action=event][data-value=receive]').click();
    await field('invoice').selectOption('SI');
    await field('date').fill('2025-03-02');
    await field('ref').fill('SPLIT-1');
    await field('amount').fill('100');
    await dialog.locator('[data-split-payment]').click();
    await form.waitFor();
    assert.equal(await field('ref').inputValue(),'SPLIT-1');
    assert.equal(await field('settlementRateRef').inputValue(),'RATE');
    await verify([1,2,3],[20,30,50],356.25);
    await form.locator('[data-pe-remove="SI"]').nth(1).click();
    await verify([1,3],[20,50],243.75);
    assert(await selects.first().locator('option[value=""]').isDisabled());
    assert(await selects.first().locator('option[value="3"]').isDisabled());
    await form.locator('[data-pe-add="SI"]').click();
    await verify([1,3,2],[20,50,0],243.75);
    await form.locator('[data-pe-all-parts="SI"]').click();
    await verify([1,2,3],[20,30,50],356.25);
    await form.locator('[data-pe-remove="SI"]').nth(1).click();
    await amounts.first().fill('10');
    await amounts.last().fill('30');
    await verify([1,3],[10,30],131.25);
    assert.match(await form.locator('[data-pe-discount-total]').innerText(),/5\.00 USD/);
    assert.match(await form.locator('[data-pe-payment]').first().innerText(),/30\.00 SAR/);
    assert.match(await form.locator('[data-pe-payment]').last().innerText(),/101\.25 SAR/);
    const [draft]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/accounting/payment-entry'),
      form.locator('[data-pe-draft]').click(),
    ]);
    assert(draft.ok(),await draft.text());
    await form.waitFor({state:'hidden'});
    assert.deepEqual(await balances(),[2000,3000,5000]);
    await page.goto(origin+'/accounts/payments?month=2025-03&desk=professional',{waitUntil:'domcontentloaded'});
    await action(row('SPLIT-1'),'draft');
    await verify([1,3],[10,30],131.25);
    await amounts.last().fill('40');
    await verify([1,3],[10,40],168.75);
    const request=await submit(form,'accounting/payment-entry');
    assert.deepEqual(request.event.entries.map(r=>[r.invoice,r.installmentNo,Number(r.amount)]),[['SI',1,10],['SI',3,40]]);
    assert.deepEqual(await balances(),[1000,3000,1000]);
    await action(row('SPLIT-1'),'open');
    const receipt=dialog.locator('.pe-receipt');
    assert.equal(await receipt.locator('tbody tr').filter({hasText:'SI'}).count(),2);
    assert.match(await receipt.innerText(),/138\.75 SAR/);
    await action(dialog,'print');
    assert.match(await dialog.locator('.si-print').innerText(),/30\.00 SAR/);
    await dialog.locator('.dialog-head [data-action=close-dialog]').click();
    await action(row('SPLIT-1'),'open');
    await action(dialog,'cancel');
    await field('reason').fill('تصحيح التوزيع');
    await submit(dialog.locator('#acc-payments-cancel'),'accounting/payment-entry');
    assert.deepEqual(await balances(),[2000,3000,5000]);
    await action(row('SPLIT-1'),'amend');
    await verify([1,3],[10,40],168.75);
    await field('ref').fill('SPLIT-2');
    await amounts.last().fill('25');
    await verify([1,3],[10,25],112.50);
    const revised=await submit(form,'accounting/payment-entry');
    assert.equal(revised.event.amendedFrom,'SPLIT-1');
    assert.deepEqual(await balances(),[1000,3000,2500]);
  });

itemBrowserTest('تسوية حركة بنكية واحدة مع قسطين محددين والتأكد من صافي الخصم',
  'split-bank',async({page,origin,post,submit})=>{
    const date='2025-03-01';
    await post('settings',{name:'مزرعة البستان',start:date});
    const add=fields=>post('event',{event:{date,...fields}});
    await add({type:'capital',cashAccount:'111',ref:'CAP',amount:'1000'});
    await add({type:'payment_term',ref:'SPLIT',name:'دفعتان',installments:[
      {days:10,percent:40,discountType:'percentage',discount:'2',discountValidity:5},
      {days:20,percent:60,discountType:'amount',discount:'3',discountValidity:10},
    ]});
    await add({type:'purchase',ref:'PI',party:'مورد',item:'F01',location:'MAIN',price:'100',qty:'1',
      termRef:'SPLIT',dueDate:'2025-03-21'});
    await post('accounting/bank-statement',{cashAccount:'111',currency:'SAR',precision:2,
      rows:[{date:'2025-03-03',reference:'BANK-PI',amount:-4500}]});
    const state=async()=>(await page.request.get(origin+'/api/state?month=2025-03')).json();
    const id=(await state()).bankFeed.rows[0].id;
    await page.goto(origin+'/accounts/bank-feed?month=2025-03&desk=professional&account=111&bfView=match&bfRow='+id,
      {waitUntil:'domcontentloaded'});
    const action=page.locator('[data-bf-focus="'+id+'"] [data-action=acc-feed-payment]').first();
    await action.waitFor({state:'attached'});
    const hidden=action.locator('xpath=ancestor::details[not(@open)]');
    while (await hidden.count()) await hidden.first().locator('summary').first().click();
    await action.click();
    const bank=page.locator('#acc-feed-entry');
    const field=name=>bank.locator('[name="'+name+'"]');
    await field('ref').fill('B-SPLIT');
    await field('partyRef').selectOption('PI');
    await bank.locator('[data-entry-all-parts]').click();
    assert.equal(await field('invoiceAmount0').inputValue(),'40.00');
    assert.equal(await field('invoiceAmount1').inputValue(),'60.00');
    assert(await bank.locator('[type=submit]').isDisabled());
    await bank.locator('[data-entry-remove-part]').last().click();
    await bank.locator('[data-entry-add-part]').click();
    assert.equal(await field('installmentNo0').inputValue(),'1');
    assert.equal(await field('installmentNo1').inputValue(),'2');
    assert(await field('installmentNo1').locator('option[value="1"]').isDisabled());
    await field('invoiceAmount0').fill('15');
    await field('invoiceAmount1').fill('35');
    assert.match(await bank.locator('[data-entry-discount]').first().innerText(),/13\.00 SAR/);
    assert.match(await bank.locator('[data-entry-discount]').last().innerText(),/32\.00 SAR/);
    const payment=await submit(bank,'accounting/bank-entry');
    assert.deepEqual(payment.entries.map(r=>[r.invoice,r.installmentNo,Number(r.amount)]),[['PI',1,15],['PI',2,35]]);
    const after=await state();
    assert.equal(after.bankFeed.rows[0].remainingAmount,0);
    assert.deepEqual(after.invoices.find(i=>i.ref==='PI').paymentSchedule.map(r=>r.balance),[2500,2500]);
    assert.equal(after.balances['111'],95500);
  });
