import { matchesSearch } from '../../../public/search-text.js';

export function createTranslations(ui) {
  const { model } = ui;
  const { owner } = ui.permissions;
  const { tr, languages } = ui.i18n;
  const { E, I, F } = ui.format;
  const { btn, header, empty, refText, pill } = ui.widgets;
  const { dialog } = ui.fields;
  const { translations, writeURL, currentURL } = ui.routing;
  const { captureWorkspace } = ui.workspace;
  const { draw } = ui.shell;

  const translationIds = ['ar', 'en', 'hi'];
  const translationKey = (row) => JSON.stringify([row.kind, row.key, row.field]);
  function translationLabels() {
    const kinds = {
      ...(owner() ? { farm: tr('المزرعة'), user: tr('المستخدم') } : {}),
      barn: tr('الحظيرة'),
      item: tr('الصنف'),
      location: tr('المستودع / الصومعة'),
      event: tr('المستندات'),
    };
    const fields = {
      name: tr('الاسم'),
      unit: tr('وحدة القياس'),
      note: tr('ملاحظة'),
      party: tr('الطرف'),
      category: tr('بند المصروف'),
    };
    const origins = {
      auto: tr('ترجمة آلية'),
      manual: tr('تعديل يدوي'),
      missing: tr('ترجمة ناقصة'),
      source: tr('نص أصلي'),
      builtin: tr('ترجمة مدمجة'),
    };
    return { kinds, fields, origins };
  }
  function translationBadge(origin, labels) {
    const icon = { auto: 'sparkle', manual: 'edit', source: 'daily', builtin: 'box', missing: 'alert' }[origin];
    return `<span class="translation-badge" data-origin="${E(origin)}">${I(icon)}${E(labels.origins[origin])}</span>`;
  }
  function translationTitle(row, labels) {
    if (row.kind === 'farm') return tr('اسم المزرعة');
    const group = row.kind === 'event' ? model.TYPE[row.type] : labels.kinds[row.kind];
    return row.field === 'name' && row.kind !== 'event' ? group : group + ' · ' + labels.fields[row.field];
  }
  function translationsPage() {
    const { query, kind, origin } = model.translationView;
    const labels = translationLabels();
    const options = (items, selected) =>
      Object.entries(items)
        .map(
          ([value, label]) =>
            `<option value="${E(value)}" ${value === selected ? 'selected' : ''}>${E(label)}</option>`,
        )
        .join('');
    const actions = btn(tr('العودة للإعدادات'), 'back-settings', '', '', 'settings');
    return (
      header(
        tr('إدارة ترجمات المدخلات'),
        tr('راجع النصوص في جميع الفترات وعدّل أي لغة دون تغيير لغة الموقع.'),
        actions,
      ) +
      `<section class="panel translations">
      <div class="translation-tools">
        <label class="translation-search">${I('search')}
          <input id="translation-search" class="searchbox" type="search" dir="auto" value="${E(query)}"
              placeholder="${E(tr('بحث بالنص أو الرمز أو المرجع'))}" aria-label="${E(tr('بحث بالنص أو الرمز أو المرجع'))}">
        </label>
        <select class="select-top" id="translation-kind" aria-label="${tr('نوع السجل')}"><option value="">${tr('جميع السجلات')}</option>${options(labels.kinds, kind)}</select>
        <select class="select-top" id="translation-origin" aria-label="${tr('مصدر النص')}"><option value="">${tr('جميع المصادر')}</option>${options(labels.origins, origin)}</select>
        ${btn(tr('تحديث القائمة'), 'reload-translations', '', '', 'refresh')}
      </div>
      <div id="translation-results">${translationResults()}</div>
    </section>`
    );
  }
  function translationResults() {
    const view = model.translationView;
    const labels = translationLabels();
    const needle = view.query.trim();
    const rows = view.rows.filter((row) => {
      if (view.kind && row.kind !== view.kind) return false;
      const texts = Object.values(row.translations);
      if (view.origin && !texts.some((text) => text.origin === view.origin)) return false;
      return matchesSearch(needle, row.key, row.date, translationTitle(row, labels), ...texts.map((text) => text.value));
    });
    const size = 15;
    const last = Math.max(0, Math.ceil(rows.length / size) - 1);
    view.index = Math.max(0, Math.min(view.index, last));
    const start = size * view.index;
    const count = rows.length
      ? tr('عرض {first}–{last} من {total}', {
          first: '\u2066' + F(start + 1),
          last: F(Math.min(start + size, rows.length)) + '\u2069',
          total: F(rows.length),
        })
      : tr('لا توجد نتائج');
    const reset =
      view.kind || view.origin || needle
        ? btn(tr('مسح عوامل التصفية'), 'clear-translations', '', 'small ghost', 'close')
        : '';
    const bar = `<div class="translation-summary"><span role="status">${E(count)}</span>${reset}</div>`;
    if (!rows.length) return bar + empty(tr('لا توجد نصوص مطابقة'), tr('جرّب كلمة أخرى أو غيّر عوامل التصفية.'));
    const heads = translationIds.map((code) => `<th lang="${code}" scope="col">${languages[code]}</th>`).join('');
    const body = rows
      .slice(start, start + size)
      .map((row) => {
        const { kind, key, field, translations, locked } = row;
        const title = translationTitle(row, labels);
        const cells = translationIds
          .map((code) => {
            const { value, origin } = translations[code];
            return `<td class="translation-cell">
          <span class="translation-mobile-lang" lang="${code}">${languages[code]}</span>
          <div class="translation-value" lang="${code}" dir="auto">${E(value || '—')}</div>
          ${translationBadge(origin, labels)}
        </td>`;
          })
          .join('');
        return `<tr data-translation-row data-kind="${E(kind)}" data-key="${E(key)}" data-field="${E(field)}">
        <th scope="row">${E(title)}
          ${kind === 'farm' ? '' : `<div>${refText(key)}</div>`}
          ${row.date ? `<time dir="ltr" class="caption">${E(row.date)}</time>` : ''}
        </th>
        ${cells}
        <td class="translation-edit">${locked ? pill(tr('مقفل'), 'closed') : btn(tr('تعديل'), 'edit-translation', translationKey(row), 'small', 'edit')}</td>
      </tr>`;
      })
      .join('');
    const pages = last
      ? `<nav class="translation-pages" aria-label="${tr('صفحات الترجمات')}">
      <button type="button" class="btn small" data-action="translation-page" data-value="-1" ${view.index === 0 ? 'disabled' : ''}>${tr('السابق')}</button>
      <span class="caption">${E(tr('صفحة {current} من {total}', { current: F(view.index + 1), total: F(last + 1) }))}</span>
      <button type="button" class="btn small" data-action="translation-page" data-value="1" ${view.index === last ? 'disabled' : ''}>${tr('التالي')}</button>
    </nav>`
      : '';
    return `${bar}<table class="translation-table" tabindex="-1" aria-label="${tr('إدارة ترجمات المدخلات')}">
      <thead><tr><th scope="col">${tr('السجل والحقل')}</th>${heads}<th scope="col"><span class="screen-reader-only">${tr('تعديل')}</span></th></tr></thead>
      <tbody>${body}</tbody>
    </table>${pages}`;
  }
  function updateTranslationResults(index = 0) {
    model.translationView.index = index;
    document.getElementById('translation-results').innerHTML = translationResults();
  }
  function translationDialog(id, row) {
    if (!row || row.locked) return;
    const labels = translationLabels();
    const limit = row.kind === 'user' ? 80 : row.field === 'unit' ? 30 : row.field === 'note' ? 500 : 160;
    const controls = translationIds
      .map((code) => {
        const { origin, value } = row.translations[code];
        const attrs = `id="translation-${code}" name="${code}" lang="${code}" dir="${code === 'ar' ? 'rtl' : 'ltr'}" maxlength="${limit}" ${value ? 'required' : ''}`;
        const control =
          row.field === 'note'
            ? `<textarea ${attrs}>${E(value)}</textarea>`
            : `<input type="text" ${attrs} value="${E(value)}">`;
        return `<div class="field">
        <label for="translation-${code}"><span lang="${code}">${languages[code]}</span>${translationBadge(origin, labels)}</label>
        ${control}
      </div>`;
      })
      .join('');
    dialog(
      tr('تعديل الترجمات'),
      translationTitle(row, labels) + (row.kind === 'farm' ? '' : ' · ' + row.key),
      `<form id="translation-form" data-record="${E(id)}" data-version="${E(row.version)}">
        ${controls}
        <p class="callout">${E(tr('عدّل لغة واحدة أو أكثر. إذا غيّرت الأصل، تتجدد الترجمات الآلية وتبقى التصحيحات اليدوية محفوظة.'))}</p>
        <div class="form-error" role="alert"></div>
        <div class="form-foot">
          <button class="btn primary" type="submit">${I('check')}${tr('حفظ الترجمات')}</button>
          ${btn(tr('رجوع'), 'close-dialog')}
        </div>
      </form>`,
    );
  }
  async function openTranslations() {
    model.loading = true;
    try {
      const { rows } = await ui.preferences.translations();
      model.translationView = { ...translations(captureWorkspace()), rows };
      writeURL(currentURL(), true);
      draw();
      window.scrollTo(0, 0);
    } finally {
      model.loading = false;
    }
  }

  return {
    translationKey, translationsPage, translationDialog, openTranslations, updateTranslationResults,
    translationIds,
  };
}
