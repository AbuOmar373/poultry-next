import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';
import {customTargets} from '../public/stock-custom-fields.js';
import {tradeTargets} from '../public/stock-field-access.js';
import {stockChildName} from '../public/stock-form-catalog.js';

itemBrowserTest('بحث نماذج المخازن وتحديد المزامنة وصلاحيات الحقول القياسية للرأس والبند على الهاتف',
  'wide-stock-ui',async({page,origin,post})=>{
    const date='2025-03-01',period='?month=2025-03';
    await post('settings',{name:'مزرعة الوادي',start:date});
    await page.setViewportSize({width:390,height:844});
    const visit=name=>page.goto(origin+'/stock/'+name+period,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const input=key=>form.locator('[name="'+key+'"]');
    const action=name=>desk.locator('[data-action="stock-'+name+'"]').first().click();
    const close=()=>form.locator('[data-action=close-dialog]').click();
    const fits=async el=>assert(await el.evaluate(node=>node.scrollWidth<=node.clientWidth+2));
    const save=async(draft=false)=>{
      const prior=await desk.elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(node=>!node.isConnected,prior);
      await prior.dispose();
      return {sent:response.request().postDataJSON(),result:await response.json()};
    };
    await visit('custom-fields');
    const search=desk.locator('[data-target-search]');
    const lookups=Object.entries(customTargets).map(([code,name])=>[code,name,stockChildName(code)]);
    assert.deepEqual(await search.evaluate((input,lookups)=>{
      const root=input.closest('[data-stock-targets]'),missing=[];
      for (const [code,name,child] of lookups) {
        const card=root.querySelector('[data-target-code="'+code+'"]');
        const title=card?.querySelector('a')?.textContent.split(' · ')[0];
        if (!title || !/\p{Script=Arabic}/u.test(title)) {missing.push(code);continue;}
        for (const query of [name,child,title].filter(Boolean)) {
          input.value=query;
          input.dispatchEvent(new Event('input'));
          if (card.hidden) missing.push(query);
        }
      }
      return missing;
    },lookups),[]);
    await search.fill('Stock Entry Detail');
    const entry=desk.locator('[data-target-code=stock-voucher] a');
    await entry.waitFor();
    assert.equal(await desk.locator('[data-target-code]:visible').count(),1);
    await fits(desk);
    await entry.click();
    await desk.locator('[data-action=stock-custom-edit][data-value=stock-voucher]').waitFor();
    await action('custom-edit');
    assert.match(await form.innerText(),/Stock Entry Detail/);
    await form.locator('[data-add-standard]').click();
    await form.locator('[data-standard-search]').fill('remarks');
    await input('standard_0_name').selectOption('header:remarks');
    await input('standard_0_permlevel').fill('3');
    await input('standard_0_accountant_access').selectOption('none');
    await input('standard_0_label').fill('سجل المراجعة');
    await form.locator('[data-add-standard]').click();
    await input('standard_1_name').selectOption('item:qty');
    await input('standard_1_permlevel').fill('2');
    assert(await input('standard_1_accountant_access').locator('option[value=none]').isDisabled());
    assert.equal(await form.evaluate(f=>f.checkValidity()),false);
    await input('standard_1_accountant_access').selectOption('read');
    await form.locator('[data-add-item-field]').click();
    await input('def_item_0_fieldname').fill('custom_grade');
    await input('def_item_0_label').fill('تصنيف البند');
    await input('def_item_0_permlevel').fill('5');
    await input('def_item_0_accountant_access').selectOption('write');
    await form.locator('.stock-custom-json summary').click();
    await form.locator('[data-custom-export]').click();
    const rows=JSON.parse(await form.locator('[data-custom-json]').inputValue());
    assert(rows.some(r=>r.dt==='Stock Entry Detail' && r.fieldname==='custom_grade' && r.accountant_access==='write'));
    assert(rows.some(r=>r.doc_type==='Stock Entry Detail' && r.field_name==='qty' &&
      r.property==='accountant_access' && r.value==='read'));
    await fits(form);
    const {result}=await save();
    assert.equal(result.standard[0].accountant_access,'none');
    assert.equal(result.itemStandard[0].permlevel,2);
    assert.equal(result.items[0].permlevel,5);
    await desk.locator('[data-target-filter]').selectOption('custom');
    assert.equal(await desk.locator('[data-target-code]:visible').count(),1);
    await desk.locator('[data-target-filter]').selectOption('stock');
    await search.fill('المستودع');
    await desk.locator('[data-target-code=stock-warehouse] a').click();
    await desk.locator('[data-action=stock-custom-edit][data-value=stock-warehouse]').waitFor();
    await action('custom-edit');
    assert(await form.locator('[data-add-item-field]').isHidden());
    await close();
    await action('frappe-settings');
    const choose=name=>form.locator('[data-target-select="'+name+'"]').click();
    const checked=()=>form.evaluate(f=>new FormData(f).getAll('targets'));
    assert.deepEqual(await checked(),tradeTargets);
    await choose('all');
    assert.equal((await checked()).length,Object.keys(customTargets).length);
    await choose('none');
    await form.locator('[data-target-search]').fill('Stock Entry Detail');
    await choose('filtered');
    assert.deepEqual(await checked(),['stock-voucher']);
    await form.locator('[data-target-search]').clear();
    await form.locator('[data-target-filter]').selectOption('selected');
    assert.equal(await form.locator('[data-target-code]:visible').count(),1);
    await choose('trade');
    assert.deepEqual(await checked(),tradeTargets);
    await fits(form);
    await close();

    const schema=(code,values)=>post('inventory/document',{kind:'stock-custom-fields',code,version:0,values:{fields:[],...values}});
    await schema('stock-sales-order',{itemStandard:[{fieldname:'qty',accountant_access:'read',permlevel:2}]});
    await schema('stock-purchase-order',{standard:[{fieldname:'remarks',accountant_access:'none',default:'للمالك'}],
      itemStandard:[{fieldname:'description',accountant_access:'read',default:'مواصفات المالك'}]});
    const login={username:'accountant',password:'Temporary-accountant-123'};
    await post('users',{...login,role:'accountant',name:'المحاسب'});
    await post('login',{...login,tenant:'wide-stock-ui'});
    await visit('sales-order');
    await action('trade-edit');
    await form.locator('[data-standard-restricted]').waitFor();
    assert(await input('qty_0').isDisabled());
    assert(await form.locator('[data-draft]').isDisabled());
    assert(await form.locator('button.primary[type=submit]').isDisabled());
    await close();
    await visit('purchase-order');
    await action('trade-edit');
    assert(await input('note').isHidden());
    assert.equal(await input('note').inputValue(),'');
    assert(await input('ci_0_description').isDisabled());
    assert.equal(await input('ci_0_description').inputValue(),'مواصفات المالك');
    await input('code').fill('PO-ROLE');
    await input('date').fill(date);
    await input('dueDate').fill('2025-03-14');
    await input('party').fill('مورد');
    await input('item_0').selectOption('F01');
    await input('location_0').selectOption('MAIN');
    await input('qty_0').fill('2');
    await input('price_0').fill('40');
    const draft=await save(true);
    assert(!Object.hasOwn(draft.sent.values,'note'));
    assert(!Object.hasOwn(draft.sent.values.customFields.items[0],'description'));
    assert(!JSON.stringify(draft.result).includes('للمالك'));
    assert.equal(draft.result.customFields.items[0].description,'مواصفات المالك');
  },{mockFrappe:true,timeout:150000});
