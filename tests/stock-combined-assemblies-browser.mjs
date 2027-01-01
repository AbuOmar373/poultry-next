import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('معاينة الدمج وتعطيله وخصم المخزون من خطة منتجين وتنفيذها من الهاتف',
  'combined-web',async({page,origin,post})=>{
    const date='2025-03-01',query='?month=2025-03';
    await post('settings',{name:'مزرعة الواحة',start:date});
    await post('locations',{code:'DONE',name:'مستودع الإنتاج التام'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,base,left,right,finished,other]=(await state()).inventory.map(i=>i.code);
    for (const [item,qty] of [[raw,7],[base,1]])
      await post('event',{event:{type:'open_stock',date,ref:'OPEN-'+item,item,location:'MAIN',qty,amount:qty*10}});
    const bom=(code,item,lines)=>post('inventory/document',{kind:'stock-bom',code,version:0,
      values:{date,action:'submit',item,qty:1,lines}});
    await bom('BASE',base,[{item:raw,qty:1}]);
    await bom('LEFT',left,[{item:base,qty:1,child:'BASE'}]);
    await bom('RIGHT',right,[{item:base,qty:2,child:'BASE'}]);
    await bom('TOP',finished,[{item:left,qty:1,child:'LEFT'},{item:right,qty:1,child:'RIGHT'}]);
    await bom('SECOND',other,[{item:base,qty:1,child:'BASE'}]);
    const desk=page.locator('.stock-workspace');
    const form=page.locator('#dialog[open] form[id^="stock-production-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    const action=key=>desk.locator('[data-action="stock-production-'+key+'"]');
    const save=async()=>{
      assert.deepEqual(await form.evaluate(el=>[...el.querySelectorAll(':invalid')].map(i=>i.name)),[]);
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
    await page.goto(origin+'/stock/work-order'+query,{waitUntil:'domcontentloaded'});
    await action('edit').first().click();
    await input('code').fill('PLAN');
    await input('date').fill(date);
    await input('bom').selectOption('TOP');
    await input('qty').fill('2');
    await input('multiLevel').selectOption('separate');
    await input('skipTransfer').selectOption('yes');
    await input('source').selectOption('MAIN');
    await input('target').selectOption('DONE');
    await input('reserve').selectOption('yes');
    const combine=input('combineSubassemblies'),preview=form.locator('[data-order-preview]');
    await preview.getByText('مستويات التصنيع',{exact:true}).waitFor();
    const sharedRows=preview.getByText('BASE',{exact:true});
    assert.equal(await combine.inputValue(),'yes');
    assert.equal(await sharedRows.count(),1);
    await combine.selectOption('no');
    assert.equal(await sharedRows.count(),2);
    await combine.selectOption('yes');
    assert.equal(await sharedRows.count(),1);
    await form.locator('[data-add-product]').click();
    assert.equal(await form.locator('[data-product-index]').count(),1);
    await input('extraBom0').selectOption('SECOND');
    await input('extraQty0').fill('2');
    await input('extraTarget0').selectOption('MAIN');
    assert.equal(await input('skipAvailable').inputValue(),'no');
    await input('skipAvailable').selectOption('yes');
    assert.equal(await sharedRows.count(),1);
    const root=await save();
    const orders=(await state()).stockRecords.filter(r=>r.kind==='stock-work-order');
    assert.equal(orders.length,5);
    const shared=orders.find(o=>o.bom==='BASE');
    const second=orders.find(o=>o.bom==='SECOND');
    assert.deepEqual(root.planOrders,[second.code]);
    assert.equal(second.target,'MAIN');
    assert.equal(shared.requiredQty,'7');
    assert.deepEqual(new Set(shared.parentOrders),new Set([...root.childOrders,second.code]));
    const open=async code=>{
      await desk.locator('a.stock-text').filter({hasText:new RegExp('^'+code+'$')}).first().click();
      await page.waitForURL(url=>url.searchParams.get('ref')===code);
      await desk.getByText('مستويات التصنيع',{exact:true}).first().waitFor();
    };
    await open(shared.parentOrders[1]);
    await desk.getByText('بانتظار التجميعات الفرعية',{exact:true}).first().waitFor();
    assert.equal(await action('receive').count(),0);
    await open(shared.code);
    const sharedRow=desk.locator('tr').filter({has:page.getByText(shared.code,{exact:true})});
    for (const parent of shared.parentOrders) await sharedRow.getByText(parent,{exact:true}).first().waitFor();
    await page.setViewportSize({width:390,height:844});
    const finish=async qty=>{
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await action('receive').click();
      assert.equal(await input('qty').inputValue(),String(qty));
      await input('date').fill(date);
      const done=await save();
      assert.equal(done.status,'completed');
      assert.equal(done.produced,String(qty));
    };
    await finish(7);
    for (const code of [...shared.parentOrders,root.code]) {
      await open(code);
      await finish(2);
    }
    const inventory=(await state()).inventory;
    const stock=code=>inventory.find(i=>i.code===code);
    for (const code of [raw,base,left,right]) assert.equal(stock(code).qty,0);
    assert.equal(stock(finished).locations.DONE,2000);
    assert.equal(stock(finished).value,6000);
    assert.equal(stock(other).locations.MAIN,2000);
    assert.equal(stock(other).value,2000);
  },{timeout:150000});
