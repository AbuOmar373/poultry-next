import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('يفصل المركز المالي الربح السابق عن المؤقت ويطابق أرصدة الأشهر وحركات المراكز مع الأستاذ',
  'balance-periods', async ({ page, origin, post }) => {
    const start = '2024-12-01';
    await post('settings?mode=demo', { start, name: 'مزرعة بيّاض' });
    const add = event => post('event?mode=demo', { event });
    for (const ref of ['A1', 'B2'])
      await add({ type: 'cost_center', ref, name: 'مركز ' + ref, date: start });
    for (const [ref, date, center, debit, credit, amount] of [
      ['PREV', '2024-12-21', 'A1', '111', '406', '100'],
      ['CAPITAL', '2025-01-05', 'A1', '111', '301', '180'],
      ['TAX', '2025-01-06', 'A1', '111', '213', '20'],
      ['JAN', '2025-01-15', 'A1', '111', '406', '100'],
      ['COST', '2025-02-10', 'A1', '519', '111', '25'],
      ['FEB', '2025-02-20', 'B2', '111', '406', '75'],
    ]) await add({ type: 'journal', ref, date, center, note: 'حركة', lines: [
      { account: debit, debit: amount }, { account: credit, credit: amount },
    ] });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + '/accounts/balance-sheet?desk=professional&mode=demo&month=2025-02',
      { waitUntil: 'domcontentloaded' });
    const report = page.locator('.bs-report');
    const form = report.locator('#acc-profit-filters');
    const field = name => form.locator('[name="' + name + '"]');
    const row = code => report.locator('.bs-table tr[data-pl-code="' + code + '"]');
    const cumulative = form.locator('[name=plFlags][value=accumulate]');
    const params = () => new URL(page.url()).searchParams;
    async function reveal(control) {
      if (!await control.isVisible())
        await control.locator('xpath=ancestor::details[not(@open)][1]').locator('summary').first().click();
    }
    async function apply() {
      const old = await form.elementHandle();
      await form.locator('button[type=submit]').click();
      await page.waitForFunction(el => !el.isConnected, old);
      await old.dispose();
      await row('credit').waitFor();
    }
    async function values(code) {
      const cells = await row(code).locator(':scope > :is(td,th)').allInnerTexts();
      return cells.slice(1).map(text => {
        const value = Number.parseFloat(text.replace(/[\s\u200e\u200f]/g, ''));
        return /[%٪]/.test(text) ? value + '%' : value;
      });
    }

    await row('credit').waitFor();
    assert.equal(await field('plBasis').inputValue(), 'year');
    assert.equal(await field('plFreq').inputValue(), 'yearly');
    assert(await cumulative.isChecked());
    assert.deepEqual(await values('total-asset'), [450]);
    assert.deepEqual(await values('total-liability'), [20]);
    assert.deepEqual(await values('total-equity'), [180]);
    assert.deepEqual(await values('unclosed'), [100]);
    assert.deepEqual(await values('provisional'), [150]);
    assert.deepEqual(await values('credit'), [450]);
    assert.equal(await row('406').count(), 0);

    await field('plBasis').selectOption('range');
    await field('plFrom').fill('2025-01-01');
    await field('plTo').fill('2025-02-20');
    await field('plFreq').selectOption('monthly');
    await apply();
    assert(await report.locator('.pl-chart[data-pl-chart=line]').isVisible());
    assert.deepEqual(await values('111'), [400, 450]);
    assert.deepEqual(await values('unclosed'), [100, 100]);
    assert.deepEqual(await values('provisional'), [100, 150]);
    assert.deepEqual(await values('credit'), [400, 450]);

    await field('plView').selectOption('growth');
    await apply();
    assert.deepEqual(await values('total-asset'), [400, '12.5%']);
    assert.deepEqual(await values('provisional'), [100, '50%']);
    await field('plView').selectOption('report');
    await reveal(cumulative);
    await cumulative.uncheck();
    await apply();
    assert(await report.locator('.pl-chart[data-pl-chart=bar]').isVisible());
    assert.deepEqual(await values('111'), [300, 50, 350]);
    assert.deepEqual(await values('provisional'), [100, 50, 150]);
    assert.deepEqual(await values('credit'), [300, 50, 350]);

    await reveal(field('plGroup'));
    await field('plGroup').selectOption('center');
    await apply();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await row('credit').waitFor();
    assert.equal(await field('plGroup').inputValue(), 'center');
    assert.equal(await cumulative.isChecked(), false);
    assert.deepEqual(await values('111'), [300, -25, 0, 75, 350]);
    assert.deepEqual(await values('credit'), await values('111'));
    const button = page.locator('.acc-detail [data-action=acc-export]');
    await reveal(button);
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    assert.match(file.suggestedFilename(), /balance-sheet.*\.csv$/);
    const csv = await readFile(await file.path(), 'utf8');
    for (const value of ['111', '213', '301', 'A1', 'B2', 'SAR', '-25', '350']) assert(csv.includes(value), value);
    await page.emulateMedia({ media: 'print' });
    assert(await row('credit').isVisible());
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 375, height: 812 });
    assert.equal(await report.evaluate(el => getComputedStyle(el).direction), 'rtl');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.doesNotMatch(await report.innerText(), /NaN|undefined|Infinity/);

    // February movement for A1 only. A link to the entire account or
    // February across both centers would show unrelated vouchers.
    await row('111').locator('td').nth(2).locator('a.acc-link').click();
    const ledger = page.locator('.gl-report');
    await ledger.waitFor();
    for (const [key, value] of Object.entries({
      desk: 'professional', mode: 'demo', account: '111', glFrom: '2025-02-01', glTo: '2025-02-20',
    })) assert.equal(params().get(key), value, key);
    const movement = ref => ledger.locator('tbody [data-action=detail][data-value="' + ref + '"]');
    await movement('COST').waitFor();
    for (const ref of ['PREV', 'CAPITAL', 'TAX', 'JAN', 'FEB']) assert.equal(await movement(ref).count(), 0);
  });

