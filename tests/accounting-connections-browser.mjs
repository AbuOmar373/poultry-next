import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {chromium} from 'playwright-core';
import {chromiumPath} from '../lib/renewal-export.mjs';
import {today} from '../lib/engine.mjs';
import {isolate} from './fixtures/isolate.mjs';

test('الفوترة والإشعارات والجدولة البنكية والسداد بعملة ثالثة والشيكات والاستقطاع والدفعات المقدمة وفك الارتباط في محاكاة محلية', {timeout:150000}, async t => {
  await isolate(t);
  const dir = await mkdtemp(join(tmpdir(),'bayyad-connections-'));
  const env = {...process.env,DATABASE_URL:process.env.DATABASE_URL ?? '',FARM_PUBLIC_ORIGIN:'',
    FARM_DATA_DIR:process.env.FARM_TEST_POSTGRES ? dir : process.env.FARM_DATA_DIR,
    FARM_SECURE_COOKIE:'0',NEXT_TELEMETRY_DISABLED:'1'};
  delete env.FARM_TEST_POSTGRES;
  delete env.FARM_BANK_CONNECTIONS;
  delete env.FARM_ZATCA_UNITS;
  const server = spawn(process.execPath,['--import','./tests/fixtures/accounting-providers.mjs',
    'backend/dist/main.js','--port','0'],{env,stdio:['ignore','pipe','inherit']});
  let browser;
  try {
    let origin;
    for await (const line of createInterface({input:server.stdout})) {
      origin = line.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
      if (origin) break;
    }
    assert(origin);
    browser = await chromium.launch({headless:true,executablePath:await chromiumPath()});
    const page = await browser.newPage({viewport:{width:390,height:844}});
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    const post = async (path,data) => {
      const response = await page.request.post(origin+'/api/'+path,{headers:{Origin:origin},data});
      assert(response.ok(),path+' '+response.status());
    };
    await post('register',{tenant:'integration-demo',username:'owner',name:'المالك',email:'owner@example.test',
      password:'Temporary-owner-123',farmName:'مزرعة التدريب'});
    const date = today().slice(0,7)+'-01';
    await post('settings?mode=demo',{start:date,name:'مزرعة التدريب'});
    const item = {item:'F01',location:'MAIN',price:'10',qty:'2',party:'مورد'};
    for (const event of [
      {ref:'USD-W',type:'fx_account',currency:'USD',precision:2,fxName:'دولار'},
      {ref:'USD-R',type:'fx_rate',currency:'USD',purpose:'market',fxRate:'3.75'},
      {ref:'EUR-W',type:'fx_account',currency:'EUR',precision:2,fxName:'يورو'},
      {ref:'EUR-R',type:'fx_rate',currency:'EUR',purpose:'market',fxRate:'4.5'},
      {ref:'KWD-W',type:'fx_account',currency:'KWD',precision:3,fxName:'دينار'},
      {...item,ref:'TEST-PO',type:'purchase'},
      {...item,ref:'TEST-SALE',type:'sale',product:'item',price:'20',taxRate:'15',party:'العميل'},
      {ref:'TEST-RECEIPT',type:'receive',amount:'46',cashAccount:'111',invoice:'TEST-SALE'},
    ]) await post('event?mode=demo',{event:{date,...event}});

    const action = name => page.locator('[data-action="acc-'+name+'"]');
    const jump = name => page.locator('[data-acc-jump]').selectOption(name);
    const submit = async (path,confirm=false) => {
      const form = page.locator('#dialog[open] form');
      const previous = await page.locator('.accounting').elementHandle();
      if (confirm) await form.locator('input[name=confirm]').check();
      const [response] = await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname===(path==='event'?'/api/event':'/api/accounting/'+path) && r.request().method()==='POST'),
        form.locator('button[type=submit]').click(),
      ]);
      assert.equal(new URL(response.url()).searchParams.get('mode'),'demo');
      const result = await response.json();
      assert(response.ok(),path+' '+(result.error ?? response.status()));
      await form.waitFor({state:'detached'});
      await page.waitForFunction(el=>!el.isConnected,previous);
      await previous.dispose();
      return result;
    };
    const nextMonth = new Date(date);
    nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1);
    const period = '?mode=demo&month='+nextMonth.toISOString().slice(0,7);
    for (const [width,menu] of [[1280,'.sidebar .nav'],[390,'.mobile-drawer .nav']]) {
      await page.setViewportSize({width,height:844});
      await page.goto(origin+'/'+period,{waitUntil:'domcontentloaded'});
      const openMenu = async () => {
        if (width===390) await page.locator('.mobile-menu-toggle').click();
      };
      await openMenu();
      const advanced = page.locator(menu+' a:last-child');
      assert.equal(await advanced.innerText(),'متقدم');
      assert.equal(await advanced.getAttribute('href'),'/accounts/professional'+period);
      await advanced.click();
      await page.locator('.acc-professional').waitFor();
      assert.equal(page.url(),origin+'/accounts/professional'+period);
      const pro = page.locator(menu+'.professional-nav');
      await openMenu();
      assert.equal(await pro.locator('[aria-current=page]').innerText(),'الصفحة الرئيسية');
      assert.equal(await pro.locator('a[data-action=acc-link]').count(),46);
      for (const statement of ['customers','suppliers','cheque-register','cheque-templates','bank-clearance-summary'])
        assert.equal(await pro.locator('a[href^="/accounts/'+statement+'"]').count(),1);
      assert.equal(await pro.locator('a:last-child.acc-nav-back').innerText(),'العودة للنظام العادي');
      assert.deepEqual(await pro.locator('.acc-nav-group summary').allTextContents(),
        ['تقارير','الخدمات المصرفية','الضرائب','الميزانية','الإعدادات']);
      await pro.locator('summary').last().click();
      await pro.getByRole('link',{name:'السنة المالية',exact:true}).click();
      assert.equal(await page.locator('.acc-detail h1').innerText(),'السنة المالية');
      assert.equal(new URL(page.url()).searchParams.get('section'),'fiscal-year');
      await page.reload({waitUntil:'domcontentloaded'});
      await openMenu();
      const selected = pro.locator('details[open] [aria-current=page]');
      assert.equal(await selected.innerText(),'السنة المالية');
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      await pro.locator('.acc-nav-back').click();
      await advanced.waitFor({state:'attached'});
      assert.equal(page.url(),origin+'/'+period);
      await page.goBack();
      await page.locator('.acc-detail h1').waitFor();
      assert.equal(await selected.textContent(),'السنة المالية');
      await page.goForward();
      await advanced.waitFor({state:'attached'});
      await openMenu();
      await page.locator(menu+' [data-value=accounts]').click();
      await page.locator('.acc-professional-link').waitFor();
      assert.equal(page.url(),origin+'/accounts'+period);
      assert.equal(await page.locator('.professional-nav').count(),0);
      await page.locator('.acc-figure[href^="/accounts/sales-invoices"]').click();
      await page.locator('.acc-detail h1').waitFor();
      assert.equal(await page.locator('.professional-nav').count(),0);
      await page.locator('.acc-crumbs a').first().click();
      await page.locator('.acc-professional-link').click();
      await page.locator('.acc-professional').waitFor();
      // Each destination must render its own view and remain selected in the professional menu.
      const links = page.locator('.sidebar .professional-nav a[data-action=acc-link]');
      const destinations = await links.evaluateAll(items => items.map(item => ({
        label:item.textContent, href:item.href,
      })));
      assert.equal(new Set(destinations.map(row=>row.href)).size,46);
      for (const [index, {label,href}] of destinations.entries()) {
        await links.nth(index).evaluate(link => link.click());
        // Bank reconciliation loads earlier transactions before updating the URL.
        await page.waitForURL(href);
        const row = await page.evaluate(() => {
          const active = document.querySelectorAll('.sidebar .professional-nav [aria-current=page]');
          return {
            active:active.length===1 && active[0].textContent,
            rendered:!!document.querySelector('.accounting .panel') && !/NaN|undefined|Infinity/.test(document.querySelector('.accounting').innerText),
            overflow:document.documentElement.scrollWidth>innerWidth,
          };
        });
        assert.equal(row.active,label);
        assert(row.rendered && !row.overflow,label+' '+width);
        assert(href.endsWith(period.slice(1)),href);
      }
    }
    await page.goto(origin+'/accounts/bank-feed?mode=demo',{waitUntil:'domcontentloaded'});
    await action('feed-sync').and(page.locator('[data-value="111"]')).click();
    assert.equal((await submit('bank-sync')).count,1);
    await action('feed-match').waitFor();
    await page.locator('.acc-crumbs a').first().click();
    await page.locator('.acc-pending a[href^="/accounts/bank-feed"]').click();
    await action('feed-match').click();
    await page.locator('#dialog [name=transactionRef]').selectOption('TEST-RECEIPT');
    const match = await submit('bank-match');
    await page.locator('.accounting').getByText(match.ref,{exact:true}).waitFor();
    await jump('e-invoicing');
    await action('tax-simplified').click();
    await page.locator('#dialog [name=paymentCode]').selectOption('10');
    await page.locator('#dialog [name=unitCode]').selectOption('PCE');
    const draft = await submit('tax-draft');
    assert.equal(draft.status,'draft');
    await action('tax-view').waitFor();
    await jump('zatca-archive');
    await action('tax-sign').click();
    assert.equal((await submit('tax-sign',true)).status,'ready');
    await action('tax-send').waitFor();
    await page.locator('.acc-crumbs a').first().click();
    assert.equal(await page.locator('.acc-pending a').count(),1);
    await page.locator('.acc-pending a[href^="/accounts/zatca-archive"]').click();
    await action('tax-send').click();
    assert.equal((await submit('tax-send',true)).status,'reported');
    await page.locator('.accounting').getByText('تم الإبلاغ',{exact:true}).waitFor();
    assert.equal(await action('tax-send').count(),0);
    await page.locator('.acc-crumbs a').first().click();
    assert.equal(await page.locator('.acc-pending').count(),0);
    await page.locator('.acc-figure[href^="/accounts/sales-invoices"]').click();
    await action('invoice').click();
    await page.locator('#dialog [data-action=acc-tax-view]').click();
    const copy = page.locator('#dialog .acc-tax-copy');
    await copy.locator('img').waitFor();
    assert.match(await copy.innerText(),/تم الإبلاغ/);
    assert.match(await copy.innerText(),/وضع التدريب/);
    assert((await copy.innerText()).includes(draft.uuid));
    assert(await copy.locator('img').evaluate(img=>img.complete && img.naturalWidth>0));
    const close = () => page.locator('#dialog .dialog-head [data-action=close-dialog]').click();
    const button = (name,ref) => page.locator(`[data-action="${name}"][data-value="${ref}"]`);
    const set = async fields => {
      for (const [name,value] of Object.entries(fields)) {
        const input = page.locator(`#dialog [name="${name}"]`);
        if (await input.evaluate(el=>el.tagName==='SELECT')) await input.selectOption(value);
        else await input.fill(value);
      }
    };
    await close();
    for (const [view,type,ref] of [['purchase-invoices','purchase','MULTI-P'],['sales-invoices','sale','MULTI-S']]) {
      await jump(view);
      await action('lines-'+type).click();
      await page.locator('[data-add-line]').click();
      await page.locator('[data-add-line]').click();
      await page.locator('[data-remove-line]').last().click();
      await set({ref,party:'طرف تجريبي',invoiceRateRef:'USD-R',item_1:'F01',location_1:'MAIN',qty_1:'2',price_1:'10',taxRate_1:'15',
        item_2:'F01',location_2:'MAIN',qty_2:'2',price_2:'5',taxRate_2:'5'});
      assert.match(await page.locator('[data-invoice-totals]').innerText(),/33\.50/);
      assert(await page.locator('#dialog').evaluate(d=>d.scrollWidth <= d.clientWidth+1));
      await submit('event');
      await button('acc-invoice',ref).click();
      assert.match(await page.locator('#dialog .acc-invoice').innerText(),/33\.50/);
      await close();
    }
    await button('acc-lines-return','MULTI-S').click();
    await set({ref:'MULTI-RETURN',lineNo:'2',qty:'1',note:'إرجاع بند واحد'});
    await submit('event');
    for (const type of ['credit_note','debit_note']) {
      await button('acc-lines-note','MULTI-S').click();
      await set({ref:type,lineNo:'1',type,amount:'2',note:'تعديل السعر'});
      await submit('event');
    }
    await jump('invoice-notes');
    await button('acc-lines-print','debit_note').click();
    assert.match(await page.locator('#dialog .acc-invoice').innerText(),/2\.30/);
    await close();
    for (const [ref,amount] of [['MULTI-S','5'],['MULTI-P','3']]) {
      await jump('foreign-invoices');
      await button('settle',ref).click();
      await set({ref:ref+'-SETTLE',fxAccount:'USD-W',amount});
      assert(await page.locator('#dialog form').evaluate(form => !new FormData(form).has('cashAccount')));
      await submit('event');
    }
    const ledger = await (await page.request.get(origin+'/api/state?mode=demo')).json();
    assert.equal(ledger.fx.accounts[0].units,2000);
    assert.equal(ledger.invoices.find(i=>i.ref==='MULTI-S').foreign.balance,2325);
    assert.equal(ledger.invoices.find(i=>i.ref==='MULTI-P').foreign.balance,3050);
    assert.equal(ledger.report.cash,4600);
    await jump('e-invoicing');
    await button('acc-tax-simplified','MULTI-S').click();
    await set({paymentCode:'10',unitCode1:'KGM',unitCode2:'KGM'});
    const multi = await submit('tax-draft');
    await button('acc-tax-view',multi.uuid).click();
    await copy.locator('tbody tr').first().waitFor();
    assert.equal(await copy.locator('tbody tr').count(),2);
    await close();
    // Collect 12 USD as 10 EUR. Pay 6 USD as 5 EUR less 10% withholding,
    // print a cheque for the net amount and remit the remaining 0.50 EUR.
    await jump('bank-profiles');
    await action('banking-profile').click();
    await set({ref:'EUR-BANK',fxAccount:'EUR-W',name:'بنك تجريبي',accountType:'جاري',accountTail:'4321'});
    await submit('event');
    await jump('cheque-templates');
    await action('banking-template').click();
    await set({ref:'EUR-TEMPLATE',name:'قالب تجريبي'});
    await submit('event');
    await jump('foreign-invoices');
    for (const [ref,amount] of [['MULTI-S','12'],['MULTI-P','6']]) {
      await button('settle',ref).click();
      await set({ref:ref+'-EUR',amount,fxAccount:'EUR-W',paymentRateRef:'EUR-R'});
      if (ref==='MULTI-P') {
        await set({withholdingRate:'10'});
        assert.match(await page.locator('#dialog form').innerText(),/4\.50 EUR/);
      }
      assert(await page.locator('#dialog form').evaluate(f=>!new FormData(f).has('cashAccount')));
      await submit('event');
    }
    await jump('cheque-register');
    await button('acc-banking-issue','MULTI-P-EUR').click();
    await set({ref:'EUR-CHEQUE',chequeNo:'00151'});
    await submit('event');
    await button('acc-banking-print','EUR-CHEQUE').click();
    assert.match(await page.locator('[data-cheque-amount]').innerText(),/4\.50 EUR/);
    await close();
    await button('detail','MULTI-P-EUR').click();
    const voucher = await page.locator('#dialog').innerText();
    assert.match(voucher,/4\.50 EUR/);
    assert.doesNotMatch(voucher,/undefined|NaN|<span/);
    await close();
    await button('acc-banking-clear','EUR-CHEQUE').click();
    await set({ref:'EUR-CLEAR',note:'كشف تجريبي'});
    await submit('event');
    assert.equal(await button('acc-banking-clear','EUR-CHEQUE').count(),0);
    await jump('tax-withholding');
    await button('acc-collections-certificate','MULTI-P-EUR').click();
    assert.match(await page.locator('#dialog .acc-invoice').innerText(),/EUR/);
    await close();
    await button('acc-collections-remit_tax','MULTI-P-EUR').click();
    await set({ref:'EUR-REMIT',fxAccount:'EUR-W',paymentRateRef:'EUR-R',amount:'0.50'});
    const remittancePreview = await page.locator('[data-remit-preview]').innerText();
    assert.match(remittancePreview,/2\.25 SAR/);
    assert.match(remittancePreview,/5\.00 EUR/);
    assert(await page.locator('#dialog form').evaluate(f=>!new FormData(f).has('cashAccount')));
    await submit('event');
    const final = await (await page.request.get(origin+'/api/state?mode=demo')).json();
    assert.equal(final.balances.WH1,0);
    assert.equal(final.report.cash,4600);
    assert.equal(final.fx.accounts.find(a=>a.ref==='EUR-W').units,5000);
    assert.equal(final.collections.withheld[0].paymentBalance,0);
    assert.equal(final.banking.cheques[0].paymentNet,450);
    assert.equal(final.banking.cheques[0].clearance.ref,'EUR-CLEAR');
    assert.equal(final.fx.movements.filter(m=>m.type==='remit_tax').length,1);
    assert.deepEqual(final.invoices.filter(i=>i.foreign).map(i=>i.foreign.balance).sort(),[1125,2450]);
    for (const ref of ['MULTI-P-EUR','EUR-REMIT']) {
      const event = final.events.find(row=>row.ref===ref);
      assert.ok(event.postedAllocation.applied > 0);
      const response = await page.request.post(origin+'/api/event?mode=demo',{
        headers:{Origin:origin},data:{event:{...event,postedAllocation:{applied:1}}}});
      assert.equal((await response.json()).alreadySaved,true);
    }
    for (const ref of ['MULTI-P-EUR','EUR-W','EUR-R','EUR-CHEQUE']) {
      const response = await page.request.post(origin+'/api/void?mode=demo',{
        headers:{Origin:origin},data:{ref,reason:'محاولة إلغاء مستند مرتبط'}});
      assert.equal(response.status(),400);
    }
    await post('void?mode=demo',{ref:'EUR-CLEAR',reason:'تصحيح المطابقة'});
    const reopened = await (await page.request.get(origin+'/api/state?mode=demo')).json();
    assert.equal(reopened.banking.cheques[0].clearance,undefined);
    assert.deepEqual(reopened.balances,final.balances);
    await jump('exchange-rates');
    await action('fx-schedule').click();
    await page.locator('#acc-fx-schedule [name=enabled]').check();
    assert.equal((await submit('rate-settings')).enabled,true);
    await action('fx-sync').click();
    await set({date});
    assert.deepEqual(await submit('rate-sync'),{count:1,missing:[]});
    assert.match(await page.locator('.accounting').innerText(),/12\.5/);
    await action('fx-schedule').click();
    await page.locator('#acc-fx-schedule [name=enabled]').uncheck();
    assert.equal((await submit('rate-settings')).enabled,false);
    await jump('bank-feed');
    await button('acc-feed-sync','fx:EUR-W').click();
    const auto = page.locator('#acc-feed-sync [name=autoMatch]');
    assert(await auto.isChecked());
    assert.equal(await page.locator('#acc-feed-sync [name=autoPartial]').isChecked(),false);
    await auto.uncheck();
    assert.equal((await submit('bank-sync')).count,3);
    await button('acc-feed-auto','fx:EUR-W').click();
    assert.deepEqual(await submit('bank-auto'),{matched:3,remaining:0});
    await button('acc-feed-sync','fx:EUR-W').click();
    assert.deepEqual(await submit('bank-sync'),{count:0,matched:0,remaining:0});
    const synced = await (await page.request.get(origin+'/api/state?mode=demo')).json();
    assert.deepEqual(synced.balances,final.balances);
    assert.equal(synced.fx.rates.find(r=>r.currency==='KWD').provider,'Frankfurter');
    assert(synced.fx.movements.filter(m=>m.fxAccount==='EUR-W').every(m=>m.clearance));
    assert.equal(synced.banking.cheques[0].clearance.ref,synced.fx.movements.find(m=>m.ref==='MULTI-P-EUR').clearance.ref);
    assert.equal(synced.bankFeed.rows.filter(r=>r.fxAccount && r.clearanceRef).length,3);
    await jump('bank-clearance-summary');
    const summary = page.locator('#acc-bc-filters');
    await summary.locator('[name=bankAccount]').selectOption('fx:EUR-W');
    await summary.locator('[type=submit]').click();
    await page.waitForURL(url=>url.searchParams.get('fxAccount')==='EUR-W');
    const eurCheque = page.locator('.bc-entries tbody tr').filter({hasText:'MULTI-P-EUR'});
    assert.match(await eurCheque.locator('td').nth(6).innerText(),/4\.50 EUR/);
    await jump('currencies');
    await button('acc-statement','fx:USD-W').click();
    const statement = page.locator('#acc-statement');
    const bankDate = synced.fx.movements.find(m=>m.ref==='MULTI-S-SETTLE').date;
    await statement.locator('input[type=file]').setInputFiles({
      name:'wallet.csv',mimeType:'text/csv',buffer:Buffer.from([
        'date,transactionRef,amount',bankDate+',MULTI-S-SETTLE,5.000',bankDate+',MULTI-P-SETTLE,3.00',
      ].join('\n')),
    });
    await statement.locator('[data-line]').check();
    assert.equal((await submit('clearances')).count,1);
    const imported = await (await page.request.get(origin+'/api/state?mode=demo')).json();
    assert.ok(imported.fx.movements.find(m=>m.ref==='MULTI-S-SETTLE').clearance);
    assert.equal(imported.fx.movements.find(m=>m.ref==='MULTI-P-SETTLE').clearance,undefined);
    assert.deepEqual(imported.balances,final.balances);

    await jump('bank-feed');
    const account = imported.bankFeed.connections.find(row=>row.fxAccount==='EUR-W');
    await button('acc-feed-schedule',account.id).click();
    const automatic = page.locator('#acc-feed-schedule [name=autoMatch]');
    assert.equal(await automatic.isChecked(),false);
    await set({time:'23:59',lookback:'5'});
    await automatic.check();
    const partialSchedule = page.locator('#acc-feed-schedule [name=autoPartial]');
    assert.equal(await partialSchedule.isChecked(),false);
    await partialSchedule.check();
    const schedule = await submit('bank-schedule');
    assert.deepEqual([schedule.time,schedule.lookback,schedule.autoMatch,schedule.autoPartial],['23:59',5,true,true]);
    await button('acc-feed-disable',account.id).click();
    assert.equal((await submit('bank-schedule')).enabled,false);

    await jump('unreconcile-payment');
    await button('acc-collections-unlink_payment','MULTI-S-SETTLE').click();
    await set({ref:'USD-UNDO',note:'تصحيح توزيع السند'});
    await submit('event');
    await jump('payment-reconciliation');
    await button('acc-collections-allocate_advance','USD-UNDO').click();
    await set({ref:'USD-PART',invoice:'MULTI-S',amount:'2'});
    assert.match(await page.locator('[data-advance-preview]').innerText(),/7\.50/);
    await submit('event');
    await action('collections-advance').click();
    const selectSaleCustomer = async () => {
      const party = page.locator('#dialog [name=party]');
      await party.click();
      await page.locator('#choice-popup #choice-search').fill('طرف تجريبي');
      const choices = page.locator('#choice-results [role=option]');
      assert.equal(await choices.count(), 2);
      await choices.filter({ hasText: 'MULTI-S' }).click();
      assert.equal(await page.locator('#dialog [name=direction]').inputValue(), 'ar');
      assert.equal(await party.inputValue(), 'طرف تجريبي');
    };
    await selectSaleCustomer();
    await set({ref:'USD-ADV',fxAccount:'USD-W',paymentRateRef:'USD-R',amount:'4'});
    assert.match(await page.locator('[data-advance-preview]').innerText(),/15\.00/);
    assert(await page.locator('#dialog form').evaluate(f=>!new FormData(f).has('cashAccount')));
    await submit('event');
    await button('acc-collections-refund_advance','USD-ADV').click();
    await set({ref:'USD-BACK',paymentRateRef:'USD-R',amount:'1'});
    assert.match(await page.locator('[data-advance-preview]').innerText(),/3\.75/);
    await submit('event');
    await page.locator('.acc-crumbs a').first().click();
    await page.locator('.acc-pending a[href^="/accounts/process-payment-reconciliation"]').click();
    await action('collections-batch').click();
    const boxes = page.locator('#acc-collections-batch [data-match]');
    assert.equal(await boxes.count(),2);
    await boxes.first().check();
    await boxes.last().check();
    assert.match(await page.locator('[data-batch-preview]').innerText(),/22\.50/);
    assert.equal((await submit('reconcile')).count,2);
    const reconciled = await (await page.request.get(origin+'/api/state?mode=demo')).json();
    assert.equal(reconciled.balances.AD2,0);
    assert.equal(reconciled.report.cash,final.report.cash);
    assert.equal(reconciled.fx.accounts.find(a=>a.ref==='USD-W').units,5000);
    assert.deepEqual(reconciled.fx.movements.find(m=>m.ref==='MULTI-S-SETTLE'),
      imported.fx.movements.find(m=>m.ref==='MULTI-S-SETTLE'));
    assert.equal(reconciled.invoices.find(i=>i.ref==='MULTI-S').foreign.balance,
      imported.invoices.find(i=>i.ref==='MULTI-S').foreign.balance-300);
    assert.equal(reconciled.bankFeed.schedules[0].enabled,false);
    // The payment remains a cleared cheque, including its separately remitted withholding.
    await jump('unreconcile-payment');
    await button('acc-collections-unlink_payment','MULTI-P-EUR').click();
    await set({ref:'UNLINK-CHEQUE',note:'تغيير تخصيص السند'});
    await submit('event');
    const stateNow = async () => (await page.request.get(origin+'/api/state?mode=demo')).json();
    const unlinked = await stateNow();
    assert.deepEqual(unlinked.fx.movements,reconciled.fx.movements);
    assert.equal(unlinked.banking.cheques[0].clearance.ref,reconciled.banking.cheques[0].clearance.ref);
    assert.equal(unlinked.collections.withheld[0].balance,0);
    assert.equal(unlinked.collections.advances.find(a=>a.ref==='UNLINK-CHEQUE').foreign.balance,600);
    await jump('payment-reconciliation');
    await action('collections-advance').click();
    await selectSaleCustomer();
    await set({ref:'EUR-ADVANCE',fxAccount:'EUR-W',paymentRateRef:'EUR-R',amount:'5'});
    await submit('event');
    await button('acc-collections-allocate_advance','EUR-ADVANCE').click();
    await set({ref:'EUR-APPLY',invoice:'MULTI-S',amount:'2.5'});
    assert.equal(await page.locator('#dialog [name=invoiceAmount]').inputValue(),'3.00');
    await submit('event');
    const matched = await stateNow();
    const cross = matched.collections.allocations.find(a=>a.ref==='EUR-APPLY');
    assert.deepEqual([cross.advanceAmount,cross.invoiceAmount,cross.paymentRateRef,cross.settlementRateRef],
      [250,300,'EUR-R','USD-R']);
    await jump('process-payment-reconciliation');
    await action('collections-batch').click();
    await page.locator('#dialog tr').filter({hasText:'EUR-ADVANCE'}).locator('[data-match]').check();
    assert.equal((await submit('reconcile')).count,1);
    const batched = await stateNow();
    assert.equal(batched.collections.advances.find(a=>a.ref==='EUR-ADVANCE').foreign.balance,0);
    assert.deepEqual(batched.fx.movements,matched.fx.movements);
    await jump('unreconcile-payment');
    await button('acc-collections-unlink_payment','EUR-APPLY').click();
    await set({ref:'UNDO-CROSS',note:'إعادة توزيع'});
    await submit('event');
    const undo = await stateNow();
    assert.equal(undo.collections.advances.find(a=>a.ref==='EUR-ADVANCE').foreign.balance,250);
    assert.equal(undo.invoices.find(i=>i.ref==='MULTI-S').foreign.balance,
      matched.invoices.find(i=>i.ref==='MULTI-S').foreign.balance);
    // Reuse the sandbox bank row with two equal deposits and a single receipt.
    // Date and signed amount alone cannot identify its journal line.
    const row = undo.bankFeed.rows.find(r=>r.clearanceRef===match.ref);
    assert(row);
    await post('void?mode=demo',{ref:match.ref,reason:'إعادة مطابقة الكشف'});
    await post('event?mode=demo',{event:{date:row.date,type:'journal',ref:'J-CASH',note:'إيداعان',lines:[
      {account:'111',debit:46},{account:'213',credit:92},{account:'111',debit:46},
    ]}});
    await page.goto(origin+'/accounts/bank-feed?mode=demo',{waitUntil:'domcontentloaded'});
    await button('acc-feed-auto','111').click();
    assert.deepEqual(await submit('bank-auto'),{matched:0,remaining:1});
    await button('acc-feed-match',row.id).click();
    const options = page.locator('#acc-feed-match [name=transactionRef]');
    const values = await options.locator('option').evaluateAll(opts=>opts.map(o=>o.value).filter(Boolean));
    for (const id of [['TEST-RECEIPT'],['J-CASH',1],['J-CASH',3]]) assert(values.includes(JSON.stringify(id)));
    await options.selectOption(JSON.stringify(['J-CASH',3]));
    const linked = await submit('bank-match');
    const checked = await stateNow();
    assert.deepEqual(checked.clearances.filter(c=>c.transactionRef==='J-CASH').map(c=>[c.ref,c.lineNo]),[[linked.ref,3]]);
    assert.equal(checked.bankFeed.rows.find(r=>r.id===row.id).clearanceRef,linked.ref);
    await post('void?mode=demo',{ref:linked.ref,reason:'تصحيح البند'});
    const released = await stateNow();
    assert(!released.bankFeed.rows.find(r=>r.id===row.id).clearanceRef);
    assert.deepEqual(released.balances,checked.balances);
    await page.setViewportSize({width:390,height:844});
    await page.reload({waitUntil:'domcontentloaded'});
    await button('acc-feed-sync','111').click();
    assert.equal((await submit('bank-sync')).count,1);
    const otherDeposit = (await stateNow()).bankFeed.rows.find(r=>r.cashAccount==='111' && r.id!==row.id);
    await button('acc-feed-allocate',row.id).click();
    const editor = page.locator('#acc-feed-allocate');
    const allocation = name => editor.locator('[name="'+name+'"]');
    assert.equal(await allocation('bankRow0').inputValue(),row.id);
    await allocation('voucher0').selectOption(JSON.stringify(['TEST-RECEIPT']));
    assert.equal(Number(await allocation('portion0').inputValue()),46);
    await allocation('portion0').fill('16');
    await editor.locator('[data-bank-add]').click();
    await allocation('voucher1').selectOption(JSON.stringify(['J-CASH',3]));
    assert.equal(Number(await allocation('portion1').inputValue()),30);
    await editor.locator('[data-bank-add]').click();
    await allocation('bankRow2').selectOption(otherDeposit.id);
    await allocation('voucher2').selectOption(JSON.stringify(['J-CASH',3]));
    assert.equal(Number(await allocation('portion2').inputValue()),16);
    await allocation('portion2').fill('17');
    assert(await editor.locator('[type=submit]').isDisabled());
    await allocation('portion2').fill('16');
    assert(await page.locator('#dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    assert.deepEqual(await submit('bank-match'),{count:3});
    const distributed = await stateNow();
    const splitBank = distributed.bankFeed.rows.find(r=>r.id===row.id);
    assert.deepEqual(splitBank.allocations.map(a=>[a.transactionRef,a.lineNo,a.allocatedAmount]),
      [['TEST-RECEIPT',undefined,1600],['J-CASH',3,3000]]);
    assert.equal(splitBank.remainingAmount,0);
    assert.equal(distributed.bankFeed.rows.find(r=>r.id===otherDeposit.id).remainingAmount,400);
    assert.deepEqual(distributed.balances,released.balances);
    await button('acc-feed-allocate',otherDeposit.id).click();
    await allocation('voucher0').selectOption(JSON.stringify(['TEST-RECEIPT']));
    assert.equal(Number(await allocation('portion0').inputValue()),4);
    assert.equal(await allocation('voucher0').locator('option[value=\'["J-CASH",3]\']').count(),0);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    if (server.exitCode == null && !server.signalCode) {
      const exited = once(server,'exit');
      server.kill();
      const force = setTimeout(()=>server.kill('SIGKILL'),4000);
      await exited;
      clearTimeout(force);
    }
    await rm(dir,{recursive:true,force:true});
  }
});
