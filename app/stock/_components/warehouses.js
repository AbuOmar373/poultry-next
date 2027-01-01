import { matchesSearch } from '../../../public/search-text.js';

// Location names follow the session language. Group codes are never part
// of the list of physical locations offered to transaction editors.
export function warehouseDirectory(state) {
  const types = new Map(), nodes = new Map(), children = new Map();
  for (const row of state.stockRecords ?? []) {
    if (row.kind === 'stock-warehouse-type') types.set(row.code, row);
    if (row.kind === 'stock-warehouse') nodes.set(row.code, { ...row });
  }
  for (const location of state.locations) {
    const { code, name } = location;
    nodes.set(code, { parent:'', version:0, ...nodes.get(code), code, name, isGroup:false });
  }
  for (const row of nodes.values()) {
    const parent = row.parent || '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
    row.items = 0;
  }
  for (const item of state.inventory) {
    for (const [code, qty] of Object.entries(item.locations)) {
      if (qty && nodes.has(code)) nodes.get(code).items++;
    }
  }
  const groups = [...nodes.values()].filter(row => row.isGroup);
  const branch = code => {
    const scope = new Set([code]);
    for (const id of scope) for (const row of children.get(id) ?? []) scope.add(row.code);
    return scope;
  };
  return { types, nodes, children, groups, branch };
}