itemBrowserTest('تكشف ذمم المركز المالي الرصيد في التاريخ المختار وتعمل القوالب والبحث وتحكم الرسم',
  'balance-aging',async({page,origin,post})=>{
    const start='2025-01-01';
    await post('settings?mode=demo',{start,name:'مزرعة بيّاض'});
    for (const event of [
      {type:'open_due',ref:'AR-1',direction:'ar',amount:'125',party:'Alpha',dueDate:'2025-01-10'},
      {type:'open_due',ref:'AP-1',direction:'ap',amount:'35',party:'Beta',dueDate:'2025-01-12'},
      {type:'statement_template',ref:'ST',name:'Customer accounts',accounts:['112','406']},
      {type:'receive',ref:'REC',date:'2025-02-03',amount:'125',invoice:'AR-1',cashAccount:'111'},
    ]) await post('event?mode=demo',{event:{date:start,...event}});
    const path=origin+'/accounts/balance-sheet?mode=demo&month=2025-02&plFrom=2025-01-01&plTo=2025-01-31';
    await page.goto(path,{waitUntil:'domcontentloaded'});
    const report=page.locator('.bs-report');
    const account=id=>report.locator('tr[data-pl-code="'+id+'"]');
    await account('112').waitFor();
    assert.equal(await report.locator('option[value=margin]').count(),0);
    const toggle=report.locator('.pl-chart [data-action=acc-pl-series]').first();
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'),'false');
    assert(await report.locator('.pl-chart svg [data-series="0"]').first().isHidden());
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-pressed'),'true');
    await report.locator('[data-tb-search]').fill('112');
    assert(await account('211').isHidden());
    await report.locator('[data-action=acc-tb-clear]').click();
    for (const [code,view,ref,amount] of [['112','receivables','AR-1','125.00'],['211','payables','AP-1','35.00']]) {
      const name=account(code).locator('td').first().locator('a');
      const value=account(code).locator('td').nth(1).locator('a');
      assert((await value.getAttribute('href')).includes('/general-ledger?'));
      await name.click();
      await page.waitForURL('**/accounts/'+view+'?**');
      const params=new URL(page.url()).searchParams;
      assert.equal(params.get('account'),code);
      assert.equal(params.get('glTo'),'2025-01-31');
      await page.locator('.acc-detail .table-wrap').getByText(ref,{exact:true}).waitFor();
      assert((await page.locator('.acc-detail').innerText()).includes(amount));
      await page.goBack();
      await account(code).waitFor();
    }
    await report.locator('.tb-options > summary').click();
    await report.locator('[name=plTemplate]').selectOption('ST');
    assert(await report.locator('[name=plCurrency]').isHidden());
    await report.locator('form [value=details]').check();
    await report.locator('button[type=submit]').click();
    await page.waitForURL('**plTemplate=ST**');
    await account('112').waitFor();
    assert.equal(await account('211').count(),0);
    assert.match(await account('total-asset').innerText(),/125\.00/);
    await report.locator('[data-action=acc-pl-reset]').click();
    await account('211').waitFor();
    assert.equal(await account('112').count(),0);
    assert.match(await account('111').innerText(),/125\.00/);
  });
