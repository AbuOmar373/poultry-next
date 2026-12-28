import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تعرض الأرباح والخسائر نتائج الفترات والنمو والهامش وتربط المراكز والتصدير بالأستاذ',
  'profit-periods', async ({ page, origin, post }) => {
    const start = '2025-01-01';
    await post('settings?mode=demo', { start, name: 'مزرعة بيّاض' });
    const event = event => post('event?mode=demo', { event });
    for (const ref of ['A1', 'B2'])
      await event({ type: 'cost_center', ref, name: 'مركز ' + ref, date: start });
    for (const [ref, date, center, revenue, cost] of [
      ['BEFORE', '2025-01-09', 'A1', 5, 0],
      ['JAN', '2025-01-10', 'A1', 100, 20],
      ['FEB', '2025-02-20', 'B2', 150, 45],
      ['AFTER', '2025-02-21', 'B2', 10, 0],
    ]) await event({ type: 'journal', ref, date, center, note: 'دخل ومصروف', lines: [
      { account: '111', debit: String(revenue - cost) },
      ...(cost ? [{ account: '519', debit: String(cost) }] : []),
      { account: '406', credit: String(revenue) },
    ] });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(origin + '/accounts/profit-and-loss?desk=professional&mode=demo&month=2025-02',
      { waitUntil: 'domcontentloaded' });
    const report = page.locator('.pl-report');
    const form = report.locator('#acc-profit-filters');
    const row = code => report.locator('.pl-table tr[data-pl-code="' + code + '"]');
    const field = name => form.locator('[name="' + name + '"]');
    const params = () => new URL(page.url()).searchParams;
    async function reveal(control) {
      if (!await control.isVisible())
        await control.locator('xpath=ancestor::details[not(@open)][1]').locator('summary').first().click();
    }
    async function apply() {
      const previous = await row('net').elementHandle();
      await form.locator('button[type=submit]').click();
      await page.waitForFunction(node => !node.isConnected, previous);
      await previous.dispose();
      await row('net').waitFor();
    }
    async function values(code) {
      const cells = await row(code).locator(':scope > :is(td,th)').allInnerTexts();
      return cells.slice(1).map(text => {
        const amount = Number.parseFloat(text.replace(/[\s\u200e\u200f]/g, ''));
        return /[%٪]/.test(text) ? amount + '%' : amount;
      });
    }
    await row('net').waitFor();
    assert.equal(await field('plBasis').inputValue(), 'year');
    assert.equal(await field('plFreq').inputValue(), 'yearly');
    assert.deepEqual(await values('net'), [200]);
    await field('plBasis').selectOption('range');
    await field('plFrom').fill('2025-01-10');
    await field('plTo').fill('2025-02-20');
    await field('plFreq').selectOption('monthly');
    await apply();
    assert(await report.locator('.pl-chart[data-pl-chart=bar]').isVisible());
    assert.deepEqual(await values('406'), [100, 150, 250]);
    assert.deepEqual(await values('519'), [20, 45, 65]);
    assert.deepEqual(await values('net'), [80, 105, 185]);
    await report.locator('.pl-statements a[href*="/accounts/cash-flow"]').click();
    await page.locator('.acc-detail a[href*="/accounts/profit-and-loss?"]').first().waitFor();
    assert.equal(params().get('plFrom'),'2025-01-10');
    assert.equal(params().get('plTo'),'2025-02-20');
    assert.match(await page.locator('.acc-detail .table-wrap').innerText(),/190\.00/);
    await page.locator('.acc-detail a[href*="/accounts/profit-and-loss?"]').first().click();
    await row('net').waitFor();
    assert.deepEqual(await values('net'), [80, 105, 185]);

    for (const [view, expected] of [['growth', [80, '31.25%']], ['margin', ['80%', '70%']]]) {
      await reveal(field('plView'));
      await field('plView').selectOption(view);
      await apply();
      assert.equal(params().get('plView'), view);
      assert.deepEqual(await values('net'), expected);
    }
    await reveal(field('plView'));
    await field('plView').selectOption('report');
    const cumulative = form.locator('[name=plFlags][value=accumulate]');
    await reveal(cumulative);
    await cumulative.check();
    await apply();
    assert(await report.locator('.pl-chart[data-pl-chart=line]').isVisible());
    assert.deepEqual(await values('net'), [80, 185]);
    await reveal(field('plGroup'));
    await field('plGroup').selectOption('center');
    await apply();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await row('net').waitFor();
    assert.equal(await field('plGroup').inputValue(), 'center');
    assert(await cumulative.isChecked());
    // The cumulative total includes only the last period of each cost center.
    const grouped = await values('net');
    assert.equal(grouped.at(-1), 185);
    assert.deepEqual(grouped.slice(0, -1).filter(n => n !== 0), [80, 80, 105]);
    const button = page.locator('.acc-detail [data-action=acc-export]');
    await reveal(button);
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    assert.match(file.suggestedFilename(), /profit-and-loss.*\.csv$/);
    const csv = await readFile(await file.path(), 'utf8');
    for (const value of ['406', '519', 'SAR', 'A1', 'B2', '185']) assert(csv.includes(value), value);
    await page.emulateMedia({ media: 'print' });
    assert(await row('net').isVisible());
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 375, height: 812 });
    assert.equal(await report.evaluate(el => getComputedStyle(el).direction), 'rtl');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.doesNotMatch(await report.innerText(), /NaN|undefined|Infinity/);

    await row('406').locator('a.acc-link').first().click();
    const ledger = page.locator('.gl-report');
    await ledger.waitFor();
    for (const [key, value] of Object.entries({
      desk: 'professional', mode: 'demo', account: '406', glFrom: '2025-01-10', glTo: '2025-02-20',
    })) assert.equal(params().get(key), value, key);
    const entry = ref => ledger.locator('tbody [data-action=detail][data-value="' + ref + '"]');
    await entry('JAN').waitFor();
    await entry('FEB').waitFor();
    assert.equal(await entry('BEFORE').count(), 0);
    assert.equal(await entry('AFTER').count(), 0);
  });

