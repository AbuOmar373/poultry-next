import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('فوترة الأمر قبل حركة المخزون ومطابقة الاستلام والتسليم وعكسهما على الهاتف',
  'direct-web',async({page,origin,post})=>{
    const date='2025-03-02',period='?month=2025-03';
    await post('settings',{name:'مزرعة النخيل',start:'2025-03-01'});
    await post('locations',{code:'WEST',name:'المستودع الغربي'});
    const line={item:'F01',location:'MAIN',qty:5,price:10};
    const order=(kind,code,party,lines)=>post('inventory/document',{kind,code,version:0,values:{
      action:'submit',date,dueDate:'2025-03-20',party,lines,
    }});
    await order('stock-purchase-order','PO','مورّد الأعلاف',[line,{...line,location:'WEST',qty:2}]);
    await order('stock-sales-order','SO','الواحة',[{...line,qty:4,price:15}]);
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const action=name=>desk.locator('[data-action="stock-'+name+'"]').first();
    const input=key=>form.locator('[name="'+key+'"]');
    const state=async()=>(await page.request.get(origin+'/api/state'+period)).json();
    const record=async code=>(await state()).stockRecords.find(r=>r.code===code);
    const balance=async()=>(await state()).inventory.find(i=>i.code==='F01').qty;
    const visit=async(path,code)=>{
      await page.goto(origin+'/stock/'+path+period+'&ref='+code,{waitUntil:'domcontentloaded'});
      await desk.locator('h1').filter({hasText:code}).first().waitFor();
    };
    const save=async()=>{
      const before=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(c=>c.name)),[]);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.request().postDataJSON().values;
    };
    const openBill=async(ref,expected)=>{
      await action('trade-bill').click();
      await input('date').fill(date);
      await input('ref').fill(ref);
      await input('dueDate').fill('2025-03-25');
      assert.equal(await input('qty_0').inputValue(),expected);
      assert(await input('price_0').evaluate(el=>el.readOnly));
      assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    };
    const note=async code=>{
      await action('fulfil-from-order').click();
      await input('date').fill(date);
      await input('code').fill(code);
    };
    await page.setViewportSize({width:390,height:844});
    await visit('purchase-order','PO');
    await openBill('PI-1','5');
    await input('pick_1').uncheck();
    assert(await input('qty_1').isDisabled());
    await input('supplierBill').fill('SUP-1');
    await input('qty_0').fill('6');
    assert(await input('qty_0').evaluate(el=>el.validity.rangeOverflow));
    await input('qty_0').fill('3');
    await input('taxRate_0').fill('15');
    assert.deepEqual((await save()).lines,[{index:0,qty:'3',taxRate:'15'}]);
    const purchase=(await record('PO')).lines[0];
    assert.deepEqual([purchase.billed,purchase.awaitingQty,purchase.directAvailable],['3','3','2']);
    assert.equal(await balance(),0);
    const invoice=(await state()).invoices.find(i=>i.ref==='PI-1');
    assert.equal(invoice.total,3450);
    await desk.locator('a[href*="/accounts/day-book?"][href*="voucher=PI-1"]').waitFor();
    assert.equal(await action('trade-cancel').count(),0);
    await note('PR-1');
    await form.locator('[data-fulfil-line]').last().locator('[data-remove]').click();
    await save();
    assert.equal(await balance(),5000);
    assert.equal((await record('PO')).directInvoices[0].lines[0].matchedQty,'3');
    assert.equal(await action('trade-cancel-bill').count(),0);
    await action('fulfil-bill').click();
    assert.equal(await input('qty_0').inputValue(),'2');
    await input('ref').fill('PI-2');
    await input('date').fill(date);
    await save();
    assert.equal((await record('PO')).lines[0].billed,'5');
    assert.equal(await balance(),5000);
    await visit('sales-order','SO');
    await openBill('SI-1','4');
    assert.equal(await input('supplierBill').count(),0);
    await save();
    assert.equal(await balance(),5000);
    assert.equal(await action('trade-bill').count(),0);
    await note('DN-1');
    await save();
    assert.equal(await balance(),1000);
    assert.equal(await action('fulfil-bill').count(),0);
    assert.equal((await record('SO')).status,'completed');
    await action('fulfil-view').click();
    const paper=page.locator('#dialog[open] .stock-fulfil-paper');
    await paper.locator('a[href*="voucher=SI-1"]').waitFor();
    await paper.locator('[data-action="stock-fulfil-cancel"]').click();
    await input('reason').fill('تصحيح التسليم');
    await save();
    assert.equal(await balance(),5000);
    assert.equal((await record('SO')).lines[0].awaitingQty,'4');
    await action('trade-cancel-bill').click();
    await input('date').fill(date);
    await input('reason').fill('تصحيح الفاتورة');
    assert.equal((await save()).ref,'SI-1');
    assert.equal((await record('SO')).lines[0].directAvailable,'4');
    assert.equal(await balance(),5000);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  },{timeout:180000});

