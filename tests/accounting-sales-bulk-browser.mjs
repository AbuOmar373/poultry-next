import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تسليم فواتير البيع وإلغاء التسليم وتحصيلها مع تصفية الحالات على الجوال',
  'sales-bulk-browser', async ({ page, origin, post, submit }) => {
    const url = origin+'/accounts/sales-invoices?desk=professional&mode=demo&month=2025-02';
    const date = '2025-02-15';
    const refs = ['SI-BIRD-1','SI-BIRD-2'];
    const item = {item:'F01',location:'MAIN',price:'10'};
    const desk = page.locator('.si-desk');
    const pick = ref => desk.locator('[data-sales-pick="'+ref+'"]');
    const action = (name,ref) => page.locator('[data-action="acc-sales-'+name+'"]'+
      (ref ? '[data-value="'+ref+'"]' : ''));
    const field = name => page.locator('#dialog[open] [name="'+name+'"]');
    const state = async () => {
      const response = await page.request.get(origin+'/api/state?mode=demo&month=2025-02');
      assert(response.ok());
      return response.json();
    };
    const layout = async () => {
      assert.equal(await desk.evaluate(el=>getComputedStyle(el).direction),'rtl');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.doesNotMatch(await desk.innerText(),/NaN|undefined|Infinity/);
    };
    const selectAll = async () => {
      await pick(refs[1]).waitFor();
      const header = desk.locator('[data-sales-all]');
      if (!await header.isChecked()) await header.click();
      for (const ref of refs) assert(await pick(ref).isChecked());
    };
    const openMenuAction = async control => {
      if (!await control.isVisible())
        await control.locator('xpath=ancestor::details[1]').locator('summary').click();
      await control.click();
    };
    const save = async (name,endpoint=name) => {
      const before = await desk.elementHandle();
      const body = await submit(page.locator('#acc-sales-'+name),'accounting/sales-'+endpoint);
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      await desk.waitFor();
      return body;
    };

    await post('settings?mode=demo',{start:'2025-01-01',name:'مزرعة بيّاض'});
    await post('event?mode=demo',{event:{...item,type:'purchase',ref:'PO',qty:'8',date:'2025-02-01',party:'مورد'}});
    for (const ref of refs) {
      await post('event?mode=demo',{event:{...item,type:'sale',product:'item',ref,qty:'1',date:'2025-02-05',
        dueDate:'2025-03-01',party:'عميل المزرعة'}});
    }
    const before = await state();
    await page.setViewportSize({width:1440,height:900});
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await desk.waitFor();
    await layout();
    await selectAll();
    await action('delivery').click();
    await field('ref').fill('DN-BIRD');
    await field('date').fill(date);
    const delivered = await save('delivery');
    assert.deepEqual(delivered.invoices.slice().sort(),refs);
    const issued = await state();
    assert.deepEqual(issued.inventory,before.inventory);
    assert.equal(issued.salesDeliveries[0].ref,'DN-BIRD');
    await page.reload({waitUntil:'domcontentloaded'});
    await desk.waitFor();
    await openMenuAction(action('deliveries'));
    await action('delivery-view','DN-BIRD').first().click();
    const details = await page.locator('#dialog[open]').innerText();
    for (const ref of refs) assert(details.includes(ref));
    await action('delivery-cancel','DN-BIRD').first().click();
    await field('reason').fill('تصحيح جهة الاستلام');
    await save('delivery-cancel');
    assert.equal((await state()).salesDeliveries[0].cancelled,true);

    await selectAll();
    await action('payment').click();
    await field('ref').fill('RC-BIRD');
    await field('date').fill(date);
    await field('cashAccount').selectOption('111');
    await field('amount0').fill('3.75');
    await field('amount1').fill('10');
    const paid = await save('payment');
    assert.deepEqual(paid.entries.map(row=>row.invoice).sort(),refs);
    const snapshot = await state();
    const due = snapshot.invoices.filter(row=>refs.includes(row.ref));
    assert.deepEqual(due.map(row=>row.balance).sort((a,b)=>a-b),[0,625]);
    assert.equal(snapshot.events.filter(row=>row.type==='receive').length,2);
    const partial = due.find(row=>row.balance).ref;
    const full = due.find(row=>!row.balance).ref;
    await action('clear').click();

    // Assignment and tags are shared invoice data. Column choices and stars
    // belong to this browser account and must also survive a full reload.
    const tags = 'عاجل, متابعة';
    await pick(partial).check();
    await action('tag').click();
    await field('tags').fill(tags);
    const tagged = await save('tag','organize');
    assert.deepEqual(tagged,{entries:[{ref:partial,version:0}],tags});
    await pick(partial).check();
    await action('assign').click();
    await field('assignee').selectOption('owner');
    const assigned = await save('assign','organize');
    assert.equal(assigned.assignee,'owner');
    assert(assigned.entries[0].version>0);
    const [record] = (await state()).salesOrganization;
    assert.equal(record.ref,partial);
    assert.equal(record.assignee,'owner');
    assert.equal(record.tags,tags);
    assert(record.version>assigned.entries[0].version);
    await action('star',partial).click();
    const headers = desk.locator('.si-wrap thead th');
    const count = await headers.count();
    await openMenuAction(action('settings'));
    assert(await field('ref').isDisabled());
    await field('assignee').check();
    await field('tags').check();
    await page.locator('#acc-sales-settings button[type=submit]').click();
    await page.locator('#acc-sales-settings').waitFor({state:'hidden'});
    await page.reload({waitUntil:'domcontentloaded'});
    const row = desk.locator('tr[data-sales-ref="'+partial+'"]');
    await row.waitFor();
    assert.equal(await headers.count(),count+2);
    assert.equal(await row.locator('.si-tag').innerText(),tags);
    assert.equal(await row.getByText('المالك',{exact:true}).count(),1);
    assert.equal(await action('star',partial).getAttribute('aria-pressed'),'true');

    await action('stars').click();
    await pick(full).waitFor({state:'hidden'});
    await pick(partial).waitFor();
    await action('clear').click();
    await pick(full).waitFor();
    await action('more').click();
    const filter = key=>desk.locator('[data-sales-filter="'+key+'"]');
    await filter('assignee').selectOption('owner');
    await pick(full).waitFor({state:'hidden'});
    await pick(partial).waitFor();
    await filter('assignee').selectOption('');
    await pick(full).waitFor();
    await filter('tag').fill('متابعة');
    await pick(full).waitFor({state:'hidden'});
    await pick(partial).waitFor();
    await action('clear').click();
    await pick(full).waitFor();

    await openMenuAction(action('view','board'));
    await desk.locator('.si-board').waitFor();
    assert.equal(await desk.locator('.si-board section').count(),2);
    await layout();
    await openMenuAction(action('view','report'));
    await row.waitFor();
    assert(await headers.count()>count+2);
    await pick(partial).check();
    const [csv] = await Promise.all([
      page.waitForEvent('download'),desk.locator('.si-batch [data-action=acc-export]').click(),
    ]);
    assert.match(csv.suggestedFilename(),/\.csv$/i);
    const content = await readFile(await csv.path(),'utf8');
    for (const token of [partial,'المالك',tags,'6.25']) assert(content.includes(token),token);
    assert(!content.includes(full));
    await action('none').click();
    await openMenuAction(action('view','list'));
    assert.equal(await headers.count(),count+2);
    await action('clear').click();

    await page.setViewportSize({width:375,height:812});
    await layout();
    await desk.locator('.si-status[data-status=partial]').click();
    await pick(full).waitFor({state:'hidden'});
    await pick(partial).waitFor();
    assert.equal(await desk.locator('[data-acc-filter=status]').inputValue(),'partial');
    await action('clear').click();
    await pick(full).waitFor();
    await desk.locator('#si-search').fill(full);
    await pick(partial).waitFor({state:'hidden'});
    await pick(full).waitFor();
    await layout();
    await action('clear').click();
    await pick(partial).waitFor();
  });

