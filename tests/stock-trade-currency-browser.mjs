import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('توريث عملة الأمر وشروط السداد وتعديل سعر الفاتورة وتجميع إشعارات بعملة واحدة',
  'trade-fx-web',async({page,origin,post})=>{
    const date='2025-03-01',month='?month=2025-03',currency='USD';
    await post('settings',{name:'مزرعة البستان',start:date});
    const event=fields=>post('event',{event:{date,...fields}});
    await event({type:'fx_account',ref:'WALLET',currency,precision:2,fxName:'الدولار'});
    for (const [ref,purpose,fxRate,day=date] of [['MARKET','market','4'],['BUY','buy','3.75'],
      ['SELL','sell','5'],['LATER','market','6','2025-03-16']])
      await event({type:'fx_rate',ref,currency,purpose,fxRate,date:day});
    await event({type:'payment_term',ref:'SPLIT',name:'دفعتان',installments:[{days:0,percent:25},{days:15,percent:75}]});
    await post('inventory/document',{kind:'stock-price',code:'PRICE',version:0,
      values:{item:'F01',list:'الأعلاف',from:date,buying:true,rate:'15'}});
    const state=async()=>(await page.request.get(origin+'/api/state'+month)).json();
    const record=async code=>(await state()).stockRecords.find(r=>r.code===code);
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const input=name=>form.locator('[name="'+name+'"]');
    const action=(name,value='')=>desk.locator('[data-action="stock-'+name+'"][data-value="'+value+'"]').first().click();
    const goto=async path=>{
      await page.goto(origin+'/stock/'+path+month,{waitUntil:'domcontentloaded'});
      await desk.waitFor();
    };
    async function save() {
      const previous=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(c=>c.name)),[]);
      assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(old=>!old.isConnected,previous);
      await previous.dispose();
      return response.request().postDataJSON().values;
    }
    const term=input('termRef'),rate=input('invoiceRateRef'),payment=input('dueDate');
    const schedule=form.locator('[data-trade-schedule]');
    async function order(code,name,qty,quote) {
      await action('trade-edit');
      await input('code').fill(code);
      await input('party').fill(name);
      await input('date').fill('2025-03-02');
      await payment.fill('2025-03-22');
      await input('currency').selectOption(currency);
      assert.equal(await rate.inputValue(),quote);
      assert.deepEqual(await rate.evaluate(s=>[...s.options].filter(o=>o.value && !o.disabled).map(o=>o.value).sort()),
        ['MARKET',quote].sort());
      await term.selectOption('SPLIT');
      assert.equal(await payment.inputValue(),'2025-03-22');
      await input('item_0').selectOption('F01');
      await input('location_0').selectOption('MAIN');
      await input('qty_0').fill(qty);
    }
    const note=async(order,code,qty)=>{
      await action('fulfil-from-order',order);
      assert(await input('currency').isDisabled());
      assert.equal(await input('currency').inputValue(),currency);
      assert.equal(await term.inputValue(),'SPLIT');
      await input('code').fill(code);
      await input('date').fill('2025-03-04');
      await input('qty_0').fill(qty);
    };
    await page.setViewportSize({width:390,height:844});
    await goto('purchase-order');
    await order('PO','المورّد','4','BUY');
    assert.equal(await input('price_0').inputValue(),'4');
    await rate.selectOption('MARKET');
    assert.equal(await input('price_0').inputValue(),'3.75');
    await rate.selectOption('BUY');
    assert.match(await schedule.innerText(),/2025-03-17/);
    const orderData=await save();
    assert.equal(orderData.invoiceRateRef,'BUY');
    const purchase=await record('PO');
    assert.deepEqual([purchase.currency,purchase.amount,purchase.baseAmount,purchase.termRef],['USD','16','60','SPLIT']);
    await action('trade-bill','PO');
    await input('ref').fill('PI1');
    await input('date').fill('2025-03-04');
    assert.equal(await rate.inputValue(),'BUY');
    await rate.selectOption('MARKET');
    await input('billDate').fill('2025-03-03');
    await input('supplierBill').fill('S-01');
    assert.equal(await payment.inputValue(),'2025-03-18');
    assert(await payment.evaluate(el=>el.readOnly));
    await input('qty_0').fill('2');
    await input('taxRate_0').fill('15');
    assert.match(await schedule.innerText(),/2025-03-18/);
    assert.match(await form.locator('[data-fulfil-total]').innerText(),/USD.*SAR/s);
    const direct=await save();
    assert.equal(direct.termRef,'SPLIT');
    assert.equal(direct.dueDate,undefined);
    const purchaseBill=(await state()).invoices.find(i=>i.ref==='PI1');
    assert.deepEqual([purchaseBill.total,purchaseBill.foreign.total,purchaseBill.dueDate],[3680,920,'2025-03-18']);
    await note('PO','PR','4');
    assert.equal(await rate.inputValue(),'BUY');
    await save();
    await goto('purchase-receipt');
    await action('fulfil-bill','PR');
    await input('ref').fill('PI2');
    await input('date').fill('2025-03-05');
    assert.equal(await input('qty_0').inputValue(),'2');
    await term.selectOption('');
    assert.equal(await payment.inputValue(),'');
    await payment.fill('2025-03-14');
    assert.equal((await save()).termRef,'');
    assert.equal((await state()).invoices.find(i=>i.ref==='PI2').dueDate,'2025-03-14');

    await goto('sales-order');
    const customer='الواحة';
    await order('SO',customer,'3','SELL');
    await input('price_0').fill('6.5');
    await save();
    await note('SO','DN1','1');
    await save();
    await note('SO','DN2','2');
    await rate.selectOption('MARKET');
    await term.selectOption('');
    await save();
    await post('inventory/document',{kind:'stock-delivery-note',code:'BASE',version:0,values:{
      action:'submit',date:'2025-03-05',party:customer,lines:[{item:'F01',location:'MAIN',qty:1,price:30}]}});
    await goto('delivery-note');
    const select=code=>desk.locator('[data-fulfil-select][value="'+code+'"]');
    assert.equal(await select('BASE').count(),0);
    await select('DN1').check();
    await select('DN2').check();
    await action('fulfil-consolidate');
    await input('date').fill('2025-03-08');
    await input('ref').fill('SI');
    assert.equal(await rate.inputValue(),'');
    assert(!await rate.evaluate(el=>el.checkValidity()));
    await rate.selectOption('SELL');
    await term.selectOption('SPLIT');
    assert.equal(await payment.inputValue(),'2025-03-23');
    await save();
    const sale=(await state()).invoices.find(i=>i.ref==='SI');
    assert.deepEqual([sale.total,sale.foreign.total,sale.dueDate],[9750,1950,'2025-03-23']);
    await action('fulfil-view','DN2');
    const paper=page.locator('#dialog[open] .stock-fulfil-paper');
    await paper.locator('details summary').first().click();
    assert.match(await paper.innerText(),/2025-03-23/);
    assert.match(await paper.innerText(),/USD/);
  },{timeout:180000});

