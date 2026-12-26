import { matchesSearch } from '../../../../public/search-text.js';

export function createFarms(root, model, ui, plans) {
  const { t, shift, escape, date, icon, badge, editorLink, btn, options, byId } = ui;
  const { planOptions, planSummary, requestedPlanLabel } = plans;
  const accessible = (row) => row.active && row.subscriptionStatus === 'active';
  const expiring = (row) => row.subscriptionStatus === 'active' && row.end && row.end <= shift(model.data.today, 7);
  const pending = (row) => row.renewal?.status === 'pending';
  const match = (row, key) => {
    if (!key || key === 'total') return true;
    if (key === 'accessible') return accessible(row);
    if (key === 'enabled') return row.active;
    if (key === 'suspended') return !row.active;
    if (key === 'expiring') return expiring(row);
    if (key === 'pending') return pending(row);
    return row.subscriptionStatus === key;
  };
  const metrics = [
    ['total', 'farm'],
    ['accessible', 'check'],
    ['expiring', 'date'],
    ['suspended', 'pause'],
    ['pending', 'refresh'],
  ];
  function overview() {
    return `<div class="adm-stats">${metrics
      .map(
        ([key, ico]) => `
      <button type="button" data-action="filter" data-filter="${key}" aria-pressed="${(model.status || 'total') === key}">
        <span class="adm-ico">${icon(ico)}</span>
        <span ${key === 'pending' ? 'aria-live="polite" aria-atomic="true"' : ''}>${t(key)}<strong>${model.data.tenants.filter((row) => match(row, key)).length}</strong></span>
      </button>`,
      )
      .join('')}</div>`;
  }
  const subLabel = (row) =>
    badge(
      row.subscriptionStatus,
      row.subscriptionStatus === 'scheduled' || expiring(row)
        ? 'gold'
        : row.subscriptionStatus === 'active'
          ? 'green'
          : 'red',
    );
  const farmLabel = (row) =>
    `<strong dir="auto">${escape(row.farmName)}</strong><small class="mono">${escape(row.tenant)}</small>`;
  const farmStatus = (row) => (row.active ? badge('enabled', 'green') : badge('suspended', 'red'));
  function tenantCells(row) {
    const requested = pending(row) && requestedPlanLabel(row.renewal);
    const manage = pending(row)
      ? editorLink('subscription', 'review', 'refresh', 'small adm-review', row)
      : editorLink('subscription', 'subscription', 'date', 'small', row);
    return [
      farmLabel(row),
      `<span dir="auto">${escape(row.ownerName) || '—'}</span><small class="mono">${escape(row.ownerUsername)}</small>`,
      escape(row.userCount),
      farmStatus(row),
      `<span>${planSummary(row)}</span>${subLabel(row)}${requested ? `<small>${requested}</small>` : ''}`,
      `<span class="${expiring(row) ? 'adm-soon' : ''}">${date(row.end)}</span>`,
      `<div class="actions">${manage}${btn('status', row.active ? 'suspend' : 'activate', row.active ? 'pause' : 'check', row.active ? 'small danger' : 'small primary')}</div>`,
    ];
  }

  function filters() {
    return overview() + `
      <div class="adm-row adm-filters">
        <label class="adm-find">${icon('search')}<input type="search" id="tenant-search" dir="auto" placeholder="${t('search')}" aria-label="${t('search')}" value="${escape(model.query)}"></label>
        <select id="tenant-status" aria-label="${t('status')}">
          <option value="">${t('all')}</option>
          <optgroup label="${t('status')}">${options(['accessible', 'enabled', 'suspended'], model.status)}</optgroup>
          <optgroup label="${t('subscription')}">${options(['active', 'scheduled', 'expiring', 'pending', 'expired', 'cancelled'], model.status)}</optgroup>
        </select>
        <select id="tenant-plan" aria-label="${t('plan')}"><option value="">${t('allPlans')}</option>${planOptions(model.plan, model.data.plans, true)}</select>
        ${btn('clear', 'clear', '', 'ghost small')}
      </div>`;
  }

  function table() {
    const rows = model.data.tenants.filter(
      (row) =>
        matchesSearch(model.query, row.tenant, row.farmName, row.ownerUsername, row.ownerName) &&
        (!model.plan || row.plan === model.plan) &&
        match(row, model.status),
    );
    byId('tenant-status').value = model.status;
    for (const filter of root.querySelectorAll('[data-filter]'))
      filter.setAttribute('aria-pressed', filter.dataset.filter === (model.status || 'total'));
    root.querySelector('[data-action=clear]').hidden = !(model.query || model.status || model.plan);
    return {
      rows,
      heads: ['farm', 'owner', 'users', 'status', 'subscription', 'end', 'actions'],
      cells: tenantCells,
      image: 'farm',
      empty: model.data.tenants.length ? 'noMatch' : 'empty',
    };
  }

  return {
    title: 'overview',
    actions: () => editorLink('create', 'create', 'plus', 'primary'),
    filters, table, pending, match, farmStatus, farmLabel, subLabel,
  };
}