itemBrowserTest('طلب التحصيل والمطالبة والتمويل من تفاصيل الفاتورة المحددة',
  'sales-collect-browser', async ({page,origin,post,submit})=>{
    const item = {item:'F01',location:'MAIN',price:'10'};
    await post('settings?mode=demo',{start:'2025-01-01',name:'مزرعة بيّاض'});
    await post('event?mode=demo',{event:{...item,type:'purchase',ref:'PO',qty:'8',date:'2025-02-01',party:'مورد'}});
    for (const ref of ['SI-A','SI-B']) await post('event?mode=demo',{event:{...item,type:'sale',product:'item',ref,qty:'1',
      date:'2025-02-05',dueDate:'2025-02-07',party:ref}});
    await page.goto(origin+'/accounts/sales-invoices?mode=demo&month=2025-02',{waitUntil:'domcontentloaded'});
    const open = ()=>page.locator('.si-desk [data-sales-ref=SI-B] .si-customer').click();
    const dialog = page.locator('#dialog[open]');
    const action = type=>dialog.locator('[data-action=acc-collections-'+type+']');
    const data = async (type,ref)=>{
      await open();
      await action(type).click();
      const form = dialog.locator('#acc-collections-'+type);
      const field = key=>form.locator('[name='+key+']');
      await field('ref').fill(ref);
      if (type==='finance_repay') assert.equal(await field('transactionRef').inputValue(),'LOAN');
      else assert.equal(await field('invoice').inputValue(),'SI-B');
      await field('date').fill('2025-02-20');
      if (type==='invoice_finance') {
        await field('dueDate').fill('2025-03-20');
        await field('bank').fill('بنك تدريبي');
        await field('amount').fill('8');
      }
      const before = await page.locator('.si-desk').elementHandle();
      const body = await submit(form,'event');
      assert.equal(body.event.type,type);
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
    };
    await data('payment_request','ASK');
    await data('dunning','REM');
    await data('invoice_finance','LOAN');
    await data('finance_repay','REPAY');
    await open();
    assert.equal(await action('preview').count(),2);
    await action('invoice_finance').waitFor();
    await action('preview').first().click();
    assert.match(await dialog.innerText(),/SI-B/);
    assert.doesNotMatch(await dialog.innerText(),/SI-A/);
  });