itemBrowserTest('اختيار قائمة أسعار أجنبية أصلية لأمر الشراء والاستلام والفاتورة المحاسبية',
  'trade-native-web',async({page,origin,post})=>{
    const date='2025-03-01',month='?month=2025-03',currency='USD';
    await post('settings',{name:'مزرعة الحقول',start:date});
    await post('event',{event:{type:'fx_account',date,ref:'WALLET',currency,precision:2,fxName:'US'}});
    await post('event',{event:{type:'fx_rate',date,ref:'QUOTE',currency,purpose:'market',fxRate:'4'}});
    await post('inventory/document',{kind:'stock-price',code:'BASE',version:0,
      values:{item:'F01',from:date,list:'Local',buying:true,rate:'20'}});
    const goto=path=>page.goto(origin+path+month,{waitUntil:'domcontentloaded'});
    const dialog=page.locator('#dialog[open] form');
    const input=name=>dialog.locator('[name="'+name+'"]');
    const action=name=>page.locator('[data-action="'+name+'"]').first().click();
    async function save() {
      assert.deepEqual(await dialog.evaluate(f=>[...f.querySelectorAll(':invalid')].map(c=>c.name)),[]);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        dialog.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await dialog.waitFor({state:'hidden'});
      return response.request().postDataJSON().values;
    }
    await goto('/stock/price-list-rates');
    await action('stock-extra-price');
    await input('code').fill('USD-LIST');
    await input('item').selectOption('F01');
    await input('buying').selectOption('yes');
    await input('list').fill('Import');
    await input('from').fill(date);
    await input('currency').selectOption(currency);
    await input('rate').fill('7.125');
    assert.equal((await save()).currency,currency);
    for (const [path,name,ref] of [['purchase-order','stock-trade-edit','PO'],['purchase-receipt','stock-fulfil-edit','PR']]) {
      await goto('/stock/'+path);
      await action(name);
      await input('code').fill(ref);
      await input('party').fill('المورّد');
      assert(await input('priceList').locator('option[value="Import"]').isDisabled());
      await input('currency').selectOption(currency);
      await input('priceList').selectOption('Import');
      await input('item_0').selectOption('F01');
      await input('location_0').selectOption('MAIN');
      await input('qty_0').fill('2');
      assert.equal(await input('price_0').inputValue(),'7.125');
      await input('priceList').selectOption('Local');
      assert.equal(await input('price_0').inputValue(),'5');
      await input('priceList').selectOption('Import');
      const body=await save();
      assert.equal(body.priceList,'Import');
      assert.equal(body.invoiceRateRef,'QUOTE');
      assert.equal(JSON.parse(body.lines[0].priceRevision)[0],'USD-LIST');
      if (ref==='PO') {
        await action('stock-fulfil-from-order');
        assert.equal(await input('priceList').count(),0);
        await input('code').fill('PR-FROM-PO');
        assert.equal((await save()).priceList,undefined);
      }
    }
    await goto('/accounts/purchase-invoices');
    await action('acc-lines-purchase');
    await input('invoiceRateRef').selectOption('QUOTE');
    await input('priceList').selectOption('Import');
    await input('item_1').selectOption('F01');
    await input('qty_1').fill('2');
    assert.equal(await input('price_1').inputValue(),'7.125');
    await input('invoiceRateRef').selectOption('');
    assert.equal(await input('priceList').inputValue(),'');
    assert.equal(await input('price_1').inputValue(),'20');
  },{timeout:130000});
