import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('أوامر الشراء والبيع من المسودة حتى التسليم الجزئي والحجز والمرتجع والفوترة من الهاتف',
  'trade-web',async({page,origin,post})=>{
    const day='2025-03-02',period='?month=2025-03';
    await post('settings',{name:'مزرعة النخيل',start:'2025-03-01'});
    await post('locations',{code:'QA',name:'مستودع المرفوضات'});
    await post('locations',{code:'WEST',name:'المستودع الغربي'});
    await post('inventory/document',{kind:'stock-price',code:'BUY',version:0,
      values:{item:'F01',list:'الأعلاف',from:day,buying:true,rate:'4.5'}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const input=key=>form.locator('[name="'+key+'"]');
    const action=(op,code='')=>desk.locator('[data-action="stock-'+op+'"][data-value="'+code+'"]').first().click();
    const goto=view=>page.goto(origin+'/stock/'+view+period,{waitUntil:'domcontentloaded'});
    const record=async code=>(await (await page.request.get(origin+'/api/state'+period)).json()).stockRecords.find(r=>r.code===code);
    const save=async(draft=false)=>{
      const before=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(c=>c.name)),[]);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    };
    const order=async(code,party,qty)=>{
      await action('trade-edit');
      await input('code').fill(code);
      await input('party').fill(party);
      await input('date').fill(day);
      await input('dueDate').fill('2025-03-20');
      await input('item_0').selectOption('F01');
      await input('location_0').selectOption('MAIN');
      await input('qty_0').fill(qty);
      assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    };
    const note=async(source,code,qty)=>{
      await action('fulfil-from-order',source);
      assert(await input('party').evaluate(c=>c.readOnly));
      assert(await input('item_0').isDisabled());
      assert(await input('location_0').isDisabled());
      assert(await input('price_0').evaluate(c=>c.readOnly));
      assert.equal(await input('qty_0').inputValue(),qty);
      await input('code').fill(code);
      await input('date').fill(day);
    };
    const decide=async(op,code,reason)=>{
      await action('trade-'+op,code);
      await input('date').fill(day);
      if (reason) await input('reason').fill(reason);
      return save();
    };
    const bill=async(code,ref)=>{
      await action('fulfil-bill',code);
      assert(await input('price_0').evaluate(c=>c.readOnly));
      await input('date').fill(day);
      await input('ref').fill(ref);
      await save();
    };
    await page.setViewportSize({width:390,height:844});
    await goto('purchase-order');
    await order('PO-1','مورد الأعلاف','10');
    assert.equal(await input('price_0').inputValue(),'4.5');
    await form.locator('[data-trade-add]').click();
    await input('item_1').selectOption('F01');
    await input('location_1').selectOption('WEST');
    await input('qty_1').fill('2');
    assert.equal(await input('dueDate_0').inputValue(),'');
    assert.equal(await input('dueDate_1').getAttribute('min'),day);
    await input('dueDate_1').fill('2025-03-10');
    const purchase=await save(true);
    assert.equal(purchase.status,'draft');
    assert.equal(purchase.dueDate,'2025-03-20');
    assert.equal(purchase.lines[1].dueDate,'2025-03-10');
    await action('trade-edit','PO-1');
    assert.equal(await input('dueDate_0').inputValue(),'');
    assert.equal(await input('qty_1').inputValue(),'2');
    assert.equal(await input('dueDate_1').inputValue(),'2025-03-10');
    assert.equal((await save()).status,'submitted');
    await desk.getByRole('link',{name:'PO-1',exact:true}).click();
    await desk.locator('[data-action="stock-print"]').first().waitFor();
    const delayed=desk.locator('td .pill.bad').filter({hasText:'2025-03-10'});
    await delayed.waitFor();
    await note('PO-1','PR-1','10');
    await form.locator('[data-fulfil-line]').last().locator('[data-remove]').click();
    await input('qty_0').fill('7');
    await input('rejectedQty_0').fill('4');
    assert(await input('rejectedQty_0').evaluate(c=>c.validity.rangeOverflow));
    await input('rejectedQty_0').fill('1');
    await input('rejectedLocation_0').selectOption('QA');
    const draft=await save(true);
    assert.equal(draft.order,'PO-1');
    assert.equal((await record('PO-1')).lines[0].remaining,'10');
    await action('fulfil-edit','PR-1');
    assert.equal(await input('price_0').inputValue(),'4.5');
    assert.equal((await save()).lines[0].orderLine,0);
    const partial=await record('PO-1');
    assert.deepEqual(partial.lines.map(l=>l.remaining),['3','2']);
    assert.equal(partial.lines[0].rejectedQty,'1');
    await note('PO-1','PR-2','3');
    await form.locator('[data-fulfil-line]').first().locator('[data-remove]').click();
    assert.equal((await save()).lines[0].orderLine,1);
    assert.equal(await delayed.count(),0);
    await bill('PR-1','PI-1');
    assert.equal((await record('PO-1')).lines[0].billed,'7');
    assert.equal((await decide('close','PO-1','انتهى التوريد')).status,'closed');
    assert.equal(await desk.locator('[data-action="stock-fulfil-return"]').count(),0);
    await bill('PR-2','PI-2');
    await goto('sales-order');
    await order('SO-1','مزرعة الوادي','6');
    await input('price_0').fill('7');
    await input('reserve').selectOption('yes');
    assert.equal((await save()).lines[0].reservedQty,'6');
    await desk.getByRole('link',{name:'SO-1',exact:true}).click();
    assert.equal((await decide('release','SO-1')).reserved,false);
    assert.equal((await decide('stop','SO-1','تأجيل التسليم')).status,'stopped');
    assert.equal((await decide('resume','SO-1')).status,'submitted');
    assert.equal((await decide('reserve','SO-1')).reserved,true);
    await note('SO-1','DN-1','6');
    await input('qty_0').fill('4');
    assert.equal((await save()).order,'SO-1');
    assert.equal((await record('SO-1')).lines[0].reservedQty,'2');
    await action('fulfil-return','DN-1');
    await input('date').fill(day);
    await input('ref').fill('RET-1');
    await input('qty_0').fill('1');
    await save();
    await note('SO-1','DN-2','3');
    await save();
    assert.equal((await record('SO-1')).status,'to-bill');
    await bill('DN-1','SI-1');
    await bill('DN-2','SI-2');
    assert.equal((await record('SO-1')).status,'completed');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await desk.getByRole('link',{name:'DN-2',exact:true}).click();
    await desk.locator('a[href*="/stock/sales-order?"][href*="ref=SO-1"]').first().waitFor();
  },{timeout:180000});

