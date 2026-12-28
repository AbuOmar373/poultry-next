import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { reportViews } from '../public/accounting-menu.js';

// The browser integration test supplies its newly registered owner and isolated
// server. Leave its live books untouched and return to the original workspace.
export async function checkAccounting(owner, origin) {
  const desktop = owner.viewportSize();
  const action = (name, value) => owner.locator(`[data-action="${name}"]` +
    (value == null ? '' : `[data-value="${value}"]`));
  const jump = (view) => owner.locator('[data-acc-jump]').selectOption(view);
  const row = (ref) => owner.locator('.accounting tbody tr').filter({ has: action('detail', ref) });
  const view = (name) => owner.locator(`.acc-group a[href^="/accounts/${name}"]`);
  const field = (name) => owner.locator(`#dialog [name="${name}"]`);

  async function submit(values, endpoint = 'event') {
    assert.equal(await owner.locator('#mode').inputValue(), 'demo');
    const form = owner.locator('#dialog[open] form');
    for (const [name, value] of Object.entries(values)) {
      const control = field(name);
      if (await control.evaluate((el) => el.tagName === 'SELECT')) await control.selectOption(value);
      else await control.fill(value);
    }
    const [response] = await Promise.all([
      owner.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/' + endpoint),
      form.locator('button[type=submit]').click(),
    ]);
    assert.equal(new URL(response.url()).searchParams.get('mode'), 'demo');
    assert(response.ok(), endpoint + ' ' + response.status());
    // Closing the dialog precedes the asynchronous ledger refresh. Wait for
    // the old form to be removed before interacting with the next view.
    await owner.locator('#dialog form').waitFor({ state: 'detached' });
  }

  await owner.goto(origin + '/accounts?mode=demo', { waitUntil: 'domcontentloaded' });
  const professional = owner.locator('.acc-professional-link');
  await professional.waitFor();
  assert.equal(await owner.locator('.acc-groups, #acc-search, [data-action=acc-journal]').count(),0);
  await action('event','sale').click();
  assert.equal(await owner.locator('#event-form .acc-options').evaluate(el=>el.open),false);
  await owner.locator('#event-form .acc-options summary').click();
  assert(await field('dueDate').isVisible());
  await owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();
  await professional.click();
  await view('bank-accounts').waitFor();
  assert.equal(new URL(owner.url()).pathname,'/accounts/professional');
  assert.equal(await owner.locator('.acc-group a').count(), reportViews.size);
  const directory = owner.locator('#acc-search');
  await directory.fill('قَوالب القيود');
  assert.equal(await owner.locator('[data-acc-count]').innerText(), '1');
  assert(await view('journal-templates').isVisible());
  assert(await view('bank-accounts').isHidden());
  await directory.fill('no-matching-accounting-screen');
  assert.equal(await owner.locator('.acc-group:visible').count(), 0);
  await directory.clear();
  assert.equal(await owner.locator('.acc-group a:visible').count(), reportViews.size);
  await view('bank-accounts').click();
  await action('acc-account', 'cash').click();
  await submit({ code: '1108', name: 'بنك التدريب' }, 'master');
  await owner.locator('.accounting tr').filter({ hasText: 'بنك التدريب' }).waitFor();

  await jump('journal-entry');
  await action('acc-journal').click();
  await submit({ ref: 'ACCT-DEMO', account0: '1108', debit0: '175.25', account1: '301',
    credit1: '175.25', note: 'تمويل للتدريب' }, 'accounting/journal-entry');
  await jump('general-ledger');
  await owner.locator('[data-acc-filter=account]').selectOption('1108');
  await owner.reload({ waitUntil: 'domcontentloaded' });
  await row('ACCT-DEMO').waitFor();
  assert.equal(await owner.locator('[data-acc-filter=account]').inputValue(), '1108');
  assert.equal(await row('ACCT-DEMO').locator('td').nth(7).innerText(), '175.25');

  await jump('bank-reconciliation');
  await owner.locator('[data-acc-filter=account]').selectOption('1108');
  await row('ACCT-DEMO').locator('[data-action=acc-clear]').click();
  await submit({ ref: 'ACCT-CLEAR' });
  await action('void', 'ACCT-CLEAR').waitFor();
  await owner.locator('#f-statement').fill('175.25');
  assert.equal(await owner.locator('[data-acc-difference]').innerText(), '0.00');

  await jump('journal-entry');
  await action('acc-reverse', 'ACCT-DEMO').click();
  await submit({ ref: 'ACCT-REV', note: 'عكس تمويل التدريب' });
  await jump('general-ledger');
  await owner.locator('[data-acc-filter=account]').selectOption('1108');
  assert.deepEqual(await row('ACCT-REV').locator('td .num').allInnerTexts(), ['0.00', '175.25', '0.00', '0.00']);

  await jump('bank-reconciliation');
  await owner.locator('[data-acc-filter=account]').selectOption('1108');
  const clearanceDate = await row('ACCT-REV').locator('td').first().innerText();
  await action('acc-statement', '1108').click();
  const statement = owner.locator('#acc-statement');
  await statement.locator('input[type=file]').setInputFiles({
    name: 'statement.csv', mimeType: 'text/csv',
    buffer: Buffer.from(['date,transactionRef,amount', clearanceDate + ',ACCT-REV,-175.25',
      clearanceDate + ',ACCT-DEMO,175.25', clearanceDate + ',UNMATCHED,1.00'].join('\r\n')),
  });
  const match = statement.locator('input[type=checkbox]');
  await match.waitFor();
  assert.equal(await match.isChecked(), false);
  assert.equal(await statement.locator('button[type=submit]').isDisabled(), true);
  await match.check();
  const [request] = await Promise.all([
    owner.waitForRequest((r) => new URL(r.url()).pathname === '/api/accounting/clearances'),
    submit({}, 'accounting/clearances'),
  ]);
  const body = request.postDataJSON();
  assert.deepEqual(body, { cashAccount: '1108', entries: [
    { ref: body.entries[0].ref, transactionRef: 'ACCT-REV', amount: -17525, date: clearanceDate },
  ] });
  await row('ACCT-REV').locator('[data-action=void]').waitFor();

  await jump('budget');
  await action('acc-budget').click();
  await submit({ 'target-513': '125.75' }, 'accounting/budget');
  const budget = owner.locator('.accounting tr').filter({ hasText: '513 ·' });
  assert.deepEqual(await budget.locator('.num').allInnerTexts(), ['125.75', '0.00', '125.75']);

  await jump('owner-equity');
  await action('event', 'capital').click();
  await submit({ ref: 'ACCT-CAP', amount: '200' });
  await jump('settings');
  await action('acc-settings').click();
  await submit({ purchaseDays: '30', purchaseTax: '15' }, 'accounting/settings');
  await jump('purchase-invoices');
  await action('event', 'purchase').click();
  assert.equal(Number(await field('taxRate').inputValue()), 15);
  assert.equal(Date.parse(await field('dueDate').inputValue()) - Date.parse(await field('date').inputValue()), 30 * 86400000);
  await submit({ ref: 'ACCT-PO', item: 'F01', location: 'MAIN', qty: '3', price: '20',
    party: 'مورد التدريب' });
  await action('acc-invoice', 'ACCT-PO').click();
  const preview = owner.locator('#dialog .acc-invoice');
  assert.match(await preview.innerText(), /مورد التدريب/);
  assert.deepEqual(await preview.locator('.summary-list .num').allInnerTexts(), ['60.00', '9.00', '69.00', '0.00', '0.00']);
  await owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();
  await action('acc-return', 'ACCT-PO').click();
  await submit({ ref: 'ACCT-RET', qty: '1', note: 'إرجاع عبوة' });
  await action('settle', 'ACCT-PO').click();
  assert.equal(await field('amount').inputValue(), '46.00');
  await submit({ ref: 'ACCT-PAY' });
  assert.equal(await action('settle', 'ACCT-PO').count(), 0);
  await jump('payments');
  assert.match(await row('ACCT-PAY').innerText(), /46\.00/);

  async function enter(name, values, value) {
    await action(name, value).click();
    await submit(values);
  }

  await jump('share-transfer');
  await enter('acc-shares-holder', { ref: 'SH-H', code: 'AA', name: 'مساهم التدريب' });
  await enter('acc-shares-type', { ref: 'SH-T', code: 'ST', name: 'عادي', price: '10' });
  await enter('acc-shares-issue', { ref: 'SH-I', shareType: 'ST', toHolder: 'AA', firstShare: '1',
    count: '10', cashAccount: '111' });
  assert.match(await row('SH-I').innerText(), /100\.00/);
  await jump('share-balance');
  assert.match(await owner.locator('.accounting tbody').innerText(), /100\.00%/);

  await jump('currencies');
  await enter('acc-fx-account', { ref: 'FX-A', fxName: 'الدولار', currency: 'USD' });
  await enter('acc-fx-rate', { ref: 'FX-R', fxRate: '3.75' }, 'USD');
  await enter('acc-fx-buy', { ref: 'FX-B', units: '4', rateRef: 'FX-R', cashAccount: '111' }, 'FX-A');
  await jump('currency-ledger');
  assert.match(await row('FX-B').innerText(), /15\.00/);

  await jump('deferred-accounting');
  await action('acc-accruals-contract').click();
  await submit({ ref: 'ACCT-DEF', name: 'خدمة التدريب', flow: 'income', amount: '20', party: 'عميل التدريب',
    serviceEnd: await field('serviceStart').inputValue(), basis: 'months', cashAccount: '111' });
  await jump('recognition-schedule');
  assert.deepEqual(await row('ACCT-DEF').locator('.num').allInnerTexts(), ['20.00', '0.00']);

  async function importRows(kind, lines) {
    await action('acc-import-' + kind).click();
    await owner.locator('#acc-import-file').setInputFiles({
      name: kind + '.csv', mimeType: 'text/csv', buffer: Buffer.from(lines.join('\r\n')),
    });
    await owner.locator('#dialog [data-preview] tbody tr').first().waitFor();
    await submit({}, 'accounting/import');
  }
  await jump('chart-import');
  await importRows('account', ['code,name,group,parent,isGroup,cash',
    '1901,صندوق الفرع,asset,1900,false,true', '1900,صناديق الفروع,asset,,true,false']);
  assert.match(await owner.locator('.accounting tbody').innerText(), /صندوق الفرع/);
  await jump('opening-invoice-tool');
  await importRows('opening', ['ref,party,direction,amount,dueDate,note',
    'ACCT-OPEN,"عميل, الفرع",ar,24.50,' + clearanceDate + ',']);
  assert.match(await owner.locator('.accounting tbody').innerText(), /24\.50/);

  await jump('purchase-invoices');
  await enter('event', { ref: 'ACCT-PO2', item: 'F01', location: 'MAIN', qty: '1', price: '100',
    party: 'مورد التدريب' }, 'purchase');
  await jump('payment-reconciliation');
  await enter('acc-collections-advance', { ref: 'ACCT-ADV', direction: 'ap', party: 'مورد التدريب',
    amount: '15', cashAccount: '111' });
  await enter('acc-collections-allocate_advance', { ref: 'ACCT-MATCH', invoice: 'ACCT-PO2',
    amount: '15' }, 'ACCT-ADV');
  assert.equal(await action('acc-collections-allocate_advance', 'ACCT-ADV').count(), 0);
  await jump('purchase-invoices');
  await action('settle', 'ACCT-PO2').click();
  assert.equal(await field('amount').inputValue(), '100.00');
  await submit({ ref: 'ACCT-PAY2', withholdingRate: '5', cashAccount: '111' });
  await jump('tax-withholding');
  assert.deepEqual(await row('ACCT-PAY2').locator('.num').allInnerTexts(), ['100.00', '5.00', '5.00']);

  // A cheque represents the existing net payment after withholding.
  await jump('bank-profiles');
  await enter('acc-banking-profile', { ref: 'ACCT-BANK', cashAccount: '111', name: 'مصرف التدريب',
    accountType: 'جاري', accountTail: '0123' });
  await jump('cheque-templates');
  await enter('acc-banking-template', { ref: 'ACCT-TPL', name: 'قالب التدريب' });
  await jump('cheque-register');
  await enter('acc-banking-issue', { ref: 'ACCT-CHQ', chequeNo: '00071' }, 'ACCT-PAY2');
  await action('acc-banking-print', 'ACCT-CHQ').click();
  assert.match(await preview.innerText(), /95\.00/);
  await owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();

  await jump('payment-reconciliation');
  await action('acc-collections-advance').click();
  await field('party').click();
  await field('party').fill('ACCT-OPEN');
  await field('party').press('Enter');
  assert.equal(await field('party').inputValue(), 'عميل, الفرع');
  assert.equal(await field('direction').inputValue(), 'ar');
  await submit({ref:'ACCT-AR-ADV', amount:'5.25', cashAccount:'111'});
  await jump('process-payment-reconciliation');
  await action('acc-collections-batch').click();
  const proposal = owner.locator('#dialog tr').filter({hasText:'ACCT-AR-ADV'});
  assert.match(await proposal.innerText(), /5\.25/);
  await proposal.locator('[data-match]').check();
  await submit({}, 'accounting/reconcile');
  await jump('receivables');
  assert.match(await row('ACCT-OPEN').innerText(), /19\.25/);

  // Feed the local consolidation tool an independent demo snapshot. No other
  // farm or live account is needed for this round trip.
  await jump('consolidated-trial-balance');
  const [download] = await Promise.all([
    owner.waitForEvent('download'), action('acc-consolidation-export').click(),
  ]);
  const file = JSON.parse(await readFile(await download.path(), 'utf8'));
  assert.equal(file.mode, 'demo');
  assert.equal(file.rows.find(r => r.account === 'SH1').credit, 10000);
  assert.doesNotMatch(JSON.stringify(file), /مورد التدريب|ACCT-PAY2/);
  await action('acc-consolidation-import').click();
  await owner.locator('#consolidation-files').setInputFiles({
    name: 'peer.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...file, tenant: 'demo-peer', name: 'مزرعة الفرع' })),
  });
  await owner.locator('#consolidation-editor [data-approve]').click();
  await action('acc-consolidation-remove', 'demo-peer').waitFor();
  await jump('consolidated-report');
  assert.match(await owner.locator('.accounting').innerText(), /demo-peer/);
  await action('acc-consolidation-clear').click();
  assert.doesNotMatch(await owner.locator('.accounting').innerText(), /demo-peer/);

  // Verify the common book, all books and then the selected book separately.
  await jump('cost-centers');
  await enter('acc-setup-cost_center', { ref: 'ACCT-CC', name: 'مركز التدريب' });
  await jump('finance-books');
  await enter('acc-setup-finance_book', { ref: 'ACCT-BOOK', name: 'دفتر التدريب' });
  await jump('journal-templates');
  await enter('acc-journal', { ref: 'ACCT-JT', name: 'قالب مصروفات', note: 'مصروف التدريب',
    account0: '513', debit0: '13.25', account1: '111', credit1: '13.25' }, 'template');
  await action('acc-journal', 'use:ACCT-JT').click();
  for (const [name, value] of Object.entries({ account0: '513', debit0: '13.25', account1: '111',
    credit1: '13.25', note: 'مصروف التدريب' })) assert.equal(await field(name).inputValue(), value);
  await submit({ ref: 'ACCT-CENTER', center: 'ACCT-CC' });
  await enter('acc-journal', { ref: 'ACCT-BOTH', center: 'ACCT-CC', book: 'ACCT-BOOK',
    debit0: '2.50', credit1: '2.50' }, 'use:ACCT-JT');
  await jump('trial-balance');
  const center = owner.locator('[data-acc-filter=center]');
  const book = owner.locator('[data-acc-filter=book]');
  const expense = owner.locator('.accounting tbody tr').filter({ hasText: '513 ·' });
  await center.selectOption('ACCT-CC');
  assert.equal(await expense.locator('.num').nth(2).innerText(), '13.25');
  await owner.locator('.tb-options > summary').click();
  await owner.locator('[data-tb-flag=allBooks]').check();
  await action('acc-tb-apply').click();
  assert.equal(await expense.locator('.num').nth(2).innerText(), '15.75');
  await book.selectOption('ACCT-BOOK');
  assert.equal(await expense.locator('.num').nth(2).innerText(), '2.50');
  await expense.locator('a').click();
  assert.equal(await center.inputValue(), 'ACCT-CC');
  assert.equal(await book.inputValue(), 'ACCT-BOOK');
  assert.equal(await owner.locator('[data-acc-filter=account]').inputValue(), '513');
  assert.equal(await row('ACCT-CENTER').count(), 0);
  assert.deepEqual(await row('ACCT-BOTH').locator('.num').allInnerTexts(), ['2.50', '0.00', '2.50', '0.00']);

  await jump('purchase-invoices');
  await enter('event', { ref: 'ACCT-FX-PO', item: 'F01', location: 'MAIN', qty: '1',
    invoiceRateRef: 'FX-R', price: '8', taxRate: '15', party: 'مورد العملات' }, 'purchase');
  await jump('foreign-invoices');
  assert.match(await row('ACCT-FX-PO').innerText(), /34\.50/);
  await action('settle', 'ACCT-FX-PO').click();
  assert.equal(await field('amount').inputValue(), '9.20');
  assert.equal(await field('settlementRateRef').inputValue(), 'FX-R');
  await submit({ ref: 'ACCT-FX-PAY', amount: '1.20', cashAccount: '111' });
  await jump('sales-invoices');
  await enter('event', { ref: 'ACCT-FX-SALE', product: 'item', item: 'F01', location: 'MAIN', qty: '1',
    invoiceRateRef: 'FX-R', price: '10', taxRate: '15', party: 'عميل العملات' }, 'sale');
  await jump('foreign-invoices');
  await action('settle', 'ACCT-FX-SALE').click();
  assert.equal(await field('amount').inputValue(), '11.50');
  await submit({ ref: 'ACCT-FX-RECEIPT', amount: '1.20', cashAccount: '111' });
  await jump('payments');
  assert.match(await row('ACCT-FX-RECEIPT').innerText(), /4\.50/);

  await jump('sales-invoices');
  await enter('event', { ref: 'ACCT-ZSALE', product: 'item', item: 'F01', location: 'MAIN', qty: '1',
    price: '20', taxRate: '15', party: 'عميل الفوترة' }, 'sale');
  await action('acc-invoice', 'ACCT-ZSALE').waitFor();

  await jump('bank-feed');
  assert.equal(await action('acc-feed-sync').count(), 0);
  await jump('e-invoicing');
  await action('acc-tax-simplified','ACCT-ZSALE').click();
  await submit({paymentCode:'10', unitCode:'PCE', description:'عبوة تدريب', sellername:'مزرعة التدريب',
    sellervat:'310000000000003', sellercrn:'1234512345', sellerstreet:'طريق المزرعة', sellerbuilding:'1234',
    sellerdistrict:'السلام', sellercity:'الرياض', sellerpostalCode:'13200'}, 'accounting/tax-draft');
  await jump('zatca-archive');
  await action('acc-tax-view').click();
  const copy = owner.locator('#dialog .acc-tax-copy');
  await copy.waitFor();
  assert.match(await copy.innerText(), /23\.00/);
  assert.equal(await copy.locator('img').count(),0);
  const [draftFile] = await Promise.all([owner.waitForEvent('download'),owner.locator('[data-tax-download]').click()]);
  const xml = await readFile(await draftFile.path(),'utf8');
  assert.match(xml,/<cbc:ID>ACCT-ZSALE<\/cbc:ID>/);
  assert.match(xml,/<cbc:PayableAmount currencyID="SAR">23\.00<\/cbc:PayableAmount>/);
  await owner.locator('#dialog .dialog-head [data-action=close-dialog]').click();
  assert.equal(await action('acc-tax-send').count(),0);
  assert.equal(await action('acc-tax-sign').count(),0);

  await owner.setViewportSize({ width: 390, height: 844 });
  await owner.locator('.acc-crumbs a[href^="/accounts/professional"]').click();
  await view('sales-invoices').waitFor();
  assert(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Accounting overview overflows on mobile');
  await view('sales-invoices').click();
  // The picker renders the selected report synchronously. Take each layout
  // measurement in the page so the sweep doesn't need multiple trips per view.
  const routes = await owner.evaluate((names) => names.map((name) => {
    const picker = document.querySelector('[data-acc-jump]');
    picker.value = name;
    picker.dispatchEvent(new Event('change', { bubbles: true }));
    const detail = document.querySelector('.acc-detail');
    return {
      name, path: location.pathname, mode: new URLSearchParams(location.search).get('mode'),
      visible: detail.querySelector('.panel')?.checkVisibility(),
      invalid: /NaN|undefined|Infinity/.test(detail.innerText),
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  }), [...reportViews]);
  for (const route of routes) {
    assert.equal(route.path, '/accounts/' + route.name);
    assert.equal(route.mode, 'demo');
    assert(route.visible && !route.invalid, route.name);
    assert(!route.overflow, route.name + ' overflows on mobile');
  }
  await owner.setViewportSize(desktop);
  await owner.goto(origin + '/accounts', { waitUntil: 'domcontentloaded' });
  await owner.locator('.acc-figure[href^="/accounts/payments"]').waitFor();
  assert.equal(await owner.locator('#mode').inputValue(), 'live');
  assert.doesNotMatch(await owner.locator('.accounting').innerText(), /ACCT-/);
}
