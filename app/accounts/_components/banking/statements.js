import { currencyPrecision } from '../../../../public/base-currency.js';
import { bankCandidateIndex, bankMovements, cashMovementKey } from '../../../../public/bank-fx.js';

const columns = ['date', 'transactionRef', 'amount'];
const numberedColumns = [...columns, 'lineNo'];
const previews = new WeakMap();

// One row per bank movement. References may have commas and doubled quotes,
// but cannot contain controls, spreadsheet formulas or embedded newlines.
export function cells(line, invalid) {
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  const values = [];
  for (;;) {
    const match = cell.exec(line);
    if (!match || values.length === numberedColumns.length + 1) throw invalid();
    values.push(match[1]?.replaceAll('""', '"') ?? match[2]);
    if (!match[3]) return values;
  }
}

export function cashMinor(raw, precision) {
  const parts = /^([+-]?)(\d{1,14})(?:\.(\d{1,3}))?$/.exec(raw);
  if (!parts || parts[3]?.length > precision) return null;
  const amount = Number(parts[2] + (parts[3] || '').padEnd(precision, '0'));
  return amount && Number.isSafeInteger(amount) ? (parts[1] === '-' ? -amount : amount) : null;
}

const walletFor = (state, account) => account.startsWith('fx:') &&
  state.fx?.accounts.find(a => a.ref === account.slice(3));

// A provider can export a fixed number of decimal places regardless of
// currency. Ignore only zero padding beyond the wallet's precision.
export function walletMinor(raw, precision) {
  const parts = /^([+-]?)(\d{1,16})(?:\.(\d+))?$/.exec(raw);
  if (!parts) return null;
  const fraction = parts[3] || '';
  if (/[1-9]/.test(fraction.slice(precision))) return null;
  const amount = Number(parts[2] + fraction.slice(0,precision).padEnd(precision,'0'));
  return amount && Number.isSafeInteger(amount) ? (parts[1] === '-' ? -amount : amount) : null;
}

