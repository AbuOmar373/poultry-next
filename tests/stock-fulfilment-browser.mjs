import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('الاستلام والتسليم قبل الفوترة مع رفض جزئي وفواتير متتابعة ومرتجعات دون تكرار المخزون',
  'stock-fulfil-web', async ({ page, origin, post }) => {
    const query='?month=2025-03';
    await post('settings',{start:'2025-03-01',name:'مزرعة الحبوب'});
    await post('locations',{code:'SILO',name:'مستودع المرفوضات'});
    const state=async()=> (await page.request.get(origin+'/api/state'+query)).json();
    const record=async id=>(await state()).stockRecords.find(r=>r.code===id &&
      ['stock-purchase-receipt','stock-delivery-note'].includes(r.kind));
    const desk=page.locator('.stock-workspace');
    const dialog=page.locator('#dialog[open]');
    const form=dialog.locator('form');
    const input=key=>form.locator('[name="'+key+'"]');
    const open=async view=>{
      await page.goto(origin+'/stock/'+view+query,{waitUntil:'domcontentloaded'});
      await desk.waitFor();
    };
    const action=async (name,code='')=>{
      await desk.locator('[data-action="stock-fulfil-'+name+'"][data-value="'+code+'"]').first().click();
    };
    const save=async (draft=false)=>{
      const before=await desk.elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname==='/api/inventory/document' && r.request().method()==='POST'),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click(),
      ]);
      if (!response.ok()) assert.fail(await response.text());
      await page.waitForFunction(node=>!node.isConnected,before);
      await before.dispose();
      return response.request().postDataJSON().values;
    };
    async function start(code,party,qty,price) {
      await action('edit');
      await input('code').fill(code);
      await input('party').fill(party);
      await input('item_0').selectOption('F01');
      await input('location_0').selectOption('MAIN');
      await input('qty_0').fill(qty);
      await input('price_0').fill(price);
    }
    const item=(await state()).items.find(row=>row.code==='F01');
    await post('items',{...item,originalCode:item.code,inspectionBeforePurchase:true});
    await open('purchase-receipt');
    await start('PR1','شركة الأعلاف','10','5');
    await input('rejectedQty_0').fill('2');
    await input('rejectedLocation_0').selectOption('SILO');
    assert.equal((await save(true)).action,'draft');
    assert.equal((await state()).materialMoves.length,0);
    await action('edit','PR1');
    assert.equal(await input('rejectedQty_0').inputValue(),'2');
    await save();
    assert.equal((await record('PR1')).status,'unbilled');
    assert.equal((await state()).materialMoves.length,2);
    assert.equal(await desk.locator('[data-action="stock-fulfil-bill"]').count(),0);
    await desk.locator('[data-action="stock-tool-inspect"]').first().click();
    assert.equal(await input('movement').inputValue(),JSON.stringify([(await record('PR1')).lines[0].ref,0]));
    assert.equal(await input('qty').inputValue(),'10');
    await input('inspection').fill('سلامة العبوة');
    await input('result').selectOption('accepted');
    await save();
    await action('bill','PR1');
    await input('ref').fill('B1');
    await input('qty_0').fill('4');
    await input('taxRate_0').fill('15');
    await input('supplierBill').fill('SUP-001');
    assert.equal((await save()).lines[0].taxRate,'15');
    assert.equal((await record('PR1')).status,'partial');
    assert.equal((await state()).invoices.find(i=>i.ref==='B1').total,2300);
    await action('bill','PR1');
    assert.equal(await input('qty_0').inputValue(),'6');
    await input('ref').fill('B2');
    assert.equal((await save()).lines[0].taxRate,undefined);
    assert.equal((await record('PR1')).status,'billed');
    assert.equal((await state()).materialMoves.length,2);
    await action('return','PR1');
    await input('qty_0').fill('2');
    await input('ref').fill('RJ1');
    assert.equal((await save()).lines[0].rejected,true);
    assert.equal((await record('PR1')).lines[0].rejectedReturned,'2');
    await action('view','PR1');
    assert.match(await dialog.innerText(),/SUP-001/);
    assert(await dialog.locator('a[href*="voucher=B1"]').count());
    await dialog.locator('[data-action="stock-fulfil-cancel-bill"]').last().click();
    await input('reason').fill('تعديل الفاتورة الثانية');
    await save();
    assert.equal((await record('PR1')).lines[0].billed,'4');
    await page.setViewportSize({width:390,height:844});
    await open('delivery-note');
    await start('DN1','مزرعة أخرى','3','10');
    const overflow=await form.evaluate(el=>{
      const bounds=el.getBoundingClientRect();
      if (el.scrollWidth<=el.clientWidth+1) return [];
      return [...el.querySelectorAll('*')].filter(n=>n.offsetWidth && (n.getBoundingClientRect().left<bounds.left-1 ||
        n.getBoundingClientRect().right>bounds.right+1)).map(n=>[n.tagName,n.className,n.getBoundingClientRect().x,n.offsetWidth]).slice(0,10);
    });
    assert.deepEqual(overflow,[]);
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await save();
    const moves=(await state()).materialMoves.length;
    await action('bill','DN1');
    await input('ref').fill('SI1');
    await input('qty_0').fill('2');
    await input('taxRate_0').fill('0');
    assert.equal((await save()).lines[0].taxRate,'0');
    assert.equal((await state()).materialMoves.length,moves);
    assert.equal((await record('DN1')).status,'partial');
    await action('return','DN1');
    await input('qty_0').fill('1');
    await input('ref').fill('DR1');
    await save();
    const delivery=await record('DN1');
    assert.equal(delivery.status,'billed');
    assert.equal(delivery.lines[0].returned,'1');
    assert.equal((await state()).materialMoves.length,moves+1);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await open('purchase-receipt');
    await start('PR2','شركة الأعلاف','1','3');
    await input('qty_0').fill('0');
    assert(await input('price_0').isDisabled());
    await input('rejectedQty_0').fill('1');
    await input('rejectedLocation_0').selectOption('SILO');
    await save();
    assert.equal((await record('PR2')).status,'rejected');
    assert.equal(await desk.locator('[data-action="stock-fulfil-bill"][data-value="PR2"]').count(),0);
    await action('return','PR2');
    await input('qty_0').fill('1');
    await save();
    assert.equal((await record('PR2')).status,'returned');
  },{timeout:135000});
