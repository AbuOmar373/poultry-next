import { pushPage } from '../../_client/mobile-back.js';
import { focusDialogField } from '../../../public/dialog-focus.js';
import { saveItemGroup, itemGroupValue as value } from '../_api/item-groups.js';
import { matchesSearch, normalizeSearch } from '../../../public/search-text.js';
import { workspaceURL } from '../../../public/farm-routes.js';

// Keep the user-defined hierarchy separate from the four accounting categories.
export const itemGroupCode = (item) => item.itemGroup ?? item.group;
export const isGroupsPath = () => /^\/item-groups\/?$/.test(location.pathname);

// Open the assignment in a separate tab so the current item draft survives.
export function itemTaxLinks(state, scope, code, tr, E) {
  if (!code || !state.professional) return '';
  const links = state.professional.filter(t => t.kind === 'item-tax-template' && !t.deleted &&
    t.assignments.some(link => link[scope] === code));
  if (!links.length) return '';
  return '<div class="actions field full"><strong>' + E(tr('قوالب ضريبة الأصناف')) + '</strong>' +
    links.map(t => {
      const path = '/accounts/tax-templates?section=item-tax-template&stRef=' + encodeURIComponent(t.code);
      return '<a class="btn small" target="_blank" rel="noopener" href="' + E(workspaceURL(path)) +
        '"><bdi>' + E(t.name) + '</bdi>' + (t.disabled ? ' · ' + E(tr('معطّل')) : '') + '</a>';
    }).join('') + '</div>';
}