export function validDay(raw) {
  if (!/^20\d\d-\d\d-\d\d$/.test(raw)) return false;
  const date = new Date(raw + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

export function previewStatement(source, { state, today, tr }, account) {
  const invalid = () => Error(tr('راجع تنسيق CSV وترتيب الأعمدة وأدخل من حركة واحدة إلى 100 حركة.'));
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/).filter((line) => line.trim());
  if (lines.length < 2 || lines.length > 101) throw invalid();
  const header = cells(lines.shift(), invalid);
  const split = header.at(-1) === 'partial';
  if (split) header.pop();
  const wallet = walletFor(state,account);
  if (account.startsWith('fx:') && !wallet) throw invalid();
  const expected = !wallet && header.length === numberedColumns.length ? numberedColumns : columns;
  if (header.length !== expected.length || expected.some((key, i) => key !== header[i])) throw invalid();
  const candidates = bankCandidateIndex(state);
  const target = wallet ? {fxAccount:wallet.ref,currency:wallet.currency,precision:wallet.precision} : {cashAccount:account};
  const keyFor = (ref, lineNo) => wallet ? ref : cashMovementKey(account, ref, lineNo);
  const totals = new Map(), duplicates = new Set(), numbered = new Set(), posted = new Map();
  for (const row of wallet ? state.fx.movements : bankMovements(state)) {
    if (wallet ? row.fxAccount !== wallet.ref || !row.units : row.account !== account) continue;
    if (row.lineNo) numbered.add(row.ref);
    const key = keyFor(row.ref, row.lineNo);
    if (posted.has(key)) duplicates.add(key);
    posted.set(key, row);
  }
  const rows = lines.map((line) => {
    const values = cells(line, invalid);
    const marker = split ? values.pop() : '';
    if (marker !== '' && marker !== '1') throw invalid();
    const [date, transactionRef, raw, number] = values;
    if (values.length !== expected.length || (number && !/^(?:[1-9]\d?|100)$/.test(number)) ||
      !transactionRef || transactionRef.length > 80 ||
      /^\s*[=+@-]|[\u0000-\u001f\u007f\ufffd]/u.test(transactionRef)) throw invalid();
    const lineNo = number ? Number(number) : undefined;
    const amount = wallet ? walletMinor(raw,wallet.precision) : cashMinor(raw,currencyPrecision(state));
    const partial = marker === '1';
    const key = keyFor(transactionRef, lineNo);
    // Duplicate voucher references are deliberate only if every row in the
    // group opts in. Check the entire group before enabling any checkbox.
    if (totals.has(key) && (!partial || !totals.get(key))) duplicates.add(key);
    totals.set(key, partial ? (totals.get(key) ?? 0) + Math.abs(amount) : 0);
    return { date, transactionRef, ...(lineNo ? { lineNo } : {}), amount,
      ...(partial && {allocatedAmount:Math.abs(amount)}) };
  });
  const latest = state.mode === 'live' ? today() : '2099-12-31';
  return rows.map((row) => {
    const key = keyFor(row.transactionRef, row.lineNo);
    const match = posted.get(key);
    const signed = match && (wallet ? match.units / 10 ** (3 - wallet.precision) : match.debit - match.credit);
    const remaining = match?.remainingAmount ?? Math.abs(signed);
    let error = '';
    if (!row.lineNo && numbered.has(row.transactionRef)) error = tr('أدخل رقم البند في عمود lineNo لهذا القيد.');
    else if (duplicates.has(key)) error = tr('مرجع مكرر');
    else if (!match) error = tr('لا توجد حركة بهذا المرجع في الحساب');
    else if (match.clearance) error = tr('تمت المطابقة');
    else if (!row.allocatedAmount && match.allocatedAmount) error = tr('أدخل 1 في عمود partial لمطابقة المبلغ المتبقي.');
    else if (row.allocatedAmount && totals.get(key) > remaining) error = tr('يتجاوز مجموع المطابقات المبلغ المتبقي.');
    else if (row.allocatedAmount ? Math.sign(row.amount) !== Math.sign(signed) : row.amount !== signed)
      error = tr('راجع المبلغ وإشارته');
    else if (!validDay(row.date) || row.date < match.date || row.date <= state.closedThrough ||
      row.date > latest || row.date.slice(0, 7) > state.month) error = tr('تاريخ المطابقة غير متاح');
    else if (!candidates({...target, date:row.date, amount:row.amount})
      .some(candidate => candidate.ref === row.transactionRef && candidate.lineNo === row.lineNo))
      error = tr('تاريخ المطابقة غير متاح');
    return { ...row, ...(row.allocatedAmount && match && {remainingAmount:remaining}), error };
  });
}

export function openStatement(ctx, account) {
  const { state, tr, E, M, table, dialog, csv, newRef } = ctx;
  const wallet = walletFor(state,account);
  const bank = wallet || state.chartOfAccounts.find((a) => a.cash && a.code === account);
  if (!bank) return;
  const numbered = !wallet && bankMovements(state).some(row => row.account === account && row.lineNo);
  const headers = numbered ? numberedColumns : columns;
  const title = wallet ? [wallet.currency,wallet.fxName,wallet.ref].join(' · ') : account + ' · ' + bank.name;
  const hint = wallet
    ? tr('التاريخ بصيغة YYYY-MM-DD ثم مرجع الحركة والمبلغ بعملة الحساب، موجبًا للقبض وسالبًا للدفع. للشيك استخدم مرجع سند الصرف وصافيه في تاريخ الاستحقاق أو بعده.')
    : tr('التاريخ بصيغة YYYY-MM-DD ثم مرجع الحركة ومبلغ بالريال موجب للقبض وسالب للدفع.');
  const display = value => !wallet ? M(value) : value == null ? '—' :
    '<bdi dir="ltr" class="num">' + E(ctx.F(value / 10 ** wallet.precision,wallet.precision)) + ' ' + E(wallet.currency) + '</bdi>';
  dialog(tr('استيراد كشف البنك'), title,
    `<form id="acc-statement">
      <div class="field">
        <label for="acc-statement-file">${E(tr('كشف البنك بصيغة CSV بترميز UTF-8'))}</label>
        <input id="acc-statement-file" type="file" accept=".csv,text/csv" required>
        <small><bdi dir="ltr">${headers.join(',')}</bdi> · ${E(hint)}
          ${numbered ? E(tr('أدخل رقم البند في عمود lineNo عند تكرار الحساب في القيد. اتركه فارغًا لبقية الحركات.')) : ''}</small>
      </div>
      <button type="button" class="btn small" data-template>${E(tr('تنزيل قالب CSV'))}</button>
      <button type="button" class="btn small" data-template-partial>${E(tr('قالب المطابقة الجزئية'))}</button>
      <p class="caption">${E(tr('للمطابقة الجزئية أضف عمود partial في النهاية واكتب 1 لكل دفعة من السند نفسه. اتركه فارغًا للمطابقة الكاملة.'))}</p>
      <p class="caption">${E(tr('اختر الحركات المتطابقة بعد مراجعتها. يرسل النظام بيانات الحركات المحددة فقط.'))}</p>
      <div data-preview></div>
      <div class="form-error" role="alert"></div>
      <div class="form-foot">
        <button type="submit" class="btn primary" disabled>${E(tr('مطابقة المحدد'))}</button>
        <button type="button" class="btn" data-action="close-dialog">${E(tr('رجوع'))}</button>
      </div>
    </form>`);
  const form = document.getElementById('acc-statement');
  const file = form.querySelector('input[type=file]');
  const submit = form.querySelector('button[type=submit]');
  const preview = form.querySelector('[data-preview]');
  const error = form.querySelector('.form-error');
  const selections = [];
  const target = wallet ? {fxAccount:wallet.ref,currency:wallet.currency,precision:wallet.precision} : {cashAccount:account};
  previews.set(form, { target, selections, tr });
  form.querySelector('[data-template]').onclick = () => csv('bank-statement', headers, [
    [ctx.defaultDate('clearance'), 'REF-001', wallet?.precision === 0 ? 125 : 125.5, ...(numbered ? [2] : [])],
    [ctx.defaultDate('clearance'), 'REF-002', -20, ...(numbered ? [''] : [])],
  ]);
  const partialTemplate = form.querySelector('[data-template-partial]');
  if (partialTemplate) partialTemplate.onclick = () => csv('bank-statement-parts', [...headers, 'partial'], [
    [ctx.defaultDate('clearance'), 'REF-001', 75, ...(numbered ? [2] : []), 1],
    [ctx.defaultDate('clearance'), 'REF-001', 50, ...(numbered ? [2] : []), 1],
  ]);
  preview.onchange = () => { submit.disabled = !selections.some(({ box }) => box.checked); };
  file.onchange = async () => {
    const selected = file.files[0];
    submit.disabled = true;
    selections.length = 0;
    preview.textContent = error.textContent = '';
    if (!selected) return;
    try {
      if (selected.size > 256 * 1024) throw Error(tr('الحد الأقصى لحجم الكشف 256 كيلوبايت.'));
      const source = await selected.text();
      if (!form.isConnected || file.files[0] !== selected) return;
      const rows = previewStatement(source, ctx, account);
      const showNumbers = rows.some(row => row.lineNo);
      const showParts = rows.some(row => row.allocatedAmount);
      preview.innerHTML = table(
        [tr('تاريخ المطابقة'), tr('المرجع'), ...(showNumbers ? [tr('رقم البند')] : []), tr('المبلغ'),
          ...(showParts ? [tr('المتبقي قبل الاستيراد')] : []), tr('الحالة')],
        rows.map(({ date, transactionRef, lineNo, amount, allocatedAmount, remainingAmount, error }, i) => [
          E(date), E(transactionRef), ...(showNumbers ? [E(lineNo ?? '—')] : []), display(amount),
          ...(showParts ? [remainingAmount == null ? '—' : display(remainingAmount)] : []),
          error ? E(error) :
            `<label class="checkbox-row"><input type="checkbox" data-line="${i}">${E(allocatedAmount ? tr('مطابقة جزئية') : tr('متطابق'))}</label>`,
        ]));
      const refs = new Set(state.events.map((event) => event.ref));
      for (const box of preview.querySelectorAll('input[data-line]')) {
        const { date, transactionRef, lineNo, amount, allocatedAmount } = rows[box.dataset.line];
        const base = newRef('clearance');
        let ref = base;
        // Browsers without randomUUID can generate the same millisecond ID.
        for (let n = 1; refs.has(ref); n++) ref = base + '-' + n;
        refs.add(ref);
        selections.push({ box, entry: { ref, date, transactionRef, amount, ...(lineNo ? { lineNo } : {}),
          ...(allocatedAmount ? {allocatedAmount} : {}) } });
      }
    } catch (err) {
      if (file.files[0] === selected) error.textContent = err.message;
    }
  };
}

export function statementPayload(form) {
  const { target, selections, tr } = previews.get(form);
  const entries = selections.filter(({ box }) => box.checked).map(({ entry }) => entry);
  if (!entries.length) throw Error(tr('اختر حركة متطابقة واحدة على الأقل.'));
  return { ...target, entries };
}
