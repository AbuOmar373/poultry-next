import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

const start = '2025-01-01';

async function trialBalance({ page, origin, post }, month, setup) {
  await post('settings?mode=demo', { start, name: 'مزرعة بيّاض' });
  const event = event => post('event?mode=demo', { event: { date: start, ...event } });
  const journal = (ref, date, debit, credit, amount) => event({
    type: 'journal', ref, date, note: 'تمويل',
    lines: [{ account: debit, debit: amount }, { account: credit, credit: amount }],
  });
  await setup({ event, journal });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/accounts/trial-balance?desk=professional&mode=demo&month=' + month,
    { waitUntil: 'domcontentloaded' });
  const report = page.locator('.tb-report');
  await report.waitFor();
  const row = code => report.locator('tr[data-tb-code="' + code + '"]');
  const field = key => report.locator('[data-tb="' + key + '"]');
  const flag = key => report.locator('[data-tb-flag="' + key + '"]');
  const action = key => page.locator('.acc-detail [data-action="acc-' + key + '"]');
  const params = () => new URL(page.url()).searchParams;
  const amounts = async line => (await line.locator('td').allInnerTexts()).slice(-6);
  async function options() {
    const panel = report.locator('.tb-options');
    if (!await panel.evaluate(el => el.open)) await panel.locator('summary').first().click();
  }
  async function download() {
    const button = action('export');
    if (!await button.isVisible()) await button.locator('xpath=ancestor::details[1]').locator('summary').first().click();
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    assert.match(file.suggestedFilename(), /trial-balance.*\.csv$/);
    return readFile(await file.path(), 'utf8');
  }
  async function layout() {
    assert.equal(await report.evaluate(el => getComputedStyle(el).direction), 'rtl');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.doesNotMatch(await report.innerText(), /NaN|undefined|Infinity/);
  }
  return { report, row, field, flag, action, params, amounts, options, download, layout };
}

itemBrowserTest('ميزان المراجعة يجمع الفروع مرة واحدة ويحافظ على الإجمالي عند الطي وعرض الحسابات المفردة',
  'trial-tree', async fixture => {
    const { page, post } = fixture;
    const { report, row, flag, action, amounts, options, download, layout } =
      await trialBalance(fixture, '2025-01', async ({ journal }) => {
        for (const value of [
          { code: '160', name: 'الودائع', isGroup: true },
          { code: '1601', name: 'ودائع قصيرة الأجل', parent: '160', isGroup: true },
          { code: '16011', name: 'وديعة الفرع', parent: '1601' },
          { code: '16012', name: 'وديعة احتياطية', parent: '1601' },
        ]) await post('master?mode=demo', { kind: 'account', value: { group: 'asset', ...value } });
        await journal('FUND', '2025-01-05', '16011', '301', '60');
        await journal('RETURN', '2025-01-12', '301', '16011', '10');
      });
    await layout();
    await action('tb-expand').click();
    const total = report.locator('tr.total');
    const expected = ['0.00', '0.00', '70.00', '70.00', '50.00', '50.00'];
    for (const code of ['160', '1601', '16011']) {
      await row(code).waitFor();
      assert.deepEqual(await amounts(row(code)), ['0.00', '0.00', '60.00', '10.00', '50.00', '0.00']);
    }
    assert(await row('16012').isHidden());
    assert.deepEqual(await amounts(total), expected);
    await action('tb-collapse').click();
    await row('16011').waitFor({ state: 'hidden' });
    assert.deepEqual(await amounts(total), expected);
    const search = report.locator('[data-tb-search]');
    await search.fill('وَدِيعة الفَرع');
    await row('16011').waitFor();
    assert(await row('301').isHidden());
    const credit=report.locator('input[data-tb-column="4"]');
    await credit.fill('١٠:١١');
    const filtered=await download();
    assert.match(filtered,/وديعة الفرع/);
    assert.doesNotMatch(filtered,/301|الإجمالي/);
    await credit.fill('>١٠');
    assert(await row('16011').isHidden());
    assert.equal(await report.locator('.tb-matches bdi').innerText(),'0');
    await action('tb-clear').click();
    assert(await row('16011').isHidden());
    assert(await total.isVisible());
    await options();
    await flag('zeros').check();
    await flag('flat').uncheck();
    await action('tb-apply').click();
    await row('16012').waitFor();
    assert(await row('1601').isHidden());
    assert.deepEqual(await amounts(row('16012')), Array(6).fill('0.00'));
    assert.deepEqual(await amounts(total), expected);
    const csv = await download();
    assert.match(csv, /وديعة الفرع/);
    assert.match(csv, /وديعة احتياطية/);
    assert.doesNotMatch(csv, /ودائع قصيرة الأجل/);
    await options();
    await flag('gross').uncheck();
    await action('tb-apply').click();
    assert.deepEqual(await amounts(row('16011')), ['0.00', '0.00', '60.00', '10.00', '60.00', '10.00']);
    assert.deepEqual(await amounts(total), ['0.00', '0.00', '70.00', '70.00', '70.00', '70.00']);
    await action('tb-reset').click();
    await action('tb-expand').click();
    await row('1601').waitFor();
    assert(await row('16012').isHidden());
    assert.deepEqual(await amounts(total), expected);
  });

