import { bankMovements } from '../ledger/books.js';
import { walletIndex } from '../../../../public/bank-fx.js';

const columns = ['date', 'transactionRef', 'amount'];
const previews = new WeakMap();

// One line per transaction. References may have commas and doubled quotes,
// but cannot contain controls, spreadsheet formulas or embedded newlines.
function cells(line, invalid) {
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  const values = [];
  for (;;) {
    const match = cell.exec(line);
    if (!match || values.length === columns.length) throw invalid();
    values.push(match[1]?.replaceAll('""', '"') ?? match[2]);
    if (!match[3]) return values;
  }
}

function halalas(raw) {
  const parts = /^([+-]?)(\d{1,14})(?:\.(\d{1,2}))?$/.exec(raw);
  if (!parts) return null;
  const amount = Number(parts[2] + (parts[3] || '').padEnd(2, '0'));
  return amount && Number.isSafeInteger(amount) ? (parts[1] === '-' ? -amount : amount) : null;
}

const walletFor = (state, account) => account.startsWith('fx:') &&
  state.fx?.accounts.find(a => a.ref === account.slice(3));

// A provider can export a fixed number of decimal places regardless of
// currency. Ignore only zero padding beyond the wallet's precision.
function walletMinor(raw, precision) {
  const parts = /^([+-]?)(\d{1,16})(?:\.(\d+))?$/.exec(raw);
  if (!parts) return null;
  const fraction = parts[3] || '';
  if (/[1-9]/.test(fraction.slice(precision))) return null;
  const amount = Number(parts[2] + fraction.slice(0,precision).padEnd(precision,'0'));
  return amount && Number.isSafeInteger(amount) ? (parts[1] === '-' ? -amount : amount) : null;
}

function validDay(raw) {
  if (!/^20\d\d-\d\d-\d\d$/.test(raw)) return false;
  const date = new Date(raw + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === raw;
}

export function previewStatement(source, { state, today, tr }, account) {
  const invalid = () => Error(tr('راجع تنسيق CSV وترتيب الأعمدة وأدخل من حركة واحدة إلى 100 حركة.'));
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/).filter((line) => line.trim());
  if (lines.length < 2 || lines.length > 101) throw invalid();
  const header = cells(lines.shift(), invalid);
  if (columns.some((key, i) => key !== header[i])) throw invalid();

  const wallet = walletFor(state,account);
  if (account.startsWith('fx:') && !wallet) throw invalid();
  const candidates = wallet && walletIndex(state);
  const seen = new Set(), duplicates = new Set(), posted = new Map();
  for (const row of wallet ? state.fx.movements : bankMovements(state)) {
    if (wallet ? row.fxAccount !== wallet.ref || !row.units : row.account !== account) continue;
    if (posted.has(row.ref)) duplicates.add(row.ref);
    posted.set(row.ref, row);
  }
  const rows = lines.map((line) => {
    const [date, transactionRef, amount] = cells(line, invalid);
    if (amount === undefined || !transactionRef || transactionRef.length > 80 ||
      /^\s*[=+@-]|[\u0000-\u001f\u007f\ufffd]/u.test(transactionRef)) throw invalid();
    if (seen.has(transactionRef)) duplicates.add(transactionRef);
    seen.add(transactionRef);
    return { date, transactionRef, amount: wallet ? walletMinor(amount,wallet.precision) : halalas(amount) };
  });
  const latest = state.mode === 'live' ? today() : '2099-12-31';
  return rows.map((row) => {
    const match = posted.get(row.transactionRef);
    let error = '';
    if (duplicates.has(row.transactionRef)) error = tr('مرجع مكرر');
    else if (!match) error = tr('لا توجد حركة بهذا المرجع في الحساب');
    else if (match.clearance) error = tr('تمت المطابقة');
    else if (row.amount !== (wallet ? match.units / 10 ** (3 - wallet.precision) : match.debit - match.credit))
      error = tr('راجع المبلغ وإشارته');
    else if (!validDay(row.date) || row.date < match.date || row.date <= state.closedThrough ||
      row.date > latest || row.date.slice(0, 7) > state.month) error = tr('تاريخ المطابقة غير متاح');
    else if (wallet && !candidates({...row, fxAccount:wallet.ref, currency:wallet.currency, precision:wallet.precision})
      .some(candidate => candidate.ref === row.transactionRef)) error = tr('تاريخ المطابقة غير متاح');
    return { ...row, error };
  });
}

export function openStatement(ctx, account) {
  const { state, tr, E, M, table, dialog, csv, newRef } = ctx;
  const wallet = walletFor(state,account);
  const bank = wallet || state.chartOfAccounts.find((a) => a.cash && a.code === account);
  if (!bank) return;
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
        <small><bdi dir="ltr">${columns.join(',')}</bdi> · ${E(hint)}</small>
      </div>
      <button type="button" class="btn small" data-template>${E(tr('تنزيل قالب CSV'))}</button>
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
  form.querySelector('[data-template]').onclick = () => csv('bank-statement', columns, [
    [ctx.defaultDate('clearance'), 'REF-001', wallet?.precision === 0 ? 125 : 125.5],
    [ctx.defaultDate('clearance'), 'REF-002', -20],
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
      preview.innerHTML = table(
        [tr('تاريخ المطابقة'), tr('المرجع'), tr('المبلغ'), tr('الحالة')],
        rows.map(({ date, transactionRef, amount, error }, i) => [
          E(date), E(transactionRef), display(amount), error ? E(error) :
            `<label class="checkbox-row"><input type="checkbox" data-line="${i}">${E(tr('متطابق'))}</label>`,
        ]));
      const refs = new Set(state.events.map((event) => event.ref));
      for (const box of preview.querySelectorAll('input[data-line]')) {
        const { date, transactionRef, amount } = rows[box.dataset.line];
        const base = newRef('clearance');
        let ref = base;
        // Browsers without randomUUID can generate the same millisecond ID.
        for (let n = 1; refs.has(ref); n++) ref = base + '-' + n;
        refs.add(ref);
        selections.push({ box, entry: { ref, date, transactionRef, amount } });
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
