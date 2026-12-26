import { currencyPrecision } from '../../../../public/base-currency.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { importEntries } from '../../_api/ledger.js';
import { accountGroups } from './books.js';

const columns = {
  account: ['code', 'name', 'group', 'parent', 'isGroup', 'cash'],
  opening: ['ref', 'party', 'direction', 'amount', 'dueDate', 'note'],
};
const previews = new WeakMap();
const directions = tr => ({ ar: tr('العملاء'), ap: tr('الموردون'), wages: tr('أجور مستحقة') });
const flag = value => value === 'true' || value === '1';
const invalidRow = (tr, number) => Error(tr('راجع تنسيق الصف {number} وقيمه وتكرار الرمز أو المرجع.', { number }));

function validDate(day) {
  if (!/^20\d\d-\d\d-\d\d$/.test(day)) return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

// Commas and double quotes in party names are valid. A quoted note can span
// lines, so error numbers are logical CSV rows, including the header.
function parse(source, kind, tr) {
  const keys = columns[kind];
  const invalid = () => Error(tr('راجع تنسيق CSV وترتيب الأعمدة وأدخل من حركة واحدة إلى 100 حركة.'));
  if (!keys || /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f\ufffd]/u.test(source)) throw invalid();
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd();
  const cell = /(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/y;
  const rows = [];
  let row = [];
  for (;;) {
    const match = cell.exec(text);
    if (!match || row.length >= keys.length) throw invalidRow(tr, rows.length + 1);
    const value = (match[1]?.replaceAll('""', '"') ?? match[2]).trim();
    if ((value.includes('\n') && keys[row.length] !== 'note') || /^[=+@-]/.test(value))
      throw invalidRow(tr, rows.length + 1);
    row.push(value);
    if (match[3] === ',') continue;
    if (row.length !== keys.length) throw invalidRow(tr, rows.length + 1);
    rows.push(row);
    row = [];
    if (rows.length > 101) throw invalid();
    if (!match[3]) break;
  }
  if (rows.length < 2 || keys.some((name, i) => rows[0][i] !== name)) throw invalid();
  return rows.slice(1);
}

export function previewImport(source, kind, { state, tr }) {
  const data = parse(source, kind, tr);
  if (kind === 'opening') {
    if (state.closedThrough >= state.start) throw Error(tr('شهر الافتتاح مقفل.'));
    const refs = new Set(state.events.map(e => e.ref));
    return data.map(([ref, party, direction, amount, dueDate, note], index) => {
      if (!ref || ref.length > 80 || refs.has(ref) || !party || party.length > 160 ||
          !['ar', 'ap', 'wages'].includes(direction) || !/^\d{1,11}(\.\d{1,3})?$/.test(amount) || minorUnits(amount, currencyPrecision(state)) == null ||
          Number(amount) <= 0 || Number(amount) > 10_000_000_000 || (dueDate && !validDate(dueDate)) ||
          note.length > 500) throw invalidRow(tr, index + 2);
      refs.add(ref);
      return { ref, party, direction, amount, dueDate, note };
    });
  }
  const groups = accountGroups(tr);
  const chart = new Map(state.chartOfAccounts.map(row => [row.code, row]));
  const pending = new Map();
  data.forEach(([code, name, group, parent, isGroup, cash], index) => {
    if (chart.has(code) || pending.has(code) || !/^\d{1,12}$/.test(code) || !name || name.length > 160 ||
        !Object.hasOwn(groups, group) || ![isGroup, cash].every(v => /^(true|false|0|1)$/.test(v)) ||
        (flag(cash) && (flag(isGroup) || group !== 'asset'))) throw invalidRow(tr, index + 2);
    pending.set(code, { index, row: { code, name, group, parent, isGroup: flag(isGroup), cash: flag(cash) } });
  });
  // Parents may appear later in the file. Insert each group once, before
  // its children, while rejecting cycles and parents from a different class.
  const rows = [];
  const active = new Set();
  function insert(code) {
    if (chart.has(code)) return;
    const { row, index } = pending.get(code);
    const parent = row.parent;
    if (parent) {
      if (active.has(code) || (!chart.has(parent) && !pending.has(parent))) throw invalidRow(tr, index + 2);
      active.add(code);
      insert(parent);
      active.delete(code);
      const group = chart.get(parent);
      if (!group.isGroup || group.group !== row.group) throw invalidRow(tr, index + 2);
    }
    rows.push(row);
    chart.set(code, row);
  }
  for (const code of pending.keys()) insert(code);
  return rows;
}

function grid({ tr, E, table, M, state }, kind, rows) {
  if (kind === 'account') {
    const groups = accountGroups(tr);
    return table([tr('الرمز'), tr('اسم الحساب'), tr('التصنيف'), tr('المجموعة الرئيسية'), tr('النوع')],
      rows.map(a => [E(a.code), E(a.name), E(groups[a.group]), E(a.parent || '—'),
        E(a.isGroup ? tr('مجموعة') : a.cash ? tr('حساب نقدي') : tr('حساب فرعي'))]));
  }
  const labels = directions(tr);
  return table([tr('المرجع'), tr('الطرف'), tr('نوع الذمة'), tr('المبلغ'), tr('تاريخ الاستحقاق'), tr('ملاحظة')],
    rows.map(r => [E(r.ref), E(r.party), E(labels[r.direction]), M(minorUnits(r.amount, currencyPrecision(state))),
      E(r.dueDate || '—'), E(r.note || '—')]));
}

export function render(ctx, exporting) {
  const { state, tr, view, csv, panel, link, btn, pill } = ctx;
  const account = view === 'chart-import';
  const kind = account ? 'account' : 'opening';
  const rows = account ? state.chartOfAccounts.filter(a => !a.builtIn) : state.events.filter(e => e.type === 'open_due');
  const keys = columns[kind];
  if (exporting) return csv(view, keys, rows.map(row => keys.map(k => row[k] ?? '')));
  const locked = !account && state.closedThrough >= state.start;
  return panel(account ? tr('الحسابات المضافة') : tr('الفواتير الافتتاحية'),
    account ? tr('يضيف الاستيراد الحسابات دون تغيير الحسابات السابقة أو أرصدتها.') :
      tr('تُرحّل الذمم بتاريخ {date}. أدخل الرصيد غير المسدد فقط وتاريخ الاستحقاق الأصلي.', { date: state.start }),
    grid(ctx, kind, rows),
    (locked ? pill(tr('شهر الافتتاح مقفل.'), 'closed') : btn(tr('استيراد CSV'), 'acc-import-' + kind, '', 'primary', 'upload')) +
      (account ? link('chart-of-accounts', tr('دليل الحسابات'), {}, 'btn small') :
        link('opening-balances', tr('الأرصدة الافتتاحية'), {}, 'btn small')));
}

export function open(ctx, action) {
  const { tr, E, state, dialog, btn, csv } = ctx;
  const account = action === 'acc-import-account';
  const kind = account ? 'account' : 'opening';
  if (!account && state.closedThrough >= state.start) return;
  const instructions = account
    ? tr('التصنيف asset أو liability أو equity أو income أو expense. أدخل true أو false للمجموعة والنقدية.')
    : tr('استخدم ar للعميل وap للمورد وwages للأجور. المبلغ بالريال والتاريخ بصيغة YYYY-MM-DD.');
  dialog(account ? tr('استيراد دليل الحسابات') : tr('استيراد الفواتير الافتتاحية'), state.name,
    `<form id="${E(action)}">
      <div class="field"><label for="acc-import-file">${E(tr('ملف CSV بترميز UTF-8 حتى 100 صف و256 كيلوبايت'))}</label>
      <input id="acc-import-file" type="file" accept=".csv,text/csv" required>
      <small><bdi dir="ltr">${columns[kind].join(',')}</bdi></small><small>${E(instructions)}</small></div>
      <button type="button" data-template class="btn small">${E(tr('تنزيل قالب CSV'))}</button>
      <p class="caption">${E(tr('راجع المعاينة. عند تعذّر حفظ أي صف تُرفض الدفعة كاملة.'))}</p>
      <div data-preview></div><div class="form-error" role="alert"></div>
      <div class="form-foot"><button type="submit" class="btn primary" disabled>${E(tr('اعتماد الاستيراد'))}</button>
        ${btn(tr('رجوع'), 'close-dialog')}</div></form>`);
  const form = document.getElementById(action);
  const file = form.querySelector('input[type=file]');
  const submit = form.querySelector('button[type=submit]');
  const error = form.querySelector('.form-error');
  const preview = form.querySelector('[data-preview]');
  previews.set(form, { kind, tr });
  form.querySelector('[data-template]').onclick = () => csv('template-' + kind, columns[kind], account ? [
    ['1900', tr('الصناديق'), 'asset', '', true, false], ['1901', tr('صندوق المزرعة'), 'asset', '1900', false, true],
  ] : [
    ['AR-001', tr('عميل'), 'ar', '250.00', state.start, ''], ['AP-001', tr('مورد'), 'ap', '50.00', state.start, ''],
  ]);
  file.onchange = async () => {
    const selected = file.files[0];
    previews.set(form, { kind, tr });
    submit.disabled = true;
    error.textContent = preview.textContent = '';
    if (!selected) return;
    try {
      if (selected.size > 256 * 1024) throw Error(tr('ملف الاستيراد أكبر من 256 كيلوبايت.'));
      const source = await selected.text();
      if (!form.isConnected || selected !== file.files[0]) return;
      const rows = previewImport(source, kind, ctx);
      preview.innerHTML = grid(ctx, kind, rows);
      previews.set(form, { kind, tr, rows });
      submit.disabled = false;
    } catch (err) {
      if (selected === file.files[0]) error.textContent = err.message;
    }
  };
}

export function payload(form) {
  const { kind, tr, rows } = previews.get(form);
  if (!rows?.length) throw Error(tr('راجع ملف الاستيراد أولًا.'));
  return importEntries(kind, rows);
}

export { importsMenu as menu } from '../extension-menus.js';
