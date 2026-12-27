import { availableConversions, conversionRule, scaledFactor } from '../../../public/conversion-factors.js';
import { formulaBetween, formulaText, requiresFormula } from '../../../public/conversion-formulas.js';
import { findUnit } from '../../units/_components/units.js';

const columns = ['code', 'name', 'group', 'unit'];
const headings = (tr) => [tr('الرمز'), tr('الاسم'), tr('المجموعة'), tr('الوحدة')];
const unitColumns = ['purchaseUom', 'salesUom', 'wholeUnit'];
const pairStart = columns.length + unitColumns.length;
const maxPairs = 50;

// The template uses stable keys. The list export uses the same order with localized headings.
function unitHeadings(pairs, tr) {
  const fields = tr
    ? [tr('وحدة الشراء الافتراضية'), tr('وحدة البيع الافتراضية'), tr('كميات صحيحة فقط بوحدة المخزون')]
    : [...unitColumns];
  for (let i = 1; i <= pairs; i++) {
    if (tr) fields.push(tr('وحدة القياس') + ' ' + i, tr('معامل التحويل') + ' ' + i);
    else fields.push('uom' + i, 'factor' + i);
  }
  return fields;
}

function itemFormula(data, item, unit) {
  const stock = findUnit(data, item.unit, item.unitCode);
  const alt = findUnit(data, unit);
  return formulaBetween(alt, stock) ?? (alt && stock && conversionRule(data, alt.code, stock.code)?.formula);
}

export function itemUnitSheet(items, tr, data = {}) {
  const pairs = items.reduce((max, item) => Math.max(max, item.uoms?.length ?? 0), 0);
  return {
    headings: unitHeadings(pairs, tr),
    cells(item) {
      const values = [item.purchaseUom || item.unit, item.salesUom || item.unit, item.wholeUnit ? 1 : 0];
      for (let i = 0; i < pairs; i++) {
        const row = item.uoms?.[i];
        // A formula column stays blank so the importing farm resolves its
        // own equation, including rows saved before formulas were supported.
        const formula = row && (row.formula || formulaBetween(findUnit(data, row.unit),
          findUnit(data, item.unit, item.unitCode)));
        values.push(row?.unit ?? '', formula ? '' : row?.factor ?? '');
      }
      return values;
    },
  };
}

export function itemImportTemplate(groups, tr) {
  const bag = tr('كيس علف 20 كجم');
  return {
    headings: [...columns, ...unitHeadings(2)],
    sample: ['FEED-01', groups.feed, 'feed', tr('كجم'), bag, '', '0', bag, '20', tr('جرام'), '0.001'],
  };
}

function unitKey(name) {
  const key = name.normalize().toLowerCase();
  return /^(?:كجم|kg|किग्रा|कि\.?ग्रा\.?|किलोग्राम)$/.test(key) ? 'kg' : key;
}

function importUnits(fields, group, number, tr, data) {
  const [, , , stock, purchase, sales, whole] = fields;
  const invalid = () => Error(tr('راجع وحدات القياس ومعاملات التحويل في الصف {number}.', { number }));
  const base = findUnit(data, stock);
  const keyOf = (name) => findUnit(data, name)?.code ?? unitKey(name);
  if ((whole !== '0' && whole !== '1') || (group === 'feed' && keyOf(stock) !== 'kg')) throw invalid();
  const units = new Map([[keyOf(stock), '']]);
  let conversions;
  function globalConversion(name) {
    const code = findUnit(data, name)?.code;
    if (!base || !code) return;
    conversions ??= new Map(availableConversions(data, base.code).map((row) => [row.code, row]));
    return conversions.get(code);
  }
  const uoms = [];
  for (let i = pairStart; i < fields.length; i += 2) {
    const unit = fields[i];
    if (!unit && !fields[i + 1]) continue;
    const alt = findUnit(data, unit);
    if (!unit || unit.length > 30 || units.has(keyOf(unit)) || alt?.enabled === false) throw invalid();
    const conversion = fields[i + 1] ? undefined : globalConversion(unit);
    const factor = (fields[i + 1] || conversion?.factor || '').replace(/^\./, '0.');
    if (requiresFormula(alt?.standardCode ?? alt?.code, base?.standardCode ?? base?.code)) {
      if (factor) throw Error(tr('اترك معامل التحويل فارغًا في الصف {number} لاستخدام المعادلة التلقائية.', { number }));
      if (!conversion?.formula) throw invalid();
    } else if (!conversion?.formula && !scaledFactor(factor)) throw invalid();
    units.set(keyOf(unit), unit);
    uoms.push({ unit, factor });
  }
  const resolve = (name) => {
    if (!name) return '';
    const unit = units.get(keyOf(name)) ?? (globalConversion(name) ? findUnit(data, name).name : undefined);
    if (unit === undefined) throw invalid();
    return unit;
  };
  return { purchaseUom: resolve(purchase), salesUom: resolve(sales), wholeUnit: whole === '1', uoms };
}