itemBrowserTest('تتفاعل شجرة الأرباح والبحث والقوالب وتُطبع الفترات الواسعة دون فقد الحسابات',
  'profit-tree', async ({ page, origin, post }) => {
    const date='2025-01-01';
    await post('settings?mode=demo',{start:date,name:'مزرعة بيّاض'});
    const add=event=>post('event?mode=demo',{event});
    await add({date,type:'journal',ref:'REV',note:'مبيعات ومصروفات',lines:[
      {account:'111',debit:'30'},{account:'519',debit:'10'},{account:'406',credit:'40'},
    ]});
    await add({date,type:'statement_template',ref:'ST',name:'دخل المزرعة',accounts:['111','406']});
    await page.goto(origin+'/accounts/profit-and-loss?mode=demo&month=2025-12&plFreq=monthly',
      {waitUntil:'domcontentloaded'});
    const report=page.locator('.pl-report');
    const row=code=>report.locator('tr[data-pl-code="'+code+'"]');
    const form=report.locator('form');
    const field=name=>form.locator('[name="'+name+'"]');
    const apply=async()=>{
      const old=await form.elementHandle();
      await form.locator('[type=submit]').click();
      await page.waitForFunction(node=>!node.isConnected,old);
      await old.dispose();
    };
    await row('406').waitFor();
    await row('income').locator('button').click();
    assert(await row('406').isHidden());
    await report.locator('[data-tb-search]').fill('406');
    assert(await row('406').isVisible());
    assert(await row('519').isHidden());
    assert(await row('net').isHidden());
    await report.locator('[data-action=acc-tb-clear]').click();
    assert(await row('406').isHidden());
    await report.locator('[data-action=acc-tb-expand]').click();
    await report.locator('[data-tb-column="1"]').fill('>35');
    assert(await row('406').isVisible());
    assert(await row('519').isHidden());
    await report.locator('[data-action=acc-tb-clear]').click();
    const pdf=await page.pdf({preferCSSPageSize:true});
    assert(pdf.length>2000);
    assert.equal(await report.locator('.pl-sheet').count(),0);
    await form.locator('.tb-options > summary').click();
    await field('plTemplate').selectOption('ST');
    assert(await field('plGroup').isHidden());
    assert(await field('plCurrency').isHidden());
    assert(await form.locator('[value=details]').isVisible());
    await apply();
    assert.equal(await row('406').count(),0);
    await row('net').waitFor();
    assert.match(await row('net').innerText(),/40\.00/);
    await form.locator('.tb-options > summary').click();
    await form.locator('[value=details]').check();
    await apply();
    await row('406').waitFor();
    assert.equal(await row('519').count(),0);
    await form.locator('[data-action=acc-pl-reset]').click();
    await row('519').waitFor();
    await field('plBasis').selectOption('range');
    await field('plFrom').fill('2025-02-01');
    await field('plTo').fill('2025-01-15');
    await form.locator('[type=submit]').click();
    assert(await form.locator('[role=alert]').isVisible());
    await field('plTo').fill('2025-02-28');
    await apply();
    await report.locator('[data-action=acc-pl-zeros]').click();
    await row('406').waitFor();
    assert.match(await row('406').innerText(),/0\.00/);
  });