itemBrowserTest('إنشاء أمر تصنيع من بند بيع بالكميات والمستودع وحفظ مرجع الأمر في المسودة',
  'trade-work-web',async({page,origin,post})=>{
    const date='2025-03-01',month='?month=2025-03';
    await post('settings',{name:'مزرعة الغد',start:date});
    await post('locations',{code:'DONE',name:'مستودع الإنتاج'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+month)).json();
    const [raw,product]=(await state()).inventory;
    const document=(kind,code,values)=>post('inventory/document',{kind,code,version:0,values});
    await document('stock-bom','BOM-2',{date,action:'submit',item:product.code,qty:1,lines:[{item:raw.code,qty:1}]});
    await document('stock-sales-order','SO-WORK',{action:'submit',date,dueDate:'2025-03-31',party:'الواحة',
      lines:[{item:raw.code,location:'MAIN',qty:8,price:3},{item:product.code,location:'DONE',qty:3,price:12}]});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] #stock-production-edit');
    const input=name=>form.locator('[name="'+name+'"]');
    await page.goto(origin+'/stock/sales-order'+month+'&ref=SO-WORK',{waitUntil:'domcontentloaded'});
    await desk.locator('[data-action="stock-production-from-sale"]').click();
    assert.equal(await input('bom').inputValue(),'BOM-2');
    assert.equal(await input('qty').inputValue(),'3');
    assert.equal(await input('target').inputValue(),'DONE');
    assert((await form.locator('[data-order-preview]').innerText()).includes(product.name));
    await input('code').fill('WO-FROM-SALE');
    await input('source').selectOption('MAIN');
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
      form.locator('[data-draft]').click(),
    ]);
    assert(response.ok(),await response.text());
    const draft=await response.json();
    assert.deepEqual([draft.status,draft.salesOrder,draft.salesOrderLine,draft.item,draft.target,draft.qty],
      ['draft','SO-WORK',1,product.code,'DONE','3']);
    await desk.getByRole('link',{name:'WO-FROM-SALE',exact:true}).waitFor();
  },{timeout:100000});