itemBrowserTest('يقتصر مرتجع الفاتورة المباشرة على كميات الإشعار المحدد وأرقامه التسلسلية',
  'direct-return-web',async({page,origin,post,submit})=>{
    const month='?month=2025-03',date='2025-03-02',party='المورّد';
    const state=async()=>(await page.request.get(origin+'/api/state'+month)).json();
    const command=(kind,code,version,values)=>post('inventory/document',{kind,code,version,values});
    const url=origin+'/accounts/purchase-invoices'+month+'&desk=professional';
    await post('settings',{name:'مزرعة الوادي',start:'2025-03-01'});
    const item=(await state()).items.find(i=>i.code==='F01');
    await post('items',{...item,originalCode:'F01',hasSerialNo:true,hasBatchNo:true});
    const line={item:'F01',location:'MAIN',qty:3,price:10};
    await command('stock-purchase-order','PO',0,{action:'submit',date,dueDate:'2025-03-10',party,lines:[line]});
    await command('stock-purchase-order','PO',1,{action:'bill',date,ref:'PI',lines:[{index:0,qty:3}]});
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const row=page.locator('.si-desk [data-sales-ref="PI"]').first();
    await row.waitFor();
    const back=row.locator('[data-action="acc-lines-return"]').first();
    assert.equal(await back.count(),0);
    for (const [code,qty,serials,day] of [['PR1',1,'A','2025-03-03'],['PR2',2,'B C','2025-03-04']]) {
      await command('stock-batch',code,0,{item:'F01',manufactured:'2025-03-01',expiry:'2025-06-01'});
      await command('stock-purchase-receipt',code,0,{action:'submit',date:day,party,order:'PO',orderVersion:2,
        lines:[{...line,orderLine:0,qty,tracking:[{batch:code,serials}]}]});
    }
    const ref=code=>(state()).then(s=>s.stockRecords.find(r=>r.kind==='stock-purchase-receipt' && r.code===code).lines[0].ref);
    const first=await ref('PR1'),second=await ref('PR2');
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await back.click();
    const form=page.locator('#dialog[open] #acc-lines-return');
    const input=name=>form.locator('[name="'+name+'"]');
    await input('orderSource').selectOption(first);
    assert.equal(await input('qty').getAttribute('max'),'1');
    await input('qty').fill('2');
    assert(await input('qty').evaluate(el=>el.validity.rangeOverflow));
    await input('orderSource').selectOption(second);
    assert.equal(await input('date').getAttribute('min'),'2025-03-04');
    assert.equal(await input('qty').getAttribute('max'),'2');
    await input('date').fill('2025-03-05');
    await input('qty').fill('1');
    await input('ref').fill('BACK');
    await input('note').fill('تصحيح الكمية');
    const batches=form.locator('[data-track-batch]');
    assert.equal(await batches.locator('option[value=PR1]').count(),0);
    await batches.selectOption('PR2');
    const picker=form.locator('[data-serial-picker]');
    assert.equal(await picker.locator('option[value=A]').count(),0);
    await picker.selectOption('B');
    const result=await submit(form,'event');
    assert.equal(result.event.orderSource,second);
    assert.equal((await state()).materialMoves.at(-1).originNote,second);
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await back.click();
    await input('orderSource').selectOption(second);
    assert.equal(await input('qty').getAttribute('max'),'1');
  },{timeout:120000});
