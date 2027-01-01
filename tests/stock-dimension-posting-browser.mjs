import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('معاينة فرق الرف وترحيله ثم عكسه من الجوال مع بقاء سجل التسويات',
  'dim-post-web',async({page,origin,post,submit})=>{
    const prefix='stock-inventory-dimension-';
    await post('settings',{start:'2025-03-01',name:'مزرعة الأبعاد'});
    await post('inventory/document',{kind:'stock-inventory-dimension',code:'RACK',version:0,
      values:{action:'save',name:'الرف',mandatory:true,validateNegative:true,
        options:[{code:'A',name:'الأول'},{code:'B',name:'الثاني'}]}});
    const feed={item:'F01',location:'MAIN'};
    for (const [code,amount] of [['A',20],['B',60]])
      await post('event',{event:{type:'stock_receipt',date:'2025-03-02',ref:code,...feed,qty:2,amount,
        inventoryDimensions:{RACK:code}}});
    await post('event',{event:{type:'waste',date:'2025-03-03',ref:'OUT',...feed,qty:1,note:'تالف',
      inventoryDimensions:{RACK:'A'}}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const action=name=>desk.locator('[data-action="'+prefix+name+'"]');
    const field=name=>form.locator('[name="'+name+'"]');
    async function save(expected) {
      const before=await desk.elementHandle();
      await submit(form,'inventory/document');
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      const state=await (await page.request.get(origin+'/api/state?month=2025-03')).json();
      assert.equal(state.balances['121'],expected);
    }
    await page.goto(origin+'/stock/dimension-valuation?month=2025-03',{waitUntil:'domcontentloaded'});
    await action('start').click();
    await field('date').fill('2025-03-04');
    assert.equal(await field('account').inputValue(),'515');
    assert.match(await form.locator('[data-dimension-preview]').innerText(),/10|١٠/);
    await field('note').fill('بدء الفصل بين الأرفف');
    await save(7000);
    await desk.locator('a[href*="type=postings"]').first().click();
    await desk.getByText('تسوية الافتتاح',{exact:true}).first().waitFor();
    await page.setViewportSize({width:390,height:844});
    await action('stop').click();
    await field('date').fill('2025-03-05');
    await field('reason').fill('عودة إلى أساس التقييم السابق');
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    await save(6000);
    await desk.getByText('عكس الرصيد',{exact:true}).first().waitFor();
    assert.match(await desk.innerText(),/عودة إلى أساس التقييم السابق/);
  });
