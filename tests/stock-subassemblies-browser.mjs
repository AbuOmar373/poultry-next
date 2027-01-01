import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('معاينة أوامر التجميع الفرعية والتصنيع من أعمق مستوى حتى المنتج التام',
  'assembly-web',async({page,origin,post})=>{
    const date='2025-03-01',query='?month=2025-03';
    await post('settings',{name:'مزرعة الواحة',start:date});
    await post('locations',{code:'DONE',name:'مستودع الإنتاج التام'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,base,part,finished]=(await state()).inventory.map(i=>i.code);
    await post('event',{event:{type:'open_stock',date,ref:'OPEN',item:raw,location:'MAIN',qty:10,amount:100}});
    const bom=(code,item,line,fields={})=>post('inventory/document',{kind:'stock-bom',code,version:0,
      values:{date,action:'submit',item,qty:1,lines:[line],...fields}});
    await bom('BASE',base,{item:raw,qty:1},{lossPercent:20});
    await bom('MID',part,{item:base,qty:1,child:'BASE'});
    await bom('TOP',finished,{item:part,qty:1,child:'MID'});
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
    await input('code').fill('WO');
    await input('date').fill(date);
    await input('bom').selectOption('BASE');
    await input('multiLevel').selectOption('separate');
    assert(!(await input('qty').evaluate(el=>el.validity.valid)));
    await input('bom').selectOption('TOP');
    await input('qty').fill('8');
    await input('skipTransfer').selectOption('yes');
    await input('source').selectOption('MAIN');
    await input('target').selectOption('DONE');
    await input('reserve').selectOption('yes');
    const preview=form.locator('[data-order-preview]');
    await preview.getByText('مستويات التصنيع',{exact:true}).waitFor();
    for (const label of ['MID','BASE']) await preview.getByText(label,{exact:true}).first().waitFor();
    const root=await save();
    assert.equal(root.subassemblies,true);
    assert.deepEqual(root.childOrders,['WO-S001']);
    const initial=await state();
    const orders=initial.stockRecords.filter(r=>r.kind==='stock-work-order');
    assert.equal(orders.length,3);
    assert.equal(initial.materialMoves.length,1);
    const middle=orders.find(o=>o.bom==='MID'),leaf=orders.find(o=>o.bom==='BASE');
    assert.equal(leaf.parentOrder,middle.code);
    const open=async code=>{
      await desk.locator('a.stock-text').filter({hasText:new RegExp('^'+code+'$')}).first().click();
      await page.waitForURL(url=>url.searchParams.get('ref')===code);
      await desk.getByText('مستويات التصنيع',{exact:true}).first().waitFor();
    };
    for (const code of [root.code,middle.code]) {
      await open(code);
      await desk.getByText('بانتظار التجميعات الفرعية',{exact:true}).first().waitFor();
      assert.equal(await action('receive').count(),0);
    }
    await page.setViewportSize({width:390,height:844});
    const finish=async(row,qty,extra,produced)=>{
      await open(row.code);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      await action('receive').click();
      assert.equal(await input('qty').inputValue(),String(qty));
      await input('date').fill(date);
      await input('extra').fill(String(extra));
      const done=await save();
      assert.equal(done.status,'completed');
      assert.equal(done.produced,String(produced));
      return (await state()).inventory;
    };
    let inventory=await finish(leaf,10,1,8);
    const stock=code=>inventory.find(i=>i.code===code);
    assert.equal(stock(raw).qty,0);
    assert.equal(stock(base).locations.MAIN,8000);
    assert.equal(stock(base).value,10100);
    inventory=await finish(middle,8,2,8);
    assert.equal(stock(base).qty,0);
    assert.equal(stock(part).locations.MAIN,8000);
    assert.equal(stock(part).value,10300);
    inventory=await finish(root,8,3,8);
    assert.equal(stock(part).qty,0);
    assert.equal(stock(finished).locations.DONE,8000);
    assert.equal(stock(finished).value,10600);
  },{timeout:150000});