export function createItemGroups({ farm, categories, tr, E, I, btn, field, dialog, canLeave, draw, refresh, showItems }) {
  const byId = (id) => document.getElementById(id);
  const editor = () => byId('group-form');
  const dirty = () => Boolean(editor()?.dataset.dirty);
  const editURL = (code) => '/item-groups?code=' + encodeURIComponent(code);
  const currentURL = () =>
    editor()
      ? editor().dataset.original
        ? editURL(editor().dataset.original)
        : '/item-groups?new=1'
      : '/item-groups';
  const all = () => tr('كل مجموعات الأصناف');
  let query = '',
    flat = false,
    sort = '',
    highlight = '';
  const collapsed = new Set();
  let source, index;
  function reset() {
    collapsed.clear();
    query = sort = highlight = '';
    flat = false;
    source = index = undefined;
  }

  function groups() {
    const rows = farm().itemGroups;
    if (rows !== source) {
      source = rows;
      index = new Map(rows.map((g) => [g.code, g]));
    }
    return index;
  }
  function contains(parent, code) {
    const map = groups();
    while (code && code !== 'all') {
      if (code === parent) return true;
      code = map.get(code)?.parent;
    }
    return false;
  }
  function options(leavesOnly = true) {
    return farm()
      .itemGroups.filter((g) => !leavesOnly || !g.isGroup)
      .map((g) => [g.code, g.name]);
  }
  function icon(action, code, label, image) {
    return `<button type="button" class="btn icon-only ghost" data-action="${action}" data-value="${E(code)}"
      aria-label="${E(label)}" title="${E(label)}">${I(image)}</button>`;
  }
  function tree() {
    const rows = [...farm().itemGroups];
    const map = groups();
    const term = normalizeSearch(query);
    const matches = new Set();
    const counts = new Map();
    for (const item of farm().items) {
      if (item.disabled) continue;
      const key = itemGroupCode(item);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    if (sort) {
      const collator = new Intl.Collator(document.documentElement.lang, { numeric: true });
      rows.sort((a, b) => (sort === 'asc' ? 1 : -1) * collator.compare(a.name, b.name));
    }
    const children = new Map();
    for (const g of rows) {
      if (!children.has(g.parent)) children.set(g.parent, []);
      children.get(g.parent).push(g);
      if (term && matchesSearch(term, g.name, g.code)) {
        matches.add(g.code);
        if (!flat) for (let p = g.parent; p !== 'all'; p = map.get(p).parent) matches.add(p);
      }
    }
    function row({ code, name, isGroup, parent }) {
      const root = code === 'all';
      if (term && !root && !matches.has(code)) return '';
      const open = term || !collapsed.has(code);
      const folder = isGroup && !flat;
      const toggle = folder && !term;
      const linked = isGroup ? children.get(code)?.length || 0 : counts.get(code) || 0;
      const itemLabel = tr('الأصناف') + ' · ' + name;
      const parentName = map.get(parent)?.name ?? all();
      return `<li><div class="group-row ${highlight === code ? 'is-current' : ''}" data-group="${E(code)}">
        <button type="button" class="group-name" data-action="${toggle ? 'group-toggle' : 'group-edit'}"
          data-value="${E(code)}" ${toggle ? `aria-expanded="${open}"` : ''} ${root && term ? 'disabled' : ''}>
          ${folder ? I('arrow') : I(isGroup ? 'tree' : 'box')}
          <bdi>${E(name)}</bdi>
          ${isGroup ? `<span class="caption">${linked}</span>` : ''}
        </button>
        ${flat ? `<small class="group-parent"><bdi>${E(parentName)}</bdi></small>` : ''}
        <div class="group-actions">
          ${root ? '' : icon('group-edit', code, tr('تعديل') + ' · ' + name, 'edit')}
          ${isGroup ? icon('group-child', code, tr('إضافة مجموعة فرعية') + ' · ' + name, 'plus') : ''}
          ${
            root
              ? ''
              : `<button type="button" class="btn ghost small" data-action="group-items" data-value="${E(code)}" aria-label="${E(itemLabel)}">
              ${tr('الأصناف')}${isGroup ? '' : ` <span>${linked}</span>`}</button>`
          }
        </div>
      </div>${folder && open && linked ? `<ul>${children.get(code).map(row).join('')}</ul>` : ''}</li>`;
    }
    if (term && !matches.size) return `<p class="empty">${tr('لا توجد مجموعات مطابقة.')}</p>`;
    return `<ul>${flat ? rows.map(row).join('') : row({ code: 'all', name: all(), isGroup: true })}</ul>`;
  }
  function directory() {
    const placeholder = tr('بحث باسم المجموعة أو رمزها');
    return `<section class="item-desk group-directory">
      <header class="item-heading"><h1>${tr('مجموعات الأصناف')}</h1>
        <div class="actions">
          ${btn(tr('الأصناف'), 'nav', 'items', '', 'box')}
          ${icon('group-reload', '', tr('تحديث القائمة'), 'refresh')}
          ${btn(tr('أضف مجموعة أصناف'), 'group-add', 'all', 'primary', 'plus')}
        </div>
      </header>
      <div class="item-section"><div>
        <div class="group-tools">
          <input type="search" id="group-search" dir="auto" value="${E(query)}" placeholder="${placeholder}" aria-label="${placeholder}">
          <select id="group-sort" aria-label="${tr('ترتيب المجموعات')}">
            <option value="">${tr('الترتيب الافتراضي')}</option>
            <option value="asc" ${sort === 'asc' ? 'selected' : ''}>${tr('الاسم تصاعديًا')}</option>
            <option value="desc" ${sort === 'desc' ? 'selected' : ''}>${tr('الاسم تنازليًا')}</option>
          </select>
          ${btn(flat ? tr('عرض الشجرة') : tr('عرض القائمة'), 'group-view', '', '', flat ? 'tree' : 'list')}
          <span id="group-expand">${expandButton()}</span>
        </div>
        <div id="group-tree" class="${flat ? 'flat' : ''}">${tree()}</div>
      </div></div>
    </section>`;
  }
  function expandButton() {
    if (flat || query.trim()) return '';
    return btn(collapsed.size ? tr('توسيع الكل') : tr('طي الكل'), 'group-expand');
  }
  function updateTree() {
    byId('group-tree').innerHTML = tree();
    byId('group-expand').innerHTML = expandButton();
  }

  function general(group, target) {
    const used = group.code && farm().items.some((i) => itemGroupCode(i) === group.code);
    const hasChildren = group.code && farm().itemGroups.some((g) => g.parent === group.code);
    const forParent = target?.name === 'parent';
    const forItem = target?.name === 'group';
    const prefix = forParent ? 'group-new-parent-' : 'group-';
    // A new parent must not be placed under its future child or its descendants.
    const branch = forParent ? target.form.dataset.original : group.code;
    const parents = farm().itemGroups.filter((g) => g.isGroup && !contains(branch, g.code));
    const locked = group.builtIn || used;
    return `<div class="form-grid">
      ${
        forItem
          ? ''
          : `<label class="item-check">
        <input type="checkbox" name="isGroup" ${group.isGroup ? 'checked' : ''} ${locked || hasChildren || forParent ? 'disabled' : ''}>
        <span>${tr('مجموعة رئيسية')}<small>${tr('تقبل مجموعات فرعية فقط. اتركها دون تحديد لإضافة أصناف مباشرة.')}</small></span>
      </label>`
      }
      ${field({ id: prefix + 'name', name: 'name', label: tr('اسم مجموعة الأصناف'), value: group.name, full: forItem })}
      ${field({ id: prefix + 'parent', name: 'parent', label: tr('المجموعة الرئيسية'), options: [['all', all()], ...parents.map((g) => [g.code, g.name])], value: group.parent || 'all' })}
      ${field({ id: prefix + 'stock', name: 'stockGroup', label: tr('تصنيف المخزون'), options: Object.entries(categories()), value: group.stockGroup ?? 'other', disabled: locked, help: tr('يحدد حساب المخزون ووحدة قياس الأعلاف.') })}
    </div>`;
  }
  function quick(parent, control, name = '') {
    const folder = control?.name === 'parent';
    const group = { parent, name, isGroup: folder, stockGroup: groups().get(parent)?.stockGroup };
    let target = byId('dialog');
    if (control) {
      target = document.createElement('dialog');
      target.id = folder ? 'group-parent-overlay' : 'group-overlay';
      target.className = 'dialog';
      target.addEventListener('close', () => target.remove(), { once: true });
      byId('dialog').after(target);
    } else target.reopen = () => quick(parent);
    dialog(
      tr('مجموعة أصناف جديدة'),
      '',
      `<form id="${folder ? 'group-parent-form' : control ? 'group-inline-form' : 'group-quick'}" class="item-quick group-quick">
        ${general(group, control)}
        <div class="form-error" role="alert"></div>
        <div class="form-foot">
          ${control ? btn(tr('رجوع'), 'close-dialog') : btn(tr('تعديل النموذج الكامل'), 'group-full')}
          <button class="btn primary" type="submit">${tr('إنشاء جديد')}</button>
        </div>
      </form>`,
      target,
    );
    const form = target.querySelector('form');
    form.groupTarget = control;
    focusDialogField(form.elements.namedItem('name'));
  }
  function createLinked(control, query = '', fallback = byId('item-group')?.value) {
    if (control.disabled || control.form?.id === 'group-parent-form') return;
    const current = groups().get(control.value);
    const parent = current?.isGroup ? current.code : current?.parent ??
      (control.name === 'group' && groups().get(fallback)?.isGroup ? fallback : 'all');
    quick(parent, control, query.trim());
  }
  function render() {
    const params = new URLSearchParams(location.search);
    const code = params.get('code');
    if (!code && !params.has('new')) return directory();
    const group = code ? groups().get(code) : {};
    if (!group)
      return `<div class="empty"><strong>${tr('مجموعة الأصناف غير موجودة')}</strong>${btn(tr('عرض الشجرة'), 'group-back')}</div>`;
    const optional = (name, label, options) =>
      field({ name, label, options, required: false, value: group[name] });
    return `<form id="group-form" class="item-desk" data-original="${E(code)}" data-modified="${E(group.modified)}">
      <header class="item-heading">
        <div class="item-crumbs">
          ${btn(tr('مجموعات الأصناف'), 'group-back', '', 'ghost')}<span>/</span>
          <h1><bdi>${E(group.name || tr('مجموعة أصناف جديدة'))}</bdi></h1>
          <span class="pill open" id="group-state" ${code ? 'hidden' : ''}>${tr('لم يتم الحفظ')}</span>
        </div>
        <div class="actions">
          ${code ? btn(tr('الأصناف'), 'group-items', code, '', 'box') : ''}
          ${btn(tr('عرض الشجرة'), 'group-tree', '', '', 'tree')}
          <button class="btn primary" type="submit">${tr('حفظ')}</button>
        </div>
      </header>
      <div class="form-error" role="alert"></div>
      <section class="item-section"><div>
        <h2>${tr('الإعدادات العامة')}</h2>
        ${general(group)}
        ${code ? `<p class="caption group-id">${tr('المعرّف')} · <bdi>${E(code)}</bdi></p>` : ''}
      </div></section>
      <section class="item-section"><div>
        <h2>${tr('الإعدادات الافتراضية للأصناف')}</h2>
        <div class="form-grid">
          ${optional(
            'defaultLocation',
            tr('المستودع الافتراضي'),
            farm().locations.map((x) => [x.code, x.name]),
          )}
          ${field({ name: 'supplier', label: tr('المورد'), value: group.supplier, required: false,
            partyType: 'itemGroup', partyKey: group.supplierKey })}
        </div>
        <p class="caption group-hint">${tr('ترث الأصناف الجديدة القيم الفارغة من أقرب مجموعة رئيسية. تبقى الأصناف المحفوظة كما هي.')}</p>
      </div></section>
      <section class="item-section"><div>
        <h2>${tr('الضرائب')}</h2>
        <div class="form-grid">
          ${optional('purchaseTaxCategory', tr('فئة ضريبة المشتريات'))}
          ${optional('salesTaxCategory', tr('فئة ضريبة المبيعات'))}
          ${itemTaxLinks(farm(), 'itemGroup', code, tr, E)}
        </div>
      </div></section>
    </form>`;
  }
  function markDirty() {
    editor().dataset.dirty = 'yes';
    byId('group-state').hidden = false;
  }
  function input(el) {
    if (el.id === 'group-search' || el.id === 'group-sort') {
      if (el.id === 'group-search') query = el.value;
      else sort = el.value;
      return updateTree();
    }
    if (!el.form?.id.startsWith('group-')) return;
    if (el.form === editor()) markDirty();
    if (el.name === 'parent' && !el.form.dataset.original && !el.form.dataset.category) {
      el.form.elements.stockGroup.value = groups().get(el.value)?.stockGroup ?? 'other';
    }
    if (el.name === 'stockGroup') el.form.dataset.category = 'set';
  }
  function capture() {
    const form = editor();
    if (!dirty()) return;
    return () => {
      if (!editor()) return;
      editor().dataset.modified = form.dataset.modified;
      markDirty();
    };
  }

  function navigate(url) {
    pushPage(url);
    draw();
    window.scrollTo(0, 0);
  }
  function reveal(group) {
    highlight = group.code;
    query = '';
    for (let p = group.parent; p; p = groups().get(p)?.parent) collapsed.delete(p);
  }
  async function action(button) {
    const code = button.dataset.value;
    switch (button.dataset.action) {
      case 'group-edit':
        highlight = code;
        return navigate(editURL(code));
      case 'group-tree':
      case 'group-back':
        if (!(await canLeave())) return;
        if (button.dataset.action === 'group-tree') flat = false;
        return navigate('/item-groups');
      case 'group-items':
        if (await canLeave()) showItems(code);
        return;
      case 'group-add':
      case 'group-child':
        return quick(code);
      case 'group-inline': return createLinked(button.form.elements.group, '', code);
      case 'group-full': {
        const draft = value(button.form);
        navigate('/item-groups?new=1');
        for (const [key, val] of Object.entries(draft)) {
          const control = editor().elements.namedItem(key);
          if (key === 'isGroup') control.checked = val;
          else control.value = val;
        }
        markDirty();
        return;
      }
      case 'group-toggle':
        if (collapsed.has(code)) collapsed.delete(code);
        else collapsed.add(code);
        updateTree();
        byId('group-tree')
          .querySelector(`[data-action=group-toggle][data-value="${CSS.escape(code)}"]`)
          ?.focus({ preventScroll: true });
        return;
      case 'group-expand':
        if (collapsed.size) collapsed.clear();
        else {
          collapsed.add('all');
          for (const group of farm().itemGroups) if (group.isGroup) collapsed.add(group.code);
        }
        return updateTree();
      case 'group-view':
        flat = !flat;
        return draw();
      case 'group-reload':
        return refresh();
    }
  }
  async function submit(save, form) {
    form.inert = true;
    const group = await saveItemGroup(save, form);
    saved(form, group);
  }

  function saved(form, group) {
    if (form.groupTarget) {
      farm().itemGroups = [...farm().itemGroups, group];
      const control = form.groupTarget;
      // An item quick-add can itself be on top of an editor. Only the
      // initiating field selects the new record; the others just learn it.
      const selector = group.isGroup ? 'select[name=parent]' : 'select[name=group]';
      for (const other of document.querySelectorAll('#item-group, ' + selector)) {
        if (other !== control && other.form !== form) other.add(new Option(group.name, group.code));
      }
      control.add(new Option(group.name, group.code, false, true));
      form.closest('dialog').close();
      control.dispatchEvent(new Event('input', { bubbles: true }));
      control.focus();
      return;
    }
    reveal(group);
    if (form.id === 'group-form') {
      delete form.dataset.dirty;
      history.replaceState(null, '', editURL(group.code));
    }
  }
  return {
    submit,
    render,
    createLinked,
    editURL,
    action,
    input,
    saved,
    value,
    reset,
    capture,
    currentURL,
    dirty,
    options,
    contains,
    get: (code) => groups().get(code),
  };
}
