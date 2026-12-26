import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('لوحة الحسابات الاحترافية تعرض صافي الفواتير وتفتح تفاصيل السنة وتصدّر الرسم المحدد',
  'dashboard-browser', async ({ page, origin, post }) => {
    const period = '?mode=demo&month=2025-02';
    const dashboard = page.locator('.acc-dashboard');
    const card = id => dashboard.locator('a[data-dashboard-card="'+id+'"]');
    const filter = key => dashboard.locator('[data-acc-filter="'+key+'"]');
    const chart = id => dashboard.locator('.panel[data-dashboard-chart="'+id+'"]');
    const postEvent = event => post('event?mode=demo',{event});
    await post('settings?mode=demo',{start:'2024-12-01',name:'مزرعة بيّاض'});
    await post('master?mode=demo',{kind:'account',value:{code:'119',group:'asset',cash:true,name:'البنك الآخر'}});

    // The previous year's purchase must be absent from both the card and
    // the list it opens. Net invoice amounts differ from tax-inclusive ones.
    const item = {item:'F01',location:'MAIN',qty:'2',taxRate:'15',party:'مورد'};
    for (const event of [
      {...item,type:'purchase',ref:'PRIOR-PO',date:'2024-12-05',price:'6'},
      {...item,type:'purchase',ref:'YEAR-PO',date:'2025-01-08',price:'20'},
      {...item,type:'sale',ref:'YEAR-SALE',date:'2025-02-14',product:'item',price:'36.50',party:'عميل'},
      {type:'receive',ref:'YEAR-REC',invoice:'YEAR-SALE',date:'2025-02-15',amount:'24.50',cashAccount:'111'},
      {type:'pay',ref:'YEAR-PAY',invoice:'YEAR-PO',date:'2025-02-16',amount:'10.25',cashAccount:'111'},
    ]) await postEvent(event);

    await page.setViewportSize({width:1440,height:900});
    await page.goto(origin+'/accounts/dashboard'+period,{waitUntil:'domcontentloaded'});
    await dashboard.waitFor();
    const layout = async () => {
      assert.equal(await dashboard.evaluate(el=>getComputedStyle(el).direction),'rtl');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      assert.doesNotMatch(await dashboard.innerText(),/NaN|undefined|Infinity/);
    };
    await layout();
    assert.equal(await page.locator('.sidebar .professional-nav [aria-current=page]').innerText(),'لوحة القيادة');
    assert.deepEqual(await dashboard.locator('a[data-dashboard-card]').evaluateAll(
      list=>list.map(el=>el.dataset.dashboardCard)),['sales','purchases','received','paid']);
    assert.deepEqual(await dashboard.locator('.panel[data-dashboard-chart]').evaluateAll(
      list=>list.map(el=>el.dataset.dashboardChart)),['profit','purchases','sales','ar','ap','budget','bank']);
    for (const [id,value,view,side] of [
      ['sales','73.00','sales-invoices'],['purchases','40.00','purchase-invoices'],
      ['received','24.50','payments','ar'],['paid','10.25','payments','ap'],
    ]) {
      assert((await card(id).innerText()).includes(value),id+' '+value);
      const url = new URL(await card(id).getAttribute('href'),origin);
      assert.equal(url.pathname,'/accounts/'+view);
      assert.equal(url.searchParams.get('desk'),'professional');
      assert.equal(url.searchParams.get('period'),'year');
      assert.equal(url.searchParams.get('month'),'2025-02');
      if (side) assert.equal(url.searchParams.get('side'),side);
    }
    await card('purchases').click();
    await page.locator('.acc-detail [data-action=detail][data-value=YEAR-PO]').first().waitFor();
    assert.equal(await page.locator('.acc-detail [data-acc-filter=period]').inputValue(),'year');
    assert.equal(await page.locator('.acc-detail [data-action=detail][data-value=PRIOR-PO]').count(),0);
    await page.goBack();
    await dashboard.waitFor();

    async function reveal(control) {
      if (await control.isVisible()) return;
      const menu = control.locator('xpath=ancestor::details[1]');
      if (await menu.count() && !await menu.evaluate(el=>el.open)) await menu.locator('summary').first().click();
    }
    const choices = {salesInterval:'quarterly',salesRange:'month',account:'119'};
    for (const [name,value] of Object.entries(choices)) {
      await reveal(filter(name));
      await filter(name).selectOption(value);
      await page.waitForURL(url=>url.searchParams.get(name)===value);
    }
    await page.reload({waitUntil:'domcontentloaded'});
    await dashboard.waitFor();
    for (const [name,value] of Object.entries(choices)) assert.equal(await filter(name).inputValue(),value);
    await reveal(filter('account'));
    await filter('account').selectOption('111');
    assert.equal(await filter('account').inputValue(),'111');
    const exportSales = chart('sales').locator('[data-action=acc-dash-export][data-value=sales]');
    await reveal(exportSales);
    const [file] = await Promise.all([page.waitForEvent('download'),exportSales.click()]);
    assert.match(file.suggestedFilename(),/\.csv$/i);
    assert.match(await readFile(await file.path(),'utf8'),/"73(?:\.00)?"/);

    // Refresh the actual ledger after a second receipt, keeping chart filters.
    await postEvent({type:'receive',ref:'YEAR-REC-2',invoice:'YEAR-SALE',date:'2025-02-17',
      amount:'1.50',cashAccount:'111'});
    const refresh = dashboard.locator('[data-action=acc-dash-refresh]').first();
    await reveal(refresh);
    await refresh.click();
    await card('received').filter({hasText:'26.00'}).waitFor();
    assert.equal(await filter('salesRange').inputValue(),'month');
    await dashboard.locator('[data-action=acc-dash-edit]').click();
    const layoutForm = page.locator('#acc-dash-layout');
    await layoutForm.locator('[name=boardName]').fill('لوحة المزرعة');
    await layoutForm.locator('[name=budget]').uncheck();
    await layoutForm.locator('[name=card-paid]').uncheck();
    await layoutForm.locator('[type=submit]').click();
    await filter('board').waitFor();
    assert.equal(await chart('budget').count(),0);
    assert.equal(await card('paid').count(),0);
    await page.reload({waitUntil:'domcontentloaded'});
    await dashboard.waitFor();
    assert.equal(await chart('budget').count(),0);
    await filter('board').selectOption('');
    await chart('budget').waitFor();
    assert.equal(await card('paid').count(),1);
    await page.setViewportSize({width:375,height:812});
    await layout();
    await chart('bank').scrollIntoViewIfNeeded();
    await layout();
    await card('received').click();
    await page.locator('.acc-detail [data-action=detail][data-value=YEAR-REC-2]').first().waitFor();
    assert.equal(await page.locator('.acc-detail [data-acc-filter=side]').inputValue(),'ar');
    assert.equal(await page.locator('.acc-detail [data-action=detail][data-value=YEAR-PAY]').count(),0);
    await page.goto(origin+'/accounts'+period,{waitUntil:'domcontentloaded'});
    await page.locator('.acc-daily .acc-figure').first().waitFor();
    assert.equal(await dashboard.count(),0);
  });
