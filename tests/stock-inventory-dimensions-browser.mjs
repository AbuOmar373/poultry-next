import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تصنيف قيود الصنف حسب الرف ومراجعة فروق التقييم وإسناد الحركات السابقة',
  'inventory-dim-web',async({page,origin,post,submit})=>{
    const date='2025-03-01', prefix='stock-inventory-dimension-';
    await post('settings',{start:date,name:'مزرعة الأبعاد'});
    await post('locations',{code:'SILO',name:'الصومعة'});
    await post('event',{event:{type:'purchase',date,ref:'OLD-STOCK',item:'F01',location:'MAIN',
      party:'المورد',qty:2,price:10}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const open=(view,filters='')=>page.goto(origin+'/stock/'+view+'?month=2025-03'+filters,{waitUntil:'domcontentloaded'});
    const action=name=>desk.locator('[data-action="'+prefix+name+'"]');
    const field=name=>form.locator('[name="'+name+'"]');
    async function save(path='inventory/document') {
      const before=await desk.elementHandle();
      const request=await submit(form,path);
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return request;
    }
    await open('dimension-valuation');
    await action('edit').click();
    await field('code').fill('RACK');
    await field('name').fill('الرف');
    await field('mandatory').selectOption('yes');
    assert.equal(await field('validateNegative').inputValue(),'yes');
    await field('optionCode0').fill('A');
    await field('optionName0').fill('الرف الأول');
    await form.locator('[data-add-option]').click();
    await field('optionCode1').fill('B');
    await field('optionName1').fill('الرف الثاني');
    const axis=await save();
    assert.equal(axis.kind,'stock-inventory-dimension');
    assert.deepEqual(axis.values.options.map(o=>o.code),['A','B']);
    await desk.locator('tbody a[href*="type=ledger"]').first().click();
    await action('assign').click();
    await field('inventoryDimensions_allocation_0').selectOption('A');
    const manual=await save();
    assert.equal(manual.values.ref,'OLD-STOCK');
    assert.deepEqual(manual.values.inventoryDimensions,{RACK:'A'});
    // The link is scoped to the unassigned bucket. Clear that filter to edit the assignment.
    await open('dimension-valuation','&type=ledger');
    await action('assign').click();
    await field('operation').selectOption('cancel');
    assert(await field('inventoryDimensions_allocation_0').isHidden());
    await field('reason').fill('مراجعة الرف');
    const cancelled=await save();
    assert.equal(cancelled.code,manual.code);
    assert.equal(cancelled.values.action,'cancel');

    await open('stock-entry');
    async function voucher(code,purpose,day) {
      await desk.locator('[data-action="stock-voucher-edit"]').first().click();
      await field('code').fill(code);
      await field('date').fill(day);
      await field('purpose').selectOption(purpose);
      await field('location').selectOption('MAIN');
      await field('item_0').selectOption('F01');
      await field('qty_0').fill('10');
    }
    async function postDocument() {
      const before=await desk.elementHandle();
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click()]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    }
    await voucher('REC-RACK','stock_receipt','2025-03-02');
    assert(await field('toInventoryDimensions_0_0').isHidden());
    await field('amount_0').fill('100');
    assert(!await form.evaluate(el=>el.checkValidity()));
    await field('inventoryDimensions_0_0').selectOption('A');
    await form.locator('[data-voucher-add]').click();
    await field('item_1').selectOption('F01');
    await field('qty_1').fill('10');
    await field('amount_1').fill('200');
    await field('inventoryDimensions_1_0').selectOption('B');
    const receipt=await postDocument();
    assert.deepEqual(receipt.lines.map(l=>l.inventoryDimensions.RACK),['A','B']);
    await page.setViewportSize({width:390,height:844});
    await voucher('MOVE-RACK','transfer','2025-03-03');
    await field('to').selectOption('SILO');
    await field('qty_0').fill('2');
    await field('inventoryDimensions_0_0').selectOption('B');
    await field('toInventoryDimensions_0_0').selectOption('A');
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const transfer=await postDocument();
    assert.deepEqual(transfer.lines[0].toInventoryDimensions,{RACK:'A'});

    await desk.locator('[data-action=event][data-value=transfer]').first().click();
    await field('date').fill('2025-03-04');
    await field('ref').fill('QUICK-MOVE');
    await field('item').selectOption('F01');
    await field('location').selectOption('MAIN');
    await field('to').selectOption('SILO');
    await field('qty').fill('1');
    await field('inventoryDimensions_event_0').selectOption('A');
    await field('toInventoryDimensions_event_0').selectOption('B');
    const quick=await save('event');
    assert.deepEqual(quick.event.toInventoryDimensions,{RACK:'B'});
    assert(!Object.hasOwn(quick.event,'inventoryDimensions_event_0'));

    await open('dimension-valuation');
    const filters=desk.locator('#stock-filters');
    await filters.locator('[name=status]').selectOption('first');
    await filters.locator('[name=tag]').selectOption('A');
    await filters.locator('[name=location]').selectOption('SILO');
    await filters.locator('button[type=submit]').click();
    await page.waitForURL(/status=first/);
    assert.equal(await desk.locator('tbody tr').count(),1);
    assert(await desk.locator('[data-action=stock-voucher-detail][data-value=MOVE-RACK]').isVisible());
    assert.equal(await action('assign').count(),0);
    assert(await desk.locator('tbody .inventory-variance').first().isVisible());
    const [download]=await Promise.all([page.waitForEvent('download'),action('export').click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert.match(csv,/الرف الأول/);
    assert.match(csv,/SILO/);
    assert(!csv.includes('QUICK-MOVE'));
    assert.equal(csv.split('\r\n').length,2);

    // Work orders consume components on the chosen source rack and put
    // completed items on the output rack. Their ledger tags are read-only.
    const state=await (await page.request.get(origin+'/api/state?month=2025-03')).json();
    const output=state.inventory.find(i=>i.code!=='F01').code;
    await post('inventory/document',{kind:'stock-bom',code:'BOM-RACK',version:0,
      values:{action:'submit',date,item:output,qty:1,lines:[{item:'F01',qty:2}]}});
    await open('work-order');
    const production=op=>desk.locator('[data-action="stock-production-'+op+'"]').first().click();
    await production('edit');
    await field('code').fill('WO-RACK');
    await field('date').fill('2025-03-05');
    await field('bom').selectOption('BOM-RACK');
    await field('qty').fill('1');
    await field('source').selectOption('MAIN');
    await field('target').selectOption('MAIN');
    await field('wip').selectOption('SILO');
    await field('inventoryDimensions_production_0').selectOption('A');
    await field('toInventoryDimensions_production_0').selectOption('B');
    const order=await postDocument();
    assert.deepEqual(order.inventoryDimensions,{RACK:'A'});
    assert.deepEqual(order.toInventoryDimensions,{RACK:'B'});
    await desk.locator('a.stock-text').filter({hasText:'WO-RACK'}).first().click();
    await production('transfer');
    await postDocument();
    await production('receive');
    assert.equal(Number((await postDocument()).produced),1);
    await open('dimension-valuation','&type=ledger&tag=B&item='+encodeURIComponent(output));
    await filters.waitFor();
    assert.equal(await desk.locator('tbody tr').count(),1);
    assert.equal(await action('assign').count(),0);
    assert(await desk.locator('tbody a[href*="/stock/work-order?"][href*="ref=WO-RACK"]').isVisible());
  },{timeout:150000});
