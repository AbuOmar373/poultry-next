import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('معاينة توريد التجميعة وإسناد المتبقي للمقاول ثم الاستلام وتنفيذ الأمر من الهاتف',
  'sourcing-web',async({page,origin,post})=>{
    const date='2025-03-01',due='2025-03-03',end='2025-03-05',query='?month=2025-03';
    await post('settings',{name:'مزرعة الواحة',start:date});
    await post('locations',{code:'DONE',name:'مستودع الإنتاج التام'});
    await post('locations',{code:'VENDOR',name:'عهدة المقاول'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,base,finished]=(await state()).inventory.map(i=>i.code);
    const record=(kind,code,values,version=0)=>post('inventory/document',{kind,code,version,values});
    await post('event',{event:{type:'open_stock',date,item:raw,location:'MAIN',qty:3,amount:30,ref:'OPEN'}});
    const supplier='مصنع الواحة';
    await record('stock-item',base,{subcontract:{supplier,warehouse:'VENDOR',rate:2,leadDays:2}});
    await record('stock-bom','BASE',{date,action:'submit',item:base,qty:1,lines:[{item:raw,qty:1}]});
    await record('stock-bom','TOP',{date,action:'submit',item:finished,qty:1,lines:[{item:base,child:'BASE',qty:1}]});
    for (const [code,requiredBy] of [['IN-TIME',due],['LATE','2025-03-11']]) {
      await record('stock-request',code,{action:'submit',purpose:'purchase',date,requiredBy,lines:[{item:base,location:'MAIN',qty:2}]});
    }
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form[id^="stock-production-"]');
    const input=name=>form.locator('[name="'+name+'"]');
    const action=key=>desk.locator('[data-action="stock-production-'+key+'"]');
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
    const open=async(code,view)=>{
      await desk.locator('a.stock-text[href*="/stock/'+view+'"]').filter({hasText:new RegExp('^'+code+'$')}).first().click();
      await page.waitForURL(url=>url.pathname==='/stock/'+view && url.searchParams.get('ref')===code);
    };
    await page.goto(origin+'/stock/work-order'+query,{waitUntil:'domcontentloaded'});
    await action('edit').first().click();
    await input('code').fill('PLAN');
    await input('date').fill(date);
    await input('bom').selectOption('TOP');
    await input('qty').fill('5');
    await input('multiLevel').selectOption('separate');
    await input('skipTransfer').selectOption('yes');
    await input('source').selectOption('MAIN');
    await input('target').selectOption('DONE');
    await input('reserve').selectOption('yes');
    const contracts=form.locator('[data-plan-contracts]'),supplies=form.locator('[data-plan-incoming]');
    assert.equal(await input('subcontractMode').inputValue(),'auto');
    assert((await contracts.innerText()).includes(supplier));
    await input('subcontractMode').selectOption('internal');
    assert.equal(await contracts.count(),0);
    await input('subcontractMode').selectOption('auto');
    await input('includeIncoming').selectOption('yes');
    assert.equal(await input('skipAvailable').inputValue(),'yes');
    assert(!(await supplies.innerText()).includes('IN-TIME'));
    await input('plannedStart').fill(due);
    assert((await supplies.innerText()).includes('IN-TIME'));
    assert(!(await supplies.innerText()).includes('LATE'));
    assert((await contracts.innerText()).includes(end));
    const leader=await save();
    const [contract]=leader.childOrders;
    const child=(await state()).stockRecords.find(r=>r.code===contract && r.kind==='stock-subcontract-order');
    assert.equal(child.supplier,supplier);
    assert(child.servicePurchase);
    assert.deepEqual(leader.servicePurchases,[child.servicePurchase]);
    assert.equal(child.qty,'3');
    assert.equal(child.plannedEnd,end);
    assert.equal(leader.lines[0].incoming[0].code,'IN-TIME');
    await open('PLAN','work-order');
    await desk.locator('a.stock-text[href*="/stock/subcontract-purchase"]').filter({hasText:child.servicePurchase}).waitFor();
    await desk.getByText('بانتظار التوريدات',{exact:true}).first().waitFor();
    assert.equal(await action('receive').count(),0);
    await desk.locator('a[href*="/stock/material-request"]').filter({hasText:'IN-TIME'}).waitFor();
    await page.setViewportSize({width:390,height:844});
    await open(contract,'subcontracting-order');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await action('transfer').click();
    await input('date').fill(due);
    assert.equal((await save()).transferred,'3');
    await action('receive').click();
    await input('date').fill(end);
    await input('supplierBill').fill('BILL');
    const receipt=await save();
    assert.equal(receipt.produced,'3');
    assert.equal(Number(receipt.operations.at(-1).extra),6);
    await open(child.servicePurchase,'subcontract-purchase');
    await desk.getByText('BILL',{exact:true}).first().waitFor();
    const expense=receipt.operations.at(-1).expenseRef;
    await desk.getByText(expense,{exact:true}).first().waitFor();
    assert.equal(await desk.locator('[data-action=settle]').count(),0);
    assert.equal(await action('receive').count(),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const [file]=await Promise.all([page.waitForEvent('download'),desk.locator('[data-action=stock-contract-purchase-csv]').click()]);
    const contents=await readFile(await file.path(),'utf8');
    for (const ref of [child.servicePurchase,contract,expense,'BILL']) assert(contents.includes(ref));
    await desk.locator('a[href*="/stock/subcontract-purchase"]').filter({hasText:'رجوع'}).click();
    await desk.locator('#stock-filters [name=supplier]').selectOption(supplier);
    await desk.locator('#stock-filters button[type=submit]').click();
    await open(child.servicePurchase,'subcontract-purchase');
    await open('PLAN','work-order');
    assert.equal(await action('receive').count(),0);
    await post('event',{event:{type:'purchase',date:end,item:base,location:'MAIN',qty:2,price:10,
      party:'مورد محلي',ref:'DELIVERY'}});
    await record('stock-request','IN-TIME',{action:'fulfill',ref:'DELIVERY'},1);
    await page.reload({waitUntil:'domcontentloaded'});
    await action('receive').click();
    await input('date').fill(end);
    assert.equal((await save()).produced,'5');
    const inventory=(await state()).inventory;
    assert.equal(inventory.find(i=>i.code===finished).locations.DONE,5000);
    assert.equal(inventory.find(i=>i.code===finished).value,5600);
    assert.equal(inventory.find(i=>i.code===base).qty,0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  },{timeout:150000});
