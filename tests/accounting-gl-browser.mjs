import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

const start = '2025-02-01';

async function ledger({ page, origin, post }, setup) {
  await post('settings?mode=demo', { start, name:'مزرعة بيّاض' });
  await setup(event => post('event?mode=demo', { event:{date:start, ...event} }));
  await page.setViewportSize({width:1440, height:900});
  await page.goto(origin + '/accounts/general-ledger?desk=professional&mode=demo&month=2025-02',
    {waitUntil:'domcontentloaded'});
  const report = page.locator('.gl-report');
  await report.waitFor();
  const controls = report.locator('.gl-options');
  const field = key => report.locator('[data-gl="' + key + '"]');
  const flag = key => report.locator('[data-gl-flag="' + key + '"]');
  const action = key => page.locator('.acc-detail [data-action="acc-' + key + '"]');
  const links = ref => report.locator('tbody:visible [data-action=detail][data-value="' + ref + '"]');
  const rows = ref => report.locator('tbody:visible tr').filter({ has:page.locator('[data-action=detail][data-value="' + ref + '"]') });
  const visible = async ref => links(ref).first().waitFor();
  const params = () => new URL(page.url()).searchParams;
  async function expand(section) {
    if (!await section.evaluate(el => el.open)) await section.locator('summary').first().click();
  }
  async function apply() {
    await action('gl-apply').click();
    await report.waitFor();
  }
  async function download() {
    const button = action('export');
    if (!await button.isVisible()) await expand(button.locator('xpath=ancestor::details[1]'));
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    assert.match(file.suggestedFilename(), /general-ledger.*\.csv$/);
    return readFile(await file.path(), 'utf8');
  }
  async function layout() {
    assert.equal(await report.evaluate(el => getComputedStyle(el).direction), 'rtl');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.doesNotMatch(await report.innerText(), /NaN|undefined|Infinity/);
  }
  return {report, field, flag, action, links, rows, visible, params, expand, apply, download, layout,
    options:() => expand(controls)};
}

