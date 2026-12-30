import assert from 'node:assert/strict';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('تعديل الاستهلاك بنفس المرجع وتوثيق الفرق في سجل المراجعة وقفل التعديل بعد الإقفال',
  'audit-edit', async ({ page, origin, post, submit }) => {
    const month = '2025-06', start = month + '-01', date = month + '-06';
    const ref = 'FEED-USE-06', reason = 'مطابقة كمية العلف مع سند الصرف';
    const stock = { item: 'F03', location: 'MAIN' };
    await post('settings', { start, name: 'المزرعة' });
    for (const event of [
      { type: 'open_flock', date: start, ref: 'FLOCK', code: 'F001', barn: 'H01', count: '100', amount: '300', producing: 'no' },
      { type: 'open_stock', date: start, ref: 'STOCK', ...stock, qty: '1200', amount: '2400' },
      { type: 'consume', date, ref, ...stock, flock: 'F001', qty: '100.003' },
    ]) await post('event', { event });

    const state = async () => {
      const response = await page.request.get(origin + '/api/state?month=' + month);
      assert(response.ok());
      return response.json();
    };
    const original = (await state()).events.find(e => e.ref === ref);
    await page.goto(origin + '/audit?month=' + month, { waitUntil: 'domcontentloaded' });
    const row = page.locator('#document-results tbody tr').filter({ hasText: ref });
    const edit = row.locator('[data-action=edit-document]');
    await edit.click();
    const form = page.locator('#edit-document-form');
    const field = name => form.locator('[name="' + name + '"]');
    assert.equal(await field('ref').inputValue(), ref);
    assert.equal(await field('ref').isEditable(), false);
    assert.equal(await field('date').inputValue(), date);
    assert.equal(await field('qty').inputValue(), '100.003');
    await field('qty').fill('100');
    assert(await field('reason').evaluate(el => el.validity.valueMissing));
    await field('reason').fill(reason);
    const body = await submit(form, 'audit/edit');
    assert.equal(body.ref, ref);
    assert.deepEqual(body.changes, { qty: '100' });
    assert.equal(body.reason, reason);

    const history = page.locator('tbody tr').filter({ hasText: reason });
    await history.waitFor();
    const log = await history.innerText();
    for (const value of [ref, 'owner', '100.003']) assert(log.includes(value), log);
    assert.match(log, /(?<![\d.])100(?![\d.])/);
    assert.equal(await row.count(), 1);
    assert.match(await row.innerText(), /200\.00/);
    const after = await state();
    const consumption = after.events.filter(e => e.type === 'consume');
    assert.equal(consumption.length, 1);
    assert.partialDeepStrictEqual(consumption[0], {
      ref, date, seq: original.seq, author: original.author, created: original.created,
      voided: false, qty: '100', stockQty: '100', ...stock, flock: 'F001',
    });
    const feed = after.inventory.find(item => item.code === stock.item);
    assert.deepEqual([feed.qty, feed.value], [1100000, 220000]);

    await post('close', { month, confirmed: true });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await row.locator('[data-document-locked]').waitFor();
    assert.equal(await edit.count(), 0);
    assert.equal(await history.count(), 1);
    await row.locator('[data-action=detail]').click();
    assert.match(await page.locator('#dialog .detail-list').innerText(), /100 كجم/);
    const revisions = page.locator('#dialog .document-edits');
    await revisions.locator('summary').click();
    assert((await revisions.innerText()).includes(reason));
    assert.deepEqual(await revisions.locator('tbody tr').first().locator('td').allTextContents(),
      ['الكمية','100.003','100']);
  });

itemBrowserTest('يعدّل بندًا واحدًا من فاتورة ثم يصحح تاريخ السداد دون تغيير الحساب أو المبلغ',
  'audit-pay', async ({ page, origin, post, submit }) => {
    const month = '2025-06', start = month + '-01';
    const product = { item: 'F03', location: 'MAIN', qty: '10', price: '2' };
    await post('settings', { start, name: 'المزرعة' });
    for (const event of [
      { type: 'capital', ref: 'FUND', amount: '250', cashAccount: '1001' },
      { type: 'purchase', ref: 'BILL-06', party: 'المورد', lines: [product, { ...product, qty: '15' }] },
      { type: 'pay', ref: 'PAY-06', invoice: 'BILL-06', date: month + '-30', amount: '30', cashAccount: '1001' },
    ]) await post('event', { event: { date: start, ...event } });
    await page.goto(origin + '/audit?month=' + month, { waitUntil: 'domcontentloaded' });
    const form = page.locator('#edit-document-form');
    const field = name => form.locator('[name="' + name + '"]');
    const open = ref => page.locator('[data-action=edit-document][data-value="' + ref + '"]').click();
    await open('BILL-06');
    assert.equal(await field('lines.0.qty').inputValue(), '10');
    await field('lines.1.qty').fill('12');
    await field('reason').fill('تدقيق كمية البند الثاني');
    assert.deepEqual((await submit(form, 'audit/edit')).changes, { 'lines.1.qty': '12' });
    await page.getByText('تدقيق كمية البند الثاني', { exact: false }).waitFor();
    await open('PAY-06');
    assert.equal(await field('cashAccount').inputValue(), '1001');
    assert.equal(await field('amount').inputValue(), '30');
    await field('date').fill(start);
    await field('reason').fill('تصحيح تاريخ السداد');
    assert.deepEqual((await submit(form, 'audit/edit')).changes, { date: start });
    const data = await (await page.request.get(origin + '/api/state?month=' + month)).json();
    const payment = data.events.filter(row => row.type === 'pay');
    assert.equal(payment.length, 1);
    assert.partialDeepStrictEqual(payment[0], { ref: 'PAY-06', date: start, amount: '30', cashAccount: '1001', voided: false });
    assert.equal(data.balances['1001'], 22000);
    assert.equal(data.invoices.find(row => row.ref === 'BILL-06').balance, 1400);
  });
