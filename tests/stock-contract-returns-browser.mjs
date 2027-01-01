import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('إرجاع المقبول والمرفوض في سند واحد مع تتبّع المنتجات الثانوية والأجرة وعكس السند من الهاتف',
  'contract-return-web',async({page,origin,post})=>{
    const date='2025-03-01',query='?month=2025-03',kind='stock-subcontract-order';
    await post('settings',{name:'مزرعة الواحة',start:date});
    for (const code of ['DONE','VENDOR','REJECT']) await post('locations',{code,name:code});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,product,side]=(await state()).items;
    const doc=(kind,code,values,version=0)=>post('inventory/document',{kind,code,version,values});
    for (const [item,batch] of [[product,'FG'],[side,'SIDE']]) {
      await post('items',{...item,originalCode:item.code,hasSerialNo:true,hasBatchNo:true});
      await doc('stock-batch',batch,{item:item.code,manufactured:date,expiry:'2025-12-31'});
    }
    const tracking=(batch,serials)=>[{batch,serials}];
    await post('event',{event:{type:'open_stock',date,item:raw.code,location:'MAIN',qty:4,amount:40,ref:'OPEN'}});
    await doc('stock-bom','BASE',{date,action:'submit',item:product.code,qty:1,lines:[{item:raw.code,qty:1}],
      secondary:[{item:side.code,qty:1,type:'by-product',valuation:'percent',percent:10}]});
    await doc(kind,'ORDER',{date,action:'submit',supplier:'المصنع',rate:3,bom:'BASE',qty:4,
      source:'MAIN',target:'DONE',wip:'VENDOR'});
    await doc(kind,'ORDER',{date,action:'transfer',qty:4},1);
    await doc(kind,'ORDER',{date,action:'receive',qty:4,tracking:tracking('FG','FG1 FG2'),
      rejectedQty:2,rejectedLocation:'REJECT',rejectedTracking:tracking('FG','FG3 FG4'),
      secondary:[{item:side.code,tracking:tracking('SIDE','S1 S2 S3 S4')}]},2);
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form[id^="stock-production-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    const serials=key=>form.locator('[data-return-part="'+key+'"] [data-track-serials]');
    const action=key=>desk.locator('[data-action="stock-production-'+key+'"]');
    const close=()=>page.locator('#dialog[open] .dialog-head [data-action="close-dialog"]').click();
    const valid=()=>form.evaluate(f=>f.checkValidity());
    const save=async()=>{
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(el=>el.name)),[]);
      const before=await desk.elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    };
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+'/stock/subcontracting-order'+query+'&ref=ORDER',{waitUntil:'domcontentloaded'});
    await action('return-products').click();
    await input('date').fill(date);
    await input('reason').fill('تصحيح الشحنة');
    await input('qty').fill('0');
    await input('rejectedQty').fill('0');
    assert(!await valid());
    await input('qty').fill('3');
    assert(!await valid());
    await input('qty').fill('1');
    await input('rejectedQty').fill('1');
    assert.equal(await serials('accepted').inputValue(),'FG1');
    assert.equal(await serials('rejected').inputValue(),'FG3');
    assert.equal(await serials('secondary').inputValue(),'S1\nS2');
    await serials('accepted').fill('FG4');
    assert(!await valid());
    await serials('accepted').fill('FG2');
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const returned=await save();
    const voucher=returned.operations.at(-1);
    assert.deepEqual([voucher.action,voucher.goodQty,voucher.rejectedQty,voucher.serviceCredit],
      ['return-products','1','1','6']);
    assert.deepEqual(voucher.tracking[0].serials,['FG2']);
    assert.equal(voucher.secondary[0].goodQty,'2');
    await action('return-slip').click();
    const slip=page.locator('#dialog[open] .stock-paper');
    await slip.locator('[data-action="stock-print"]').waitFor();
    const text=await slip.innerText();
    for (const label of ['FG2','FG3','S1','S2','تصحيح الشحنة',voucher.ref,voucher.creditRef]) assert(text.includes(label),label);
    await close();
    await action('return-products').click();
    assert.equal(await input('qty').getAttribute('max'),'1');
    assert.equal(await input('rejectedQty').getAttribute('max'),'1');
    assert.equal(await serials('accepted').inputValue(),'FG1');
    assert.equal(await serials('rejected').inputValue(),'FG4');
    assert.equal(await serials('secondary').inputValue(),'S3\nS4');
    await close();
    await action('reverse').click();
    await input('reason').fill('عكس الإرجاع');
    const reversed=await save();
    assert.deepEqual([reversed.produced,reversed.pendingRejected],['2','2']);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  },{timeout:135000});

