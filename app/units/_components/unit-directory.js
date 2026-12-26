import { syncWorkspaceLinks } from '../../../public/farm-routes.js';

// The unit and category directories have independent filters and selection,
// with the same paging behavior, sticky footer and keyboard focus after save.
export function createUnitDirectory({ prefix, tr, E, I, btn, filtered, columns, cells, empty, url }) {
  const selected = new Set();
  let size = 20, limit = size, reveal = '';
  const byId = (suffix) => document.getElementById(prefix + '-' + suffix);
  const icon = (action, image, title) =>
    `<button type="button" class="btn icon-only" title="${E(title)}" aria-label="${E(title)}" data-action="${prefix}-${action}">${I(image)}</button>`;

  function reset(code = '') {
    reveal = code;
    selected.clear();
    limit = size;
  }
  function results() {
    const all = filtered();
    if (reveal) {
      const position = all.findIndex((row) => row.code === reveal) + 1;
      limit = Math.max(limit, Math.ceil(position / size) * size);
    }
    const rows = all.slice(0, limit);
    const visible = new Set(rows.map((row) => row.code));
    for (const code of selected) if (!visible.has(code)) selected.delete(code);
    const titles = columns();
    const record = (row) => `<tr>
      <td><input type="checkbox" data-select-${prefix}="${E(row.code)}" aria-label="${E(tr('تحديد {name}', { name: row.name }))}"
        ${selected.has(row.code) ? 'checked' : ''}></td>
      <td><a data-action="${prefix}-edit" data-value="${E(row.code)}" href="${url(row.code)}"><bdi>${E(row.name)}</bdi></a></td>
      ${cells(row, titles)}
    </tr>`;
    return `<div class="item-table">
      ${rows.length ? `<table><thead><tr>
        <th><input type="checkbox" id="${prefix}-all" aria-label="${tr('تحديد الكل')}" ${rows.length === selected.size ? 'checked' : ''}></th>
        ${titles.map((c) => `<th scope="col">${E(c)}</th>`).join('')}
      </tr></thead><tbody>${rows.map(record).join('')}</tbody></table>` :
        `<div class="empty">${I('ruler')}<strong>${empty()}</strong>${btn(tr('مسح عوامل التصفية'), prefix + '-clear', '', 'small')}</div>`}
      </div>
      <footer class="item-pagination">
        <div class="item-sizes" role="group" aria-label="${tr('حجم الصفحة')}">
          ${[20, 100, 500, 2500].map((n) => `<button type="button" data-action="${prefix}-size" data-value="${n}" aria-pressed="${size === n}">${n}</button>`).join('')}
        </div>
        <span role="status">${tr('{shown} من {count}', { shown: rows.length, count: all.length })}</span>
        <div id="${prefix}-selection" class="actions" ${selected.size ? '' : 'hidden'}>
          <span>${tr('المحدد')} <bdi>${selected.size}</bdi></span>
          ${btn(tr('تصدير المحدد'), prefix + '-export', '', 'small ghost', 'download')}
        </div>
        ${all.length > limit ? btn(tr('تحميل المزيد'), prefix + '-more', '', 'small') : ''}
      </footer>`;
  }
  function mounted() {
    const all = byId('all');
    if (all) all.indeterminate = selected.size > 0 && !all.checked;
    if (all && reveal) {
      const link = document.querySelector(`[data-action=${prefix}-edit][data-value="${CSS.escape(reveal)}"]`);
      link?.focus({ preventScroll: true });
      link?.scrollIntoView({ block: 'nearest' });
      reveal = '';
    }
  }
  function selectRows(el) {
    const all = byId('all');
    const attr = 'data-select-' + prefix;
    const rows = document.querySelectorAll('[' + attr + ']');
    for (const box of rows) {
      if (el === all) box.checked = el.checked;
      const code = box.getAttribute(attr);
      if (box.checked) selected.add(code);
      else selected.delete(code);
    }
    all.checked = selected.size === rows.length;
    mounted();
    const summary = byId('selection');
    summary.hidden = !selected.size;
    summary.querySelector('bdi').textContent = selected.size;
  }
  function update(more = false) {
    const box = document.getElementById('item-results');
    const table = box.querySelector('.item-table');
    if (more) limit += size;
    else reset();
    const top = table.scrollTop, left = table.scrollLeft;
    box.innerHTML = results();
    syncWorkspaceLinks(box);
    if (more) box.querySelector('.item-table').scrollTo(left, top);
    mounted();
  }
  function resize(value) {
    size = Number(value);
    update();
  }
  const exportRows = () => filtered().filter((row) => !selected.size || selected.has(row.code));
  return { results, selectRows, mounted, resize, update, reset, icon, exportRows };
}
