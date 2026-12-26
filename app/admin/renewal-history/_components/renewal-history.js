export const historyFields = ['tenant', 'status', 'from', 'to'];
const requestStates = {
  pending: ['underReview', 'gold'],
  approved: ['approved', 'green'],
  declined: ['declined', 'red'],
};

export function createRenewalHistory(root, model, ui, plans, farms, api, { notice, sessionEnded }) {
  const { t, locale, icon, escape, btn, badge, requestDate } = ui;
  const { requestedPlanLabel, planTerms } = plans;
  const { farmLabel } = farms;

  function farmChoices() {
    const names = new Intl.Collator(locale(), { numeric: true });
    return (
      `<option value="">${t('allFarms')}</option>` +
      [...model.data.tenants]
        .sort((a, b) => names.compare(a.farmName, b.farmName))
        .map(
          ({ tenant, farmName }) =>
            `<option value="${escape(tenant)}" ${tenant === model.historyFilter.tenant ? 'selected' : ''}>${escape(farmName)} · ${escape(tenant)}</option>`,
        )
        .join('')
    );
  }
  function historyFilters() {
    const dateField = (key, label) => `<div class="field"><label for="renewal-${key}">${t(label)}</label>
      <input id="renewal-${key}" type="date" min="2000-01-01" max="2099-12-31" value="${escape(model.historyFilter[key])}"></div>`;
    return `<div class="renewal-filters">
      <div class="field"><label for="renewal-tenant">${t('farm')}</label>
        <select id="renewal-tenant">${farmChoices()}</select></div>
      <div class="field"><label for="renewal-status">${t('requestStatus')}</label>
      <select id="renewal-status">
        <option value="">${t('all')}</option>
        ${Object.entries(requestStates)
          .map(
            ([key, [label]]) =>
              `<option value="${key}" ${model.historyFilter.status === key ? 'selected' : ''}>${t(label)}</option>`,
          )
          .join('')}
      </select></div>
      ${dateField('from', 'requestedFrom')}
      ${dateField('to', 'requestedTo')}
      ${btn('clear', 'clear', '', 'ghost small')}
    </div>`;
  }
  function historyExportButtons() {
    const exportButton = (
      format,
      label,
    ) => `<button type="button" class="btn" data-action="renewal-${format}" disabled>
      ${icon('download')}<span>${t(label)}</span><span role="status">${t('exporting')}</span></button>`;
    return `<div class="actions renewal-exports">
      ${exportButton('xlsx', 'exportExcel')}
      ${exportButton('pdf', 'exportPDF')}
    </div>`;
  }
  function requestCells(row, farms) {
    const farm = farms.get(row.tenant);
    const requested = requestedPlanLabel(row);
    return [
      farm ? farmLabel(farm) : `<bdi class="mono">${escape(row.tenant)}</bdi>`,
      `<bdi class="mono">${escape(row.requestedBy)}</bdi>${requested ? `<small>${requested}</small>` : ''}${row.package ? `<small>${planTerms(row.package)}</small>` : ''}`,
      requestDate(row.requestedAt),
      badge(...requestStates[row.status]),
      requestDate(row.resolvedAt) +
        (row.resolvedBy ? `<small>${t('actor')} <bdi>${escape(row.resolvedBy)}</bdi></small>` : ''),
      row.status === 'declined' && row.reason
        ? `<div class="adm-history-reason"><p dir="auto">${escape(row.reason)}</p></div>`
        : '—',
    ];
  }
  function historyParams(filter = model.historyFilter) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(filter))
      if (key !== 'page' && value.trim()) params.set(key, value.trim());
    return params;
  }
  function updateExportButtons() {
    for (const button of root.querySelectorAll('.renewal-exports button')) {
      button.disabled = !!model.historyExport || !model.canExport;
      button.setAttribute('aria-busy', String(button.dataset.action === model.historyExport?.action));
    }
  }
  async function exportHistory(action) {
    if (model.historyExport || !model.canExport) return;
    const controller = new AbortController();
    model.historyExport = { action, controller };
    const options = {
      language: model.lang,
      params: historyParams(),
      format: action.slice('renewal-'.length),
      signal: controller.signal,
    };
    updateExportButtons();
    try {
      await api.download(options);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err.status === 401) return sessionEnded();
      notice(err instanceof TypeError ? t('error') : err.message, true);
    } finally {
      if (!controller.signal.aborted) {
        model.historyExport = null;
        updateExportButtons();
      }
    }
  }

  return {
    title: 'renewalLog',
    actions: historyExportButtons,
    filters: historyFilters,
    heads: ['farm', 'requestedBy', 'requestedAt', 'requestStatus', 'resolvedAt', 'rejectionReason'],
    cells: requestCells,
    list: api.list,
    farmChoices, historyParams, updateExportButtons, exportHistory,
  };
}