itemBrowserTest('تحصيل جزء من أجرة المقاول المدفوعة في البنك ومطابقة الرصيد مع فاتورة ثانية من الهاتف',
  'contract-refund-web',async({page,origin,post,submit})=>{
    const date='2025-03-01',query='?month=2025-03',kind='stock-subcontract-order';
    await post('settings',{name:'مزرعة الواحة',start:date});
    for (const code of ['DONE','VENDOR']) await post('locations',{code,name:code});
    await post('accounts',{code:'119',name:'حساب البنك',group:'asset',cash:true,accountType:'Bank'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,product]=(await state()).items;
    const event=values=>post('event',{event:{date,...values}});
    const doc=(version,values)=>post('inventory/document',{kind,code:'ORDER',version,values:{date,...values}});
    await event({type:'open_stock',item:raw.code,location:'MAIN',qty:4,amount:40,ref:'OPEN'});
    await event({type:'capital',amount:8,ref:'FUND'});
    await post('inventory/document',{kind:'stock-bom',code:'BASE',version:0,values:{date,action:'submit',
      item:product.code,qty:1,lines:[{item:raw.code,qty:1}]}});
    await doc(0,{action:'submit',supplier:'المصنع',rate:3,bom:'BASE',qty:4,source:'MAIN',target:'DONE',wip:'VENDOR'});
    await doc(1,{action:'transfer',qty:4});
    await doc(2,{action:'receive',qty:4});
    const order=s=>s.stockRecords.find(r=>r.kind===kind && r.code==='ORDER');
    const invoice=order(await state()).operations.at(-1).expenseRef;
    await event({type:'pay',ref:'PAID',invoice,amount:8});
    await event({type:'expense',ref:'SECOND',amount:5,party:'المصنع',admin:'yes',costItemId:'services'});
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+'/stock/subcontracting-order'+query+'&ref=ORDER',{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace');
    const action=key=>desk.locator('[data-action="stock-production-'+key+'"]');
    const form=page.locator('#dialog[open] form');
    const input=name=>form.locator('[name="'+name+'"]');
    const save=async path=>{
      const old=await desk.elementHandle();
      await submit(form,path);
      await page.waitForFunction(el=>!el.isConnected,old);
      await old.dispose();
    };
    await action('return-products').click();
    await input('date').fill(date);
    await input('reason').fill('إرجاع مقبول');
    assert.match(await form.locator('[data-return-credit]').innerText(),/رصيد لدى المقاول/);
    await save('inventory/document');
    const returned=order(await state()).operations.at(-1);
    assert.deepEqual([returned.serviceCredit,returned.supplierCredit],['12','8']);
    await action('refund-fee').click();
    await input('cashAccount').selectOption('119');
    await input('date').fill('2025-03-02');
    await input('amount').fill('9');
    assert.equal(await form.evaluate(f=>f.checkValidity()),false);
    await input('amount').fill('3');
    await input('ref').fill('RF-BANK');
    await save('collections/refund-advance');
    assert.equal((await state()).balances['119'],300);
    await action('match-fee').click();
    assert.equal(await input('invoice').inputValue(),'SECOND');
    assert.equal(Number(await input('amount').inputValue()),5);
    await input('date').fill('2025-03-03');
    await input('ref').fill('OFFSET');
    await save('collections/allocate-advance');
    const after=await state();
    assert.equal(after.collections.advances.find(r=>r.ref===returned.creditRef).balance,0);
    assert.equal(after.invoices.find(i=>i.ref==='SECOND').balance,0);
    assert.equal(await action('refund-fee').count(),0);
    assert.match(await desk.innerText(),/RF-BANK/);
    assert.match(await desk.innerText(),/OFFSET/);
    await desk.locator('[data-action="void"][data-value="RF-BANK"]').click();
    await input('reason').fill('تصحيح حساب الاستلام');
    await save('void');
    await action('refund-fee').click();
    assert.equal(Number(await input('amount').inputValue()),3);
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
  },{timeout:135000});
