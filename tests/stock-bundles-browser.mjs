import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تسعير الحزمة وصرف أرقام المكوّنات في البيع المباشر والمسودة وإرجاع الوصفة المباعة',
  'stock-product-kit-ui',async ({page,origin,post,submit})=>{
    const query='?month=2025-01', date='2025-01-01';
    const state=async()=> (await page.request.get(origin+'/api/state'+query)).json();
    const open=path=>page.goto(origin+path+query,{waitUntil:'domcontentloaded'});
    const record=(kind,code,values,version=0)=>post('inventory/document',{kind,code,values,version});
    await post('settings',{name:'مزرعة الرابية',start:date});
    const feed=(await state()).items.find(i=>i.code==='F01');
    await post('items',{...feed,originalCode:feed.code,hasSerialNo:true,hasBatchNo:true});
    await record('stock-batch','LOT',{item:'F01',manufactured:date});
    await record('stock-product','KIT',{name:'مجموعة الرعاية',
      lines:[{item:'F01',qty:1},{item:'M01',qty:2}]});
    await record('stock-price','KIT-R',{item:'KIT',list:'Retail',buying:false,from:date,rate:'24.5'});
    const opening={type:'open_stock',date,location:'MAIN'};
    await post('event',{event:{...opening,ref:'OPEN-F',item:'F01',qty:5,amount:50,
      tracking:[{item:'F01',batch:'LOT',serials:'A B C D E'}]}});
    await post('event',{event:{...opening,ref:'OPEN-M',item:'M01',qty:10,amount:20}});

    const form=page.locator('#dialog[open] form');
    const field=key=>form.locator('[name="'+key+'"]');
    const feedRow=form.locator('[data-track-line=F01]');
    async function sell(ref,suffix,serials) {
      await field('date').fill('2025-01-04');
      await field('ref').fill(ref);
      await field('party').fill('المزرعة');
      await field('item'+suffix).selectOption('KIT');
      await field('location'+suffix).selectOption('MAIN');
      await field('qty'+suffix).fill(String(serials.length));
      assert.equal(Number(await field('price'+suffix).inputValue()),24.5);
      assert.match(await form.locator('.stock-bundle-preview').innerText(),/F01[\s\S]*M01/);
      await feedRow.locator('[data-track-batch]').selectOption('LOT');
      for (const serial of serials) await feedRow.locator('[data-serial-picker]').selectOption(serial);
    }
    await open('/sales');
    await page.locator('.workspace [data-action=event][data-value=sale]').click();
    await sell('QUICK','',['A']);
    const {event}=await submit(form,'event');
    assert.equal(Number(event.expectedBundleVersion),1);
    assert(!event.postedBundle);
    const issued=await state();
    assert.equal(issued.events.find(e=>e.ref==='QUICK').postedPrice.list,'Retail');
    const balances=data=>['F01','M01'].map(code=>data.inventory.find(i=>i.code===code).qty);
    assert.deepEqual(balances(issued),[4000,8000]);

    await open('/accounts/sales-invoices');
    await page.locator('.si-desk [data-action=acc-lines-sale]').first().click();
    await sell('MULTI','_1',['B','C']);
    await form.locator('[data-add-line]').click();
    await field('item_2').selectOption('M01');
    await field('location_2').selectOption('MAIN');
    await field('qty_2').fill('1');
    await field('price_2').fill('5');
    await form.locator('[data-save-draft]').click();
    const reopen=page.locator('[data-sales-ref="MULTI"] [data-action=acc-lines-draft]').first();
    await reopen.waitFor();
    const saved=await state();
    assert.deepEqual(saved.inventory,issued.inventory);
    assert.equal(saved.salesDrafts.find(d=>d.ref==='MULTI').lines[0].expectedBundleVersion,'1');
    await page.reload({waitUntil:'domcontentloaded'});
    await reopen.click();
    assert.equal(await field('item_1').inputValue(),'KIT');
    assert.equal(Number(await field('price_1').inputValue()),24.5);
    assert.equal(await feedRow.locator('[data-track-batch]').inputValue(),'LOT');
    assert.deepEqual((await feedRow.locator('[data-track-serials]').inputValue()).split(/\s+/),['B','C']);
    await submit(form,'accounting/sales-draft');
    const posted=await state();
    assert.deepEqual(balances(posted),[2000,3000]);
    assert.equal(posted.events.find(e=>e.ref==='MULTI').lines[0].postedPrice.code,'KIT-R');

    await record('stock-product','KIT',{name:'مجموعة الرعاية',lines:[{item:'M01',qty:3}]},1);
    await open('/accounts/sales-invoices');
    await page.locator('[data-action=acc-lines-return][data-value=MULTI]').first().click();
    await field('ref').fill('RET');
    await field('lineNo').selectOption('1');
    await field('qty').fill('1');
    await field('note').fill('إرجاع حزمة واحدة');
    await feedRow.locator('[data-track-batch]').selectOption('LOT');
    const picker=feedRow.locator('[data-serial-picker]');
    assert.equal(await picker.locator('option[value=A]').count(),0);
    await picker.selectOption('C');
    await submit(form,'event');
    const returned=await state();
    assert.deepEqual(balances(returned),[3000,5000]);
    assert.deepEqual(returned.materialMoves.filter(m=>m.ref==='RET').map(m=>[m.item,m.qty]),
      [['F01',1000],['M01',2000]]);
    await open('/stock/packing-slip');
    await page.locator('.stock-workspace [data-action=stock-tool-packing]').click();
    const part=returned.materialMoves.find(m=>m.ref==='MULTI' && m.bundle==='KIT' && m.item==='M01');
    await field('movement').selectOption(JSON.stringify([part.ref,part.lineNo]));
    assert.match(await field('movement').locator('option:checked').innerText(),/KIT/);
    assert.equal(await field('qty').getAttribute('max'),'2');
    await field('qty').fill('2');
    const slip=await submit(form,'inventory/document');
    assert.equal(slip.values.lineNo,part.lineNo);
    assert.equal((await state()).stockRecords.find(r=>r.kind==='stock-packing').item,'M01');
  });