// The first field is a code, so its separator also identifies the file format.
// A sticky match must consume exactly one cell, including any quoted line breaks.
export function parseItemImport(source, groups, tr, data = {}) {
  const sep = source.match(/[,;\t]/)?.[0] ?? ',';
  const cell = new RegExp(`(?:"((?:[^"]|"")*)"|([^"${sep}\\r\\n]*))(${sep}|\\r\\n?|\\n|$)`, 'y');
  const rows = [],
    codes = new Set(),
    labels = headings(tr);
  const keys = [...columns, ...unitHeadings(maxPairs)];
  const translated = [...labels, ...unitHeadings(maxPairs, tr)];
  let width = keys.length;
  let offset = source.startsWith('\ufeff') ? 1 : 0;
  cell.lastIndex = offset;
  let number = 0;
  while (offset < source.length) {
    number++;
    const invalid = () => Error(tr('راجع تنسيق الصف {number} والرمز والمجموعة والوحدة.', { number }));
    const fields = [];
    let match;
    do {
      match = cell.exec(source);
      if (!match || fields.length === width) throw invalid();
      fields.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim());
    } while (match[3] === sep);
    const start = offset;
    offset = cell.lastIndex;
    if (!fields.some(Boolean)) continue;
    if (fields.length !== columns.length && fields.length < pairStart) throw invalid();
    if (fields.some((s) => s.includes('\0'))) throw invalid();
    const isHeading = (s, i) => s.toLowerCase() === keys[i].toLowerCase() || s === translated[i];
    if (!rows.length && fields.slice(0, columns.length).every(isHeading)) {
      if (!fields.every(isHeading) || (fields.length > pairStart && (fields.length - pairStart) % 2)) throw invalid();
      width = fields.length;
      continue;
    }
    // A trailing empty factor may be omitted by a spreadsheet. Only an
    // available global conversion can complete such a pair.
    if (fields.length > pairStart && (fields.length - pairStart) % 2 && !fields.at(-1)) throw invalid();
    const [code, name, category, unit] = fields;
    const group = Object.keys(groups).find(
      (key) => category.toLowerCase() === key.toLowerCase() || category === groups[key],
    );
    if (
      !group ||
      !unit ||
      unit.length > 30 || findUnit(data, unit)?.enabled === false ||
      name.length > 160 ||
      code.length > 50 ||
      !/^(?:[\p{L}\p{N}]\p{M}*|[_-])+$/u.test(code)
    )
      throw invalid();
    if (codes.has(code)) throw Error(tr('تكرر الرمز {code} في الملف.', { code }));
    codes.add(code);
    const value = { code, name: name || code, group, unit };
    if (fields.slice(columns.length).some(Boolean)) Object.assign(value, importUnits(fields, group, number, tr, data));
    // Keep the source offset so a rejected row and its successors remain editable.
    rows.push({ start, value });
  }
  return rows;
}

