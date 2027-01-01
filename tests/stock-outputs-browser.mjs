import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('قائمة مواد بمنتج ثانوي وخردة وإتمام أمر مع فاقد فعلي ومراجعة تكلفة المخرجات',
  'output-web',async({page,origin,post})=>{
    const date='2025-03-01',query='?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الواحة'});
    const state=async()=>await (await page.request.get(origin+'/api/state'+query)).json();
    const [raw,output,side,scrap]=(await state()).inventory.map(i=>i.code);
    await post('event',{event:{type:'open_stock',item:raw,location:'MAIN',qty:20,amount:100,date,ref:'OPEN'}});
    await post('locations',{code:'RECOVER',name:'استرداد المواد'});
    await post('inventory/document',{kind:'stock-workstation',code:'WS',version:0,values:{action:'save',
      name:'الخلط',capacity:1,rate:0,days:[0,1,2,3,4,5,6],shifts:[{start:'08:00',end:'16:00'}],holidays:[]}});
    await post('inventory/document',{kind:'stock-routing',code:'PLAN',version:0,values:{action:'save',
      name:'تحضير',operations:[{station:'WS',operation:'خلط',sequence:1,minutes:60}]}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const field=k=>form.locator('[name="'+k+'"]');
    const action=k=>desk.locator('[data-action="stock-'+k+'"]').first().click();
    const open=async view=>{await page.goto(origin+'/stock/'+view+query,{waitUntil:'domcontentloaded'});await desk.waitFor();};
    const save=async()=>{
      assert.deepEqual(await form.evaluate(el=>[...el.querySelectorAll(':invalid')].map(i=>i.name)),[]);
      const before=await desk.elementHandle();
      const [response]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click()]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    };
    await open('bom-search');
    await action('supply-bom');
    await field('code').fill('KIT');
    await field('date').fill(date);
    await field('output').selectOption(output);
    await field('yieldQty').fill('10');
    await field('routing').selectOption('PLAN');
    await field('lossPercent').fill('10');
    await field('part_0').selectOption(raw);
    await field('qty_0').fill('20');
    await form.locator('[data-output-add]').click();
    await field('outItem_0').selectOption(side);
    await field('outQty_0').fill('2');
    await field('outShare_0').fill('25');
    await form.locator('[data-output-add]').click();
    await field('outItem_1').selectOption(scrap);
    await field('outType_1').selectOption('scrap');
    await field('outQty_1').fill('2');
    await field('outShare_1').fill('90');
    assert(!(await field('lossPercent').evaluate(i=>i.validity.valid)));
    await field('outMode_1').selectOption('manual');
    await field('outRate_1').fill('4');
    const bom=await save();
    assert.equal(bom.secondary.length,2);
    await open('work-order');
    await action('production-edit');
    await field('code').fill('WO');
    await field('bom').selectOption('KIT');
    assert.equal(await field('routing').inputValue(),'PLAN');
    await field('date').fill(date);
    assert.equal(await field('plannedEnd').inputValue(),date);
    await field('qty').fill('10');
    await field('skipTransfer').selectOption('yes');
    await field('source').selectOption('MAIN');
    await field('target').selectOption('MAIN');
    assert.equal((await save()).routing,'PLAN');
    await post('inventory/document',{kind:'stock-job-card',code:'WO-001',version:1,values:{action:'log',
      start:date+'T08:00',end:date+'T09:00',qty:10,employee:'محمد'}});
    await page.setViewportSize({width:390,height:844});
    await open('work-order');
    await action('production-receive');
    assert.equal(await field('lossQty').getAttribute('placeholder'),'1');
    await field('lossQty').fill('2');
    assert.equal(await field('manualRate_2').inputValue(),'4');
    await field('manualRate_2').fill('5');
    await field('bin_2').selectOption('RECOVER');
    assert(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    const done=await save();
    assert.equal(done.produced,'8');
    assert.equal(done.lossQty,'2');
    const final=await state(),item=id=>final.inventory.find(row=>row.code===id);
    assert.equal(item(output).value,6750);
    assert.equal(item(side).value,2250);
    assert.equal(item(scrap).value,1000);
    assert.equal(item(scrap).locations.RECOVER,2000);
    await desk.getByText('WO',{exact:true}).first().click();
    await desk.getByText('الفاقد والمخرجات الثانوية',{exact:true}).first().waitFor();
    assert(await desk.locator('a[href*="job-card"][href*="order=WO"]').count());
  },{timeout:140000});
