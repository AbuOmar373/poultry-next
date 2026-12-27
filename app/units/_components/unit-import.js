const columns = ['name', 'symbol', 'commonCode', 'category', 'description', 'enabled', 'wholeUnit'];
const limits = { name: 30, symbol: 30, commonCode: 3, category: 80, description: 2000 };
const headings = (tr) => [
  tr('اسم الوحدة'), tr('الرمز'), tr('الرمز المشترك'), tr('الفئة'), tr('الوصف'), tr('مفعّلة'), tr('أعداد صحيحة فقط'),
];

function cells(unit) {
  return [
    unit.name, unit.symbol ?? '', unit.commonCode ?? '', unit.category ?? '', unit.description ?? '',
    unit.enabled === false ? 0 : 1, unit.wholeUnit ? 1 : 0,
  ];
}

export function exportUnits({ csv, tr }, rows) {
  return csv('units', headings(tr), rows.map(cells));
}

// Unit names may contain separators inside quotes. Escaped quote pairs toggle the flag twice.
function separator(source) {
  let quoted = false;
  for (const char of source) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && ',;\t'.includes(char)) return char;
  }
  return ',';
}

export function parseUnitImport(source, tr) {
  const sep = separator(source);
  const cell = new RegExp(`(?:"((?:[^"]|"")*)"|([^"${sep}\\r\\n]*))(${sep}|\\r\\n?|\\n|$)`, 'y');
  const aliases = new Map([
    ['uom_name', 'name'], ['common_code', 'commonCode'], ['must_be_whole_number', 'wholeUnit'],
  ]);
  const labels = headings(tr);
  labels.forEach((label, i) => {
    aliases.set(label.toLowerCase(), columns[i]);
    aliases.set(columns[i].toLowerCase(), columns[i]);
  });
  const rows = [];
  const names = new Set();
  let header;
  let offset = source.startsWith('\ufeff') ? 1 : 0;
  cell.lastIndex = offset;
  let number = 0;
  while (offset < source.length) {
    number++;
    const invalid = (key) => Error(
      tr('راجع تنسيق الصف {number} وبيانات الوحدة.', { number }) + (key ? ' · ' + labels[columns.indexOf(key)] : ''),
    );
    const fields = [];
    let match;
    do {
      match = cell.exec(source);
      if (!match || fields.length === (header ?? columns).length) throw invalid();
      fields.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim());
    } while (match[3] === sep);
    const start = offset;
    offset = cell.lastIndex;
    if (!fields.some(Boolean)) continue;
    if (fields.some((value) => value.includes('\0'))) throw invalid();
    if (!header && !rows.length) {
      const keys = fields.map((field) => aliases.get(field.toLowerCase()));
      if (keys[0] === 'name' || keys.filter(Boolean).length > 1) {
        if (!keys.includes('name') || keys.includes(undefined) || new Set(keys).size !== keys.length) throw invalid();
        header = keys;
        continue;
      }
    }
    const data = Object.fromEntries((header ?? columns).map((key, i) => [key, fields[i] ?? '']));
    const value = {};
    for (const [key, max] of Object.entries(limits)) {
      value[key] = data[key] ?? '';
      if (value[key].length > max) throw invalid(key);
    }
    if (!value.name) throw invalid('name');
    const name = value.name.normalize().replace(/\s+/gu, ' ').toLowerCase();
    if (names.has(name)) throw Error(tr('تكرر اسم الوحدة {name} في الملف.', { name: value.name }));
    names.add(name);
    for (const key of ['enabled', 'wholeUnit']) {
      const flag = data[key] || (key === 'enabled' ? '1' : '0');
      if (flag !== '0' && flag !== '1') throw invalid(key);
      value[key] = flag === '1';
    }
    rows.push({ start, value });
  }
  return rows;
}

export function openUnitImport({ dialog, tr, E, btn, csv, toast, save, done }) {
  const labels = headings(tr);
  const sample = cells({ name: tr('علبة 12 بيضة'), category: tr('التعبئة'), wholeUnit: true });
  dialog(
    tr('استيراد وحدات القياس'),
    tr('تُضاف وحدات جديدة فقط. استبدل صف المثال في القالب ببياناتك.'),
    `<div id="unit-import">
      <div class="field">
        <label for="unit-import-file">${tr('ملف CSV أو TSV بترميز UTF-8')}</label>
        <input type="file" id="unit-import-file" accept=".csv,.tsv,text/csv,text/tab-separated-values">
        <label for="unit-import-text">${tr('أو الصق صفوف الجدول')} · ${labels.join(' · ')}</label>
        <textarea id="unit-import-text" dir="ltr" rows="5" placeholder="${E(sample.join('\t'))}"></textarea>
        <small>${tr('اسم الوحدة مطلوب. أدخل 1 للتفعيل و0 للتعطيل. تُفعّل الوحدة وتُقبل الكسور إذا تركت الخيارين فارغين.')}</small>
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
  const panel = document.getElementById('unit-import');
  const modal = panel.closest('dialog');
  const file = panel.querySelector('input');
  const text = panel.querySelector('textarea');
  const submit = panel.querySelector('[data-action=import-save]');
  const preview = panel.querySelector('.table-wrap');
  const status = panel.querySelector('[role=status]');
  const error = panel.querySelector('[role=alert]');
  const active = () => panel.isConnected && modal.open;
  let rows = [],
    saved = 0,
    saving = false,
    stop = false;
  function review() {
    rows = [];
    error.textContent = status.textContent = '';
    preview.hidden = submit.disabled = true;
    try {
      rows = parseUnitImport(text.value, tr);
      if (!rows.length) return;
      const example = rows.slice(0, 5);
      const display = (value) => typeof value === 'boolean' ? (value ? tr('نعم') : tr('لا')) : value;
      status.textContent = tr('معاينة {shown} من {total}', { shown: example.length, total: rows.length });
      preview.innerHTML = `<table><thead><tr>${labels.map((s) => `<th>${E(s)}</th>`).join('')}</tr></thead>
        <tbody>${example.map(({ value }) => `<tr>
          ${columns.map((key) => `<td dir="auto">${E(display(value[key]))}</td>`).join('')}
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
      text.value = file.value = '';
      review();
      error.textContent = tr('تعذّرت قراءة الملف. احفظه بترميز UTF-8 وحاول مرة أخرى.');
    } finally {
      text.disabled = file.disabled = false;
    }
  };
  panel.querySelector('[data-action=import-template]').onclick = () => csv('unit-template', columns, [sample]);
  modal.addEventListener(
    'close',
    async () => {
      if (!saved || !panel.isConnected) return;
      try {
        await done(saved);
        toast(tr('عدد الوحدات المحفوظة {count}', { count: saved }));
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
        await save(rows[i].value);
        saved++;
      }
      if (active() && i === rows.length) modal.close();
    } catch (err) {
      error.textContent = rows[i].value.name + ' · ' + err.message;
    } finally {
      modal.removeEventListener('cancel', block);
      saving = close.disabled = text.disabled = file.disabled = false;
      submit.textContent = tr('حفظ واعتماد');
      status.classList.remove('import-saving');
      if (active() && i < rows.length) {
        const message = error.textContent;
        file.value = '';
        // Keep the original headings so a retry respects optional and reordered columns.
        text.value = text.value.slice(0, rows[0].start) + text.value.slice(rows[i].start);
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