export function openItemImport({ dialog, tr, E, btn, groups, data, csv, save, refresh, toast }) {
  const labels = headings(tr);
  const template = itemImportTemplate(groups, tr);
  dialog(
    tr('استيراد الأصناف'),
    tr('تُضاف أصناف مخزنية جديدة فقط. استبدل صف المثال في القالب ببياناتك.'),
    `<div id="item-import">
      <div class="field">
        <label for="item-import-file">${tr('ملف CSV أو TSV بترميز UTF-8')}</label>
        <input type="file" id="item-import-file" accept=".csv,.tsv,text/csv,text/tab-separated-values">
        <label for="item-import-text">${tr('أو الصق صفوف الجدول')} · ${labels.join(' · ')}</label>
        <textarea id="item-import-text" dir="ltr" rows="5" placeholder="${E(template.sample.join('\t'))}"></textarea>
        <small>${tr('لإضافة وحدات أخرى، اتبع القالب. اترك وحدة الشراء أو البيع فارغة لاستخدام وحدة المخزون. أدخل 1 للكميات الصحيحة فقط أو 0 للسماح بالكسور.')}</small>
        <small>${tr('اترك معامل التحويل فارغًا لاستخدام المعامل العام إن وُجد.')} ${tr('لا تُدخل معاملًا لدرجات الحرارة أو للتحويل بين التردد والطول الموجي.')}</small>
        <small>${Object.entries(groups)
          .map(([key, label]) => `${E(label)} (${key})`)
          .join(' · ')}</small>
      </div>
      <div class="form-error" role="alert"></div>
      <p class="caption" role="status"></p>
      <div class="table-wrap" hidden></div>
      <div class="form-foot">
        ${btn(tr('تنزيل قالب CSV'), 'import-template', '', 'small', 'download')}
        ${btn(tr('حفظ واعتماد'), 'import-save', '', 'primary', 'check')}
      </div>
    </div>`,
  );
  const panel = document.getElementById('item-import');
  const modal = panel.closest('dialog');
  const file = panel.querySelector('input');
  const text = panel.querySelector('textarea');
  const submit = panel.querySelector('[data-action=import-save]');
  const preview = panel.querySelector('.table-wrap');
  const status = panel.querySelector('[role=status]');
  const error = panel.querySelector('[role=alert]');
  const active = () => panel.isConnected && modal.open;
  let rows = [],
    saving = false,
    stop = false,
    saved = 0,
    partialTranslation = false;
  function review() {
    rows = [];
    error.textContent = status.textContent = '';
    preview.hidden = submit.disabled = true;
    try {
      rows = parseItemImport(text.value, groups, tr, data);
      if (!rows.length) return;
      const example = rows.slice(0, 5);
      status.textContent = tr('معاينة {shown} من {total}', { shown: example.length, total: rows.length });
      const expanded = example.some(({ value }) => value.uoms);
      const headers = expanded ? [...labels, tr('تفاصيل تحويل وحدة القياس')] : labels;
      const describe = (item) => [
        tr('مشتريات') + ' · ' + E(item.purchaseUom || item.unit),
        tr('مبيعات') + ' · ' + E(item.salesUom || item.unit),
        ...(item.wholeUnit ? [tr('كميات صحيحة فقط بوحدة المخزون')] : []),
        ...(item.uoms ?? []).map(({ unit, factor }) => factor
          ? `1 <bdi>${E(unit)}</bdi> = <bdi>${E(factor)}</bdi> <bdi>${E(item.unit)}</bdi>`
          : `<bdi>${E(unit)}</bdi> · <bdi dir="ltr">${E(formulaText(itemFormula(data, item, unit)))}</bdi>`),
      ].join('<br>');
      preview.innerHTML = `<table><thead><tr>${headers.map((s) => `<th>${E(s)}</th>`).join('')}</tr></thead>
        <tbody>${example.map(({ value }) => `<tr>
          ${columns.map((k) => `<td dir="auto">${E(k === 'group' ? groups[value.group] : value[k])}</td>`).join('')}
          ${expanded ? `<td>${describe(value)}</td>` : ''}
        </tr>`).join('')}</tbody></table>`;
      preview.hidden = submit.disabled = false;
    } catch (err) {
      error.textContent = err.message;
    }
  }
  review();
  text.oninput = () => {
    file.value = '';
    review();
  };
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    submit.disabled = text.disabled = file.disabled = true;
    try {
      text.value = new TextDecoder('utf-8', { fatal: true }).decode(await selected.arrayBuffer());
      review();
    } catch {
      text.value = '';
      review();
      error.textContent = tr('تعذّرت قراءة الملف. احفظه بترميز UTF-8 وحاول مرة أخرى.');
    } finally {
      text.disabled = file.disabled = false;
    }
  };
  panel.querySelector('[data-action=import-template]').onclick = () =>
    csv('item-template', template.headings, [template.sample]);
  modal.addEventListener(
    'close',
    async () => {
      if (!saved || !panel.isConnected) return;
      try {
        await refresh();
        const summary = tr('عدد الأصناف المحفوظة {count}', { count: saved });
        const warning = tr('تم الحفظ، لكن بعض الترجمات لم تكتمل. يمكنك إدخالها يدويًا.');
        toast(partialTranslation ? summary + ' · ' + warning : summary, partialTranslation);
      } catch (err) {
        toast(err.message, true);
      }
    },
    { once: true },
  );
  submit.onclick = async () => {
    if (saving) {
      stop = true;
      return;
    }
    const close = modal.querySelector('[data-action=close-dialog]');
    const block = (event) => event.preventDefault();
    modal.addEventListener('cancel', block);
    saving = close.disabled = text.disabled = file.disabled = true;
    stop = false;
    submit.textContent = tr('إيقاف');
    status.classList.add('import-saving');
    error.textContent = '';
    let i = 0;
    try {
      for (; i < rows.length && !stop; i++) {
        if (!active()) return;
        status.textContent = tr('جارٍ حفظ {number} من {total}', { number: i + 1, total: rows.length });
        const result = await save(rows[i].value);
        if (result?.translationStatus === 'partial') partialTranslation = true;
        saved++;
      }
      if (active() && i === rows.length) modal.close();
    } catch (err) {
      error.textContent = rows[i].value.code + ' · ' + err.message;
    } finally {
      modal.removeEventListener('cancel', block);
      saving = close.disabled = text.disabled = file.disabled = false;
      submit.textContent = tr('حفظ واعتماد');
      status.classList.remove('import-saving');
      if (active() && i < rows.length) {
        const message = error.textContent;
        file.value = '';
        text.value = text.value.slice(rows[i].start);
        review();
        error.textContent = message;
        status.textContent = tr('حُفظ {count} وبقي {remaining}. راجع الصفوف المتبقية ثم تابع الحفظ.', {
          count: saved,
          remaining: rows.length,
        });
      }
    }
  };
}