itemBrowserTest('الأستاذ العام يحتفظ بنطاق الأيام والحسابات وعملة العرض ويصدّر القيود الملغاة للمراجعة',
  'ledger-currency', async fixture => {
    const {page, post} = fixture;
    const {report, field, flag, action, links, rows, visible, params, expand, options, apply, download, layout} =
      await ledger(fixture, async event => {
        await post('master?mode=demo', {kind:'account', value:{code:'119', group:'asset', cash:true, name:'بنك ثانٍ'}});
        await event({type:'fx_account', ref:'KWD', currency:'KWD', precision:'3', fxName:'دينار'});
        await event({type:'fx_rate', ref:'RATE', currency:'KWD', purpose:'market', fxRate:'12.5'});
        const command = body => post('accounting/journal-entry?mode=demo', body);
        const submit = (ref, day, lines) => command({action:'submit', version:0,
          event:{type:'journal', date:'2025-02-' + day, ref, note:'تمويل', lines}});
        await event({type:'capital', ref:'PRIOR', date:'2025-02-09', amount:'200'});
        await submit('FOREIGN', '10', [
          {account:'111', debit:'1.203', rateRef:'RATE', remark:'ملاحظة الصرف'},
          {account:'301', credit:'15.04'},
        ]);
        await submit('VOIDED', '12', [{account:'111', debit:'999'}, {account:'301', credit:'999'}]);
        await command({action:'cancel', originalRef:'VOIDED', reason:'إلغاء التمويل المكرر'});
        await submit('OUTSIDE', '19', [{account:'519', debit:'13'}, {account:'301', credit:'13'}]);
        await submit('SECOND', '20', [{account:'119', debit:'25'}, {account:'301', credit:'25'}]);
        await event({type:'capital', ref:'LATER', date:'2025-02-21', amount:'90'});
      });
    await layout();
    await report.locator('[data-acc-filter=account]').selectOption('111');
    await visible('FOREIGN');
    assert.equal(await links('SECOND').count(), 0);
    const cancelled = report.locator('tbody:visible tr').filter({hasText:'VOIDED'});
    assert.equal(await cancelled.count(), 0);
    await options();
    await field('glFrom').fill('2025-02-10');
    await field('glTo').fill('2025-02-20');
    await field('groupBy').selectOption('none');
    await flag('remarks').check();
    await flag('transaction').check();
    const accounts = report.locator('details[data-gl-multi=account]');
    await expand(accounts);
    await accounts.locator('input[type=checkbox][value="119"]').check();
    await apply();
    await visible('SECOND');
    assert.equal(params().get('glFrom'), '2025-02-10');
    assert.equal(params().get('glTo'), '2025-02-20');
    assert(params().get('glMulti')?.includes('119'));
    await page.reload({waitUntil:'domcontentloaded'});
    await visible('FOREIGN');
    for (const ref of ['PRIOR','LATER','OUTSIDE']) assert.equal(await links(ref).count(), 0, ref);
    for (const ref of ['FOREIGN','SECOND']) assert.equal(await links(ref).count(), 1, ref);
    const foreign = await rows('FOREIGN').innerText();
    for (const text of ['15.04','215.04','KWD','1.203','ملاحظة الصرف']) assert(foreign.includes(text), foreign);
    const csv = await download();
    assert.match(csv, /FOREIGN/);
    assert.match(csv, /SECOND/);
    assert.match(csv, /1\.203/);
    assert.doesNotMatch(csv, /VOIDED|OUTSIDE|PRIOR|LATER/);
    const column=index=>report.locator('th [data-column-search]').nth(index);
    await column(1).fill('foreign');
    await column(5).fill('١٥٫٠٤');
    assert.equal(await report.locator('.gl-matches bdi').innerText(),'1');
    assert.equal(await rows('SECOND').isVisible(),false);
    assert.equal(await rows('FOREIGN').locator('td').nth(7).innerText(),'215.04');
    const filtered=await download();
    assert.match(filtered,/FOREIGN/);
    assert.doesNotMatch(filtered,/SECOND|الإجمالي|رصيد ختامي/);
    await column(5).fill('23');
    assert.equal(await report.locator('.gl-matches bdi').innerText(),'0');
    await action('gl-clear-search').click();
    await visible('SECOND');
    assert(await report.locator('tr.total').isVisible());
    assert(await action('print').count());
    await page.emulateMedia({media:'print'});
    const printed = (await page.locator('.acc-detail tbody:visible').allInnerTexts()).join(' ');
    for (const term of ['FOREIGN','SECOND','ملاحظة الصرف']) assert(printed.includes(term), printed);
    assert.doesNotMatch(printed, /VOIDED|OUTSIDE|PRIOR|LATER/);
    await page.emulateMedia({media:'screen'});
    await page.setViewportSize({width:375, height:812});
    await options();
    await field('glCurrency').selectOption('KWD');
    await flag('cancelled').check();
    await layout();
    await apply();
    await cancelled.first().waitFor();
    assert.equal(await links('VOIDED').count(), 0);
    assert.equal(await cancelled.first().locator('td').nth(7).innerText(),'');
    assert.equal(await cancelled.first().locator('td').nth(8).innerText(),'');
    assert.equal(params().get('glCurrency'), 'KWD');
    assert.match(await rows('SECOND').innerText(), /2\.000/);
    await layout();
    const audit = await download();
    assert.match(audit, /VOIDED/);
    assert.match(audit, /إلغاء التمويل المكرر/);
    assert.doesNotMatch(audit, /PRIOR|LATER|OUTSIDE/);
  });

itemBrowserTest('تعرض الفترة الخالية الافتتاح والإجمالي والإقفال في الشاشة والتصدير',
  'ledger-empty',async fixture=>{
    const {report,download}=await ledger(fixture,async()=>{});
    assert.match(await report.innerText(),/لا توجد حركات في الفترة/);
    const rows=report.locator('tbody tr');
    assert.equal(await rows.count(),3);
    const csv=await download();
    for (const [index,title] of ['رصيد افتتاحي','الإجمالي','رصيد ختامي'].entries()) {
      assert((await rows.nth(index).innerText()).includes(title));
      assert(csv.includes(title));
    }
    assert.equal(await rows.last().locator('td').nth(7).innerText(),'0.00');
  });