itemBrowserTest('ينقل ميزان المراجعة الفترة اليومية والعملة إلى الأستاذ ويفصل الافتتاحي عن الحركة في الطباعة والتصدير',
  'trial-dates', async fixture => {
    const { page, post } = fixture;
    const { report, row, field, action, params, amounts, options, download, layout } =
      await trialBalance(fixture, '2025-02', async ({ event, journal }) => {
        for (const [code, month] of [['FY1', '2025-01'], ['FY2', '2025-02']])
          await post('accounting/professional?mode=demo', {
            kind: 'fiscal-year', code, version: 0, values: { name: code, from: month, to: month },
          });
        await event({ type: 'fx_account', ref: 'KWD', currency: 'KWD', precision: '3', fxName: 'دينار' });
        await event({ type: 'fx_rate', ref: 'PRICE', currency: 'KWD', purpose: 'market', fxRate: '12.5' });
        await journal('PRIOR', '2025-01-10', '111', '301', '125');
        await journal('IN', '2025-02-10', '111', '301', '25');
        await journal('OUT', '2025-02-20', '301', '111', '50');
        await journal('AFTER', '2025-02-21', '111', '301', '100');
      });
    await field('tbYear').selectOption('2025-01');
    assert.equal(await field('tbFrom').inputValue(), start);
    assert.equal(await field('tbTo').inputValue(), '2025-01-31');
    await field('tbYear').selectOption('2025-02');
    assert.equal(await field('tbFrom').inputValue(), '2025-02-01');
    assert.equal(await field('tbTo').inputValue(), '2025-02-28');
    await field('tbFrom').fill('2025-02-10');
    await field('tbTo').fill('2025-02-20');
    await field('tbCurrency').selectOption('KWD');
    await action('tb-apply').click();
    for (const [key, value] of Object.entries({
      tbYear: '2025-02', tbFrom: '2025-02-10', tbTo: '2025-02-20', tbCurrency: 'KWD',
    })) assert.equal(params().get(key), value, key);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await row('111').waitFor();
    const expected = ['10.000', '0.000', '2.000', '4.000', '8.000', '0.000'];
    assert.deepEqual(await amounts(row('111')), expected);
    await field('tbFrom').fill('2025-01-31');
    await action('tb-apply').click();
    assert.match(await report.locator('[role=alert]').innerText(),/السنة المالية/);
    assert.equal(params().get('tbFrom'),'2025-02-10');
    await field('tbFrom').fill('2025-02-10');
    await action('tb-apply').click();
    const csv = await download();
    assert.match(csv, /KWD/);
    assert.match(csv, /111/);
    assert(await action('print').count());
    await page.emulateMedia({ media: 'print' });
    assert(await row('111').isVisible());
    assert.deepEqual(await amounts(row('111')), expected);
    assert.match(await report.innerText(), /KWD/);
    await page.emulateMedia({ media: 'screen' });
    await page.setViewportSize({ width: 375, height: 812 });
    await options();
    await layout();
    await row('111').locator('a.acc-link').click();
    const ledger = page.locator('.gl-report');
    await ledger.waitFor();
    for (const [key, value] of Object.entries({
      desk: 'professional', mode: 'demo', account: '111', glFrom: '2025-02-10', glTo: '2025-02-20', glCurrency: 'KWD',
    })) assert.equal(params().get(key), value, key);
    const movement = ref => ledger.locator('tbody [data-action=detail][data-value="' + ref + '"]');
    await movement('IN').waitFor();
    await movement('OUT').waitFor();
    assert.equal(await movement('PRIOR').count(), 0);
    assert.equal(await movement('AFTER').count(), 0);
  });