export function createWarehouses(ui) {
  const { model, root } = ui;
  const { E, I, F } = ui.format;
  const { tr } = ui.i18n;
  const { finance } = ui.permissions;
  const { header, panel, table, btn, pill, empty, csv } = ui.widgets;
  const { tf, sf, flag, formHTML } = ui.fields;
  const options = rows => [...rows].map(row => [row.code, row.name + ' · ' + row.code]);
  const link = (...args) => ui.stock.link(...args);

  function warehouseTypes({ nodes, types }) {
    const count = new Map();
    for (const { warehouseType } of nodes.values()) {
      if (warehouseType) count.set(warehouseType, (count.get(warehouseType) || 0) + 1);
    }
    return header(tr('أنواع المستودعات'), tr('صنّف المواقع حسب الاستخدام مثل التخزين المبرد أو العبور أو صوامع العلف.'),
      (finance() ? btn(tr('إضافة نوع مستودع'), 'stock-warehouse-type-new', '', 'primary', 'plus') : '') +
      link('warehouse', tr('المستودعات'))) +
      panel(tr('أنواع المستودعات') + ' · ' + F(types.size), '',
        table([tr('الرمز'), tr('الاسم'), tr('الوصف'), tr('المستودعات'), ''],
          [...types.values()].map(row => [
            E(row.code), E(row.name), E(row.description || '—'),
            count.has(row.code) ? link('warehouse', F(count.get(row.code)), { whType:row.code }) : F(0),
            finance() ? btn(tr('تعديل'), 'stock-warehouse-type-edit', row.code, 'small', 'edit') : '',
          ]), { empty:tr('لا توجد أنواع مستودعات'), hint:finance() ? tr('إضافة نوع مستودع') : '', mobileLabels:true }));
  }

  function filters({ groups, types }, params, list) {
    const select = (key, label, choices) => `<select name="${key}" aria-label="${E(label)}">
      <option value="">${E(label)}</option>${options(choices).map(([code, name]) =>
        `<option value="${E(code)}"${params.get(key) === code ? ' selected' : ''}>${E(name)}</option>`).join('')}</select>`;
    return `<form class="wh-filters" id="stock-warehouse-filters">
      ${list ? '<input type="hidden" name="whView" value="list">' : ''}
      <input type="search" name="whTerm" maxlength="160" aria-label="${E(tr('بحث'))}"
        placeholder="${E(tr('الاسم أو الرمز أو المدينة'))}" value="${E(params.get('whTerm'))}">
      ${groups.length ? select('whGroup', tr('كل المجموعات'), groups) : ''}
      ${types.size ? select('whType', tr('كل الأنواع'), types.values()) : ''}
      <label class="checkbox-row"><input name="whRejected" type="checkbox" value="1"${params.has('whRejected') ? ' checked' : ''}>
        ${E(tr('مستودعات المرفوضات'))}</label>
      <button type="submit" class="btn small">${E(tr('تطبيق'))}</button>
      ${link('warehouse', tr('مسح الفلاتر'), list ? { whView:'list' } : {}, 'btn small ghost')}
    </form>`;
  }

  function render(view, params = new URLSearchParams(), exporting = false) {
    const directory = warehouseDirectory(model.state);
    if (view === 'warehouse-type') return warehouseTypes(directory);
    const { types, nodes, children, branch } = directory;
    const list = params.get('whView') === 'list';
    const group = params.get('whGroup'), type = params.get('whType');
    const scope = group && branch(group);
    const matches = [...nodes.values()].filter(row =>
      (!scope || scope.has(row.code)) && (!type || row.warehouseType === type) &&
      (!params.has('whRejected') || row.isRejected) &&
      matchesSearch(params.get('whTerm'), row.code, row.name, row.address, row.city, types.get(row.warehouseType)?.name));
    const category = row => row.isGroup ? tr('مجموعة') : types.get(row.warehouseType)?.name || tr('المستودع');
    const parent = row => nodes.get(row.parent)?.name || model.state.name;
    const headings = [tr('الرمز'), tr('الاسم'), tr('المجموعة الرئيسية'), tr('النوع'), tr('المدينة'),
      tr('العنوان'), tr('مستودع مرفوضات'), tr('أصناف برصيد')];
    if (exporting) return csv('warehouses', headings, matches.map(row =>
      [row.code, row.name, parent(row), category(row), row.city, row.address,
        row.isGroup ? '' : row.isRejected ? tr('نعم') : tr('لا'), row.isGroup ? '' : row.items]));
    const visible = new Set(matches.map(row => row.code));
    for (const id of visible) if (nodes.get(id)?.parent) visible.add(nodes.get(id).parent);

    function actions(row) {
      const code = row.code;
      const edit = finance() ? btn(tr('تعديل'), 'stock-warehouse-edit', code, 'small ghost', 'edit') : '';
      const add = finance() ? btn(tr('إضافة مستودع'), 'stock-warehouse-new', code, 'small', 'plus') +
        btn(tr('إضافة مجموعة فرعية'), 'stock-warehouse-group-new', code, 'small ghost') : '';
      const reports = link('stock-balance', tr('الأرصدة'), { location:code }) +
        link('stock-ledger', tr('الحركات'), { location:code }, 'btn small ghost') +
        (row.items && model.state.locations.length > 1 ? btn(tr('نقل'), 'stock-warehouse-transfer', code, 'small ghost') : '');
      return '<span class="actions">' + (row.isGroup ? add : '') + reports + edit + '</span>';
    }
    const rejected = row => row.isRejected ? pill(tr('مستودع مرفوضات'), 'closed') : '';
    function tree(id) {
      return (children.get(id) ?? []).filter(row => visible.has(row.code)).map(row => {
        const label = `<span class="wh-label"><strong>${E(row.name)}</strong><bdi>${E(row.code)}</bdi></span>`;
        if (row.isGroup) return `<details open><summary>${label}</summary>
          <div class="wh-children">${actions(row)}${tree(row.code)}</div></details>`;
        const info = [types.get(row.warehouseType)?.name, row.city, row.address].filter(Boolean).join(' · ');
        return `<div class="wh-row"><div>${label}${info ? '<small>' + E(info) + '</small>' : ''}</div>
          <span>${rejected(row)} ${E(tr('أصناف برصيد'))} <bdi>${F(row.items)}</bdi></span>${actions(row)}</div>`;
      }).join('');
    }
    const results = !matches.length ? empty(tr('لا توجد نتائج'), tr('مسح الفلاتر')) :
      list ? table([...headings, ''], matches.map(row => [
        E(row.code), E(row.name), E(parent(row)), E(category(row)), E(row.city || '—'), E(row.address || '—'),
        rejected(row) || '—', row.isGroup ? '—' : F(row.items), actions(row),
      ]), { mobileLabels:true }) :
      `<div class="wh-tree"><div class="wh-root">${I('tree')} ${E(model.state.name)}</div>${tree('')}</div>`;
    const next = new URLSearchParams(params);
    if (list) next.delete('whView');
    else next.set('whView', 'list');
    const tools = link('warehouse', list ? tr('عرض الشجرة') : tr('عرض القائمة'), next) +
      (list || !directory.groups.length ? '' : btn(tr('توسيع الكل'), 'stock-warehouse-expand', '', 'small ghost') +
        btn(tr('طي الكل'), 'stock-warehouse-collapse', '', 'small ghost')) +
      (matches.length ? btn(tr('تصدير CSV'), 'stock-warehouse-export', params.toString(), 'small', 'download') : '');
    const create = finance() ? btn(tr('إضافة مستودع'), 'stock-warehouse-new', group || '', 'primary', 'plus') +
      btn(tr('إضافة مجموعة مستودعات'), 'stock-warehouse-group-new', group || '', '', 'tree') : '';
    return header(tr('المستودعات'), tr('سجّل الحركات على المستودعات والصوامع. استخدم المجموعات لتنظيمها حسب الموقع أو النشاط.'),
      create + link('warehouse-type', tr('أنواع المستودعات'))) +
      panel(tr('المستودعات والصوامع') + ' · ' + F(matches.filter(row => !row.isGroup).length),
        '', filters(directory, params, list) + results, tools);
  }

  function action(name, id) {
    if (name === 'stock-warehouse-export') return render('warehouse', new URLSearchParams(id), true);
    if (name === 'stock-warehouse-expand' || name === 'stock-warehouse-collapse') {
      for (const el of root.querySelectorAll('.wh-tree details')) el.open = name === 'stock-warehouse-expand';
      return;
    }
    if (name === 'stock-warehouse-transfer') return ui.dialogs.openDialog('event', 'transfer', { location:id });
    if (finance()) return ui.dialogs.openDialog(name, id);
  }

  function dialog(action, id) {
    if (!finance()) return;
    const { nodes, types, groups, branch } = warehouseDirectory(model.state);
    const type = action.startsWith('stock-warehouse-type-');
    const editing = action.endsWith('-edit');
    const row = editing ? (type ? types : nodes).get(id) : { parent:id };
    if (!row) return;
    const isGroup = !!row.isGroup || action === 'stock-warehouse-group-new';
    const title = type ? editing ? tr('تعديل نوع مستودع') : tr('إضافة نوع مستودع') :
      isGroup ? editing ? tr('تعديل مجموعة مستودعات') : tr('إضافة مجموعة مستودعات') :
        editing ? tr('تعديل مستودع') : tr('إضافة مستودع');
    const fields = [
      { ...tf('code', tr('الرمز'), row.code), readOnly:editing, maxLength:50 },
      tf('name', tr('الاسم'), row.name),
    ];
    if (type) fields.push({ ...tf('description', tr('الوصف'), row.description, false), full:true });
    else {
      const excluded = isGroup && editing && branch(id);
      const parents = groups.filter(group => !excluded || !excluded.has(group.code));
      fields.push({ ...sf('warehouseParent', tr('المجموعة الرئيسية'), options(parents), row.parent, false), emptyLabel:model.state.name });
      if (!isGroup) fields.push(
        sf('warehouseType', tr('نوع المستودع'), options(types.values()), row.warehouseType, false),
        flag('isRejected', tr('مستودع مرفوضات'), row.isRejected ? 'yes' : 'no'),
        { ...tf('city', tr('المدينة'), row.city, false), maxLength:80 },
        { ...tf('phone', tr('الهاتف'), row.phone, false), maxLength:30, inputMode:'tel' },
        { ...tf('email', tr('البريد الإلكتروني'), row.email, false), type:'email' },
        { ...tf('address', tr('العنوان'), row.address, false), full:true },
      );
    }
    const attrs = `data-version="${row.version || 0}" data-original="${E(row.name)}" data-group="${isGroup}"`;
    ui.fields.dialog(title, model.state.name,
      formHTML(type ? 'stock-warehouse-type-form' : 'stock-warehouse-form', fields, '', attrs));
  }

  function submit(form) {
    const { code, ...values } = Object.fromEntries(new FormData(form));
    if (form.id === 'stock-warehouse-filters') return ui.stock.go('warehouse', values);
    if (!finance()) return;
    const type = form.id === 'stock-warehouse-type-form';
    if (!type) {
      values.parent = values.warehouseParent;
      delete values.warehouseParent;
      values.isGroup = form.dataset.group === 'true';
      if (!values.isGroup) {
        values.isRejected = values.isRejected === 'yes';
        if (form.dataset.original) values.originalName = form.dataset.original;
      }
    }
    return ui.stock.save({ kind:type ? 'stock-warehouse-type' : 'stock-warehouse', code, values, version:Number(form.dataset.version) });
  }

  return { render:(view, params) => render(view, params), action, dialog, submit };
}