itemBrowserTest('تصنيف دفتر الأستاذ يفصل العميل عن المورد المتطابق في الاسم ويربط السداد بالفاتورة المقابلة',
  'ledger-parties', async fixture => {
    const party = 'تجارة الحبوب';
    const {report, options, expand, field, action, visible, links, params, apply, download} =
      await ledger(fixture, async event => {
        const item = {item:'F01', location:'MAIN', party};
        await event({type:'capital', ref:'SEED', amount:'150'});
        await event({...item, type:'purchase', ref:'BUY', qty:'10', price:'4'});
        await event({...item, type:'purchase', ref:'SUPPLIER2', party:'مورد آخر', qty:'1', price:'4'});
        await event({...item, type:'sale', product:'item', ref:'SELL', qty:'1', price:'12', date:'2025-02-03'});
        await event({type:'pay', ref:'PAID', invoice:'BUY', amount:'23', cashAccount:'111', date:'2025-02-05'});
        await event({type:'receive', ref:'GOT', invoice:'SELL', amount:'7', cashAccount:'111', date:'2025-02-05'});
      });
    await options();
    await field('groupBy').selectOption('party');
    await field('partyType').selectOption('supplier');
    const parties = report.locator('details[data-gl-multi=party]');
    await expand(parties);
    await parties.locator('input[type=checkbox][value="' + party + '"]').check();
    await apply();
    await visible('PAID');
    await visible('BUY');
    assert.equal(params().get('groupBy'), 'party');
    assert((await report.locator('tbody:visible').allInnerTexts()).join(' ').includes(party));
    for (const ref of ['SELL','GOT','SEED','SUPPLIER2']) assert.equal(await links(ref).count(), 0, ref);
    await options();
    await field('partyType').selectOption('customer');
    await field('against').fill('SELL');
    await apply();
    await visible('GOT');
    for (const ref of ['BUY','PAID','SEED']) assert.equal(await links(ref).count(), 0, ref);
    const csv = await download();
    assert.match(csv, /GOT/);
    assert.match(csv, /SELL/);
    assert.doesNotMatch(csv, /PAID|BUY|SEED/);
    if (!await action('gl-reset').isVisible()) await options();
    await action('gl-reset').click();
    await visible('SEED');
    await visible('BUY');
    await visible('GOT');
    assert.equal(params().get('against'), null);
    assert.equal(params().get('desk'), 'professional');
    assert.equal(params().get('mode'), 'demo');
  });

itemBrowserTest('عرض محفظة الأستاذ بوحداتها أو بقيمتها الدفترية وسعر الإقفال دون خلطهما',
  'ledger-wallet', async fixture=>{
    const {field,flag,rows,options,apply,params,visible,download}=await ledger(fixture,async event=>{
      await event({type:'capital',ref:'FUND',amount:'30'});
      await event({type:'fx_account',ref:'W',currency:'USD',precision:2,fxName:'دولار'});
      await event({type:'fx_rate',ref:'USD1',currency:'USD',purpose:'market',fxRate:'3.75'});
      await event({type:'fx_buy',ref:'BUY',fxAccount:'W',rateRef:'USD1',cashAccount:'111',units:'4'});
      await event({type:'fx_rate',ref:'USD2',currency:'USD',purpose:'market',fxRate:'3.8',date:'2025-02-03'});
      await event({type:'fx_revalue',ref:'REVALUE',fxAccount:'W',rateRef:'USD2',date:'2025-02-03'});
      await event({type:'fx_rate',ref:'USD3',currency:'USD',purpose:'market',fxRate:'4',date:'2025-02-15'});
    });
    await options();
    await field('fxAccount').selectOption('W');
    assert.equal(await field('glCurrency').inputValue(),'USD');
    await apply();
    await visible('REVALUE');
    assert.equal(params().get('account'),'FX1');
    const balance=async ref=>rows(ref).locator('td').nth(7).innerText();
    assert.equal(await balance('BUY'),'4.00');
    assert.equal(await balance('REVALUE'),'4.00');
    await options();
    await flag('company').check();
    await apply();
    assert.equal(await balance('REVALUE'),'15.20');
    await options();
    await flag('company').uncheck();
    await flag('closingRate').check();
    await apply();
    assert.equal(await balance('REVALUE'),'3.80');
    await options();
    await flag('ignoreFx').check();
    await apply();
    assert.doesNotMatch(await download(),/REVALUE/);
  });
