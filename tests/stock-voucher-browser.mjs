import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('مسح بنود قيد نقل من مسودة واستلام العبور ثم جلب الجرد ومقارنة العد',
  'stock-sheet-web',async({page,origin,post})=>{
    const date='2025-02-01',query='?month=2025-02';
    await post('settings',{start:date,name:'مزرعة الواحة'});
    await post('locations',{code:'VIA',name:'المواد في الطريق'});
    await post('locations',{code:'DEST',name:'المستودع الثاني'});
    const inventory=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [first,second]=(await inventory()).inventory.slice(0,2);
    for (const product of [first,second]) await post('event',{event:{date,type:'purchase',ref:'PO-'+product.code,
      item:product.code,location:'MAIN',party:'المورد',qty:8,price:10}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const action=name=>desk.locator('[data-action=stock-voucher-'+name+']').first().click();
    const input=k=>form.locator('[name="'+k+'"]');
    const open=path=>page.goto(origin+'/stock/'+path+query,{waitUntil:'domcontentloaded'});
    const save=async(draft=false)=>{
      const before=await desk.elementHandle();
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inventory/document')),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click()]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    };
    await open('stock-entry');
    await action('edit');
    await input('code').fill('TRANSFER');
    await input('location').selectOption('MAIN');
    await input('to').selectOption('DEST');
    await input('transit').selectOption('VIA');
    const scan=form.locator('[data-voucher-scan]');
    for (let i=0;i<2;i++) {
      await scan.fill(first.code);
      await scan.press('Enter');
    }
    await form.locator('details summary').first().click();
    await form.locator('[data-voucher-paste]').fill(second.code+'\t4');
    await form.locator('[data-voucher-import]').click();
    assert.equal(await form.locator('[data-voucher-line]').count(),2);
    const draft=await save(true);
    assert.equal(draft.status,'draft');
    assert.equal(draft.lines[0].qty,'2');
    await desk.locator('[data-action=stock-voucher-edit][data-value=TRANSFER]').click();
    assert.equal(await input('transit').inputValue(),'VIA');
    assert.equal((await save()).status,'transit');
    await action('receive');
    await form.locator('[data-receive]').first().check();
    assert.equal((await save()).status,'partial');
    await action('receive');
    await form.locator('[data-receive]').check();
    assert.equal((await save()).status,'received');
    await page.setViewportSize({width:390,height:910});
    await open('stock-reconciliation');
    await action('edit');
    await input('location').selectOption('DEST');
    await form.locator('[data-voucher-fetch]').click();
    assert.equal(await form.locator('[data-voucher-line]').count(),2);
    const count=form.locator('[data-voucher-line]').first();
    await count.locator('[name^=qty_]').fill('1');
    await input('note').fill('جرد المستودع الثاني');
    assert.match(await form.locator('.stock-voucher-summary').innerText(),/فروق الجرد · 1/);
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const result=await save();
    assert.equal(result.lines.length,2);
    assert.equal((await inventory()).materialMoves.filter(m=>m.type==='adjust').length,1);
    await action('edit');
    await input('location').selectOption('MAIN');
    await form.locator('[data-voucher-fetch]').click();
    await input('note').fill('مسودة جرد');
    const countDraft=await save(true);
    await post('event',{event:{type:'purchase',date,ref:'ADDITIONAL',party:'المورد',
      item:first.code,location:'MAIN',qty:3,price:10}});
    await open('stock-reconciliation');
    await desk.locator('[data-action=stock-voucher-edit][data-value="'+countDraft.code+'"]').click();
    const confirm=form.locator('[data-count-changed] input:enabled');
    await confirm.waitFor();
    assert.equal(await confirm.count(),1);
    assert.equal(await form.evaluate(f=>f.checkValidity()),false);
    await confirm.check();
    const current=form.locator('[data-voucher-line]').filter({has:page.locator('[data-count-changed] input:enabled')});
    const qty=current.locator('[name^=qty_]');
    await qty.fill(String(Number(await qty.inputValue())+3));
    await current.locator('[name^=revaluationRate_]').fill('7.5');
    assert.equal((await save()).status,'posted');
    const reset=(await inventory()).materialMoves.find(m=>m.valuationReset);
    assert.equal(reset.qty,0);
    assert.equal(reset.balanceValue,Math.round(reset.balance*750/1000));
  },{timeout:135000});
