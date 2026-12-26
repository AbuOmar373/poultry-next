export function createHistory(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;
  const { btn, pill, toast } = ui.widgets;
  const { E, I } = ui.format;
  const { subscriptionDate, planSnapshot } = ui.plans;
  const { endSession } = ui.session;
  const { owner } = ui.permissions;

  function renewalStatuses() {
    return { pending: tr('قيد المراجعة'), approved: tr('مقبول'), declined: tr('مرفوض') };
  }
  function renewalLogRows() {
    if (model.renewalLog?.invalid)
      return `<p class="history-empty renewal-invalid" role="alert">${model.renewalLog.invalid === 'order' ? tr('يجب ألا يسبق تاريخ النهاية تاريخ البداية.') : tr('اختر تاريخًا صالحًا بين عامي 2000 و2099.')}</p>`;
    if (model.renewalLog?.error)
      return `<div class="history-empty" role="alert">${tr('تعذّر تحميل سجل الطلبات.')} ${btn(tr('إعادة المحاولة'), 'history-retry', '', 'small', 'refresh')}</div>`;
    if (!model.renewalLog?.result) return `<p class="history-empty" role="status">${tr('جارٍ تحميل سجل الطلبات…')}</p>`;
    const { rows, total, page: current, pageSize } = model.renewalLog.result;
    if (!total)
      return `<p class="history-empty" role="status">${model.renewalLog.filters.size ? tr('لا توجد طلبات تجديد تطابق التصفية.') : tr('لا توجد طلبات تجديد حتى الآن.')}</p>`;
    const statuses = renewalStatuses();
    const columns = [tr('تاريخ الطلب'), tr('مقدّم الطلب'), tr('حالة الطلب'), tr('تاريخ القرار'), tr('سبب الرفض')];
    const stamp = (value) =>
      value ? `<time datetime="${E(value)}">${E(subscriptionDate(value, true))}</time>` : '—';
    const records = rows
      .map((row) => {
        const cells = [
          stamp(row.requestedAt) + (row.plan ? `<div class="caption">${planSnapshot(row)}</div>` : ''),
          `<bdi class="mono">${E(row.requestedBy)}</bdi>`,
          pill(
            statuses[row.status],
            row.status === 'pending' ? 'open' : row.status === 'approved' ? 'closed' : 'declined',
          ),
          stamp(row.resolvedAt),
          row.reason ? `<div class="history-reason" dir="auto">${E(row.reason)}</div>` : '—',
        ];
        return `<tr data-request-id="${row.id}" data-status="${E(row.status)}">
        ${cells.map((value, index) => `<td data-label="${E(columns[index])}"><div>${value}</div></td>`).join('')}
      </tr>`;
      })
      .join('');
    const pages = Math.ceil(total / pageSize);
    const first = (current - 1) * pageSize + 1;
    return `<div class="table-wrap"><table aria-labelledby="renewal-log-title">
      <thead><tr>${columns.map((label) => `<th scope="col">${E(label)}</th>`).join('')}</tr></thead>
      <tbody>${records}</tbody>
    </table></div>
    <div class="history-footer">
      <span role="status">${tr('عرض {first}–{last} من {total}', { first, last: first + rows.length - 1, total })}</span>
      ${
        pages > 1
          ? `<div class="actions">
        <button type="button" class="btn small" data-action="history-prev" ${current === 1 ? 'disabled' : ''}>${tr('السابق')}</button>
        <span>${tr('صفحة {current} من {total}', { current, total: pages })}</span>
        <button type="button" class="btn small" data-action="history-next" ${current === pages ? 'disabled' : ''}>${tr('التالي')}</button>
      </div>`
          : ''
      }
    </div>`;
  }
  function renewalLogPanel() {
    const filters = { '': tr('جميع الحالات'), ...renewalStatuses() };
    const selected = (key) => model.renewalLog?.filters.get(key) ?? '';
    const exportButton = (
      format,
      label,
    ) => `<button type="button" class="btn" data-action="renewal-${format}" disabled>
      ${I('download')}<span>${label}</span><span role="status">${tr('جارٍ التصدير…')}</span></button>`;
    const dateField = (key, label) => `<div class="field"><label for="renewal-${key}">${label}</label>
      <input id="renewal-${key}" type="date" min="2000-01-01" max="2099-12-31" value="${E(selected(key))}"></div>`;
    return `<section id="owner-renewal-history" class="panel" aria-labelledby="renewal-log-title">
      <div class="panel-header">
        <div><h2 id="renewal-log-title">${tr('سجل طلبات التجديد')}</h2>
          <p>${tr('الأحدث أولًا · بتوقيت الرياض')}</p></div>
        <div class="actions renewal-exports">
          ${exportButton('xlsx', tr('تصدير Excel'))}
          ${exportButton('pdf', tr('تصدير PDF'))}
        </div>
      </div>
      <div class="renewal-filters">
        <div class="field"><label for="renewal-status">${tr('حالة الطلب')}</label>
        <select id="renewal-status">
          ${Object.entries(filters)
            .map(
              ([key, label]) =>
                `<option value="${key}" ${selected('status') === key ? 'selected' : ''}>${E(label)}</option>`,
            )
            .join('')}
        </select></div>
        ${dateField('from', tr('تاريخ الطلب من'))}
        ${dateField('to', tr('تاريخ الطلب حتى'))}
        ${btn(tr('مسح عوامل التصفية'), 'history-clear', '', 'ghost small')}
      </div>
      <div id="renewal-rows" tabindex="-1">${renewalLogRows()}</div>
    </section>`;
  }
  function updateRenewalControls() {
    const panel = document.getElementById('owner-renewal-history');
    if (!panel) return;
    panel.querySelector('[data-action="history-clear"]').hidden =
      !model.renewalLog?.filters.size && !model.renewalLog?.invalid;
    for (const button of panel.querySelectorAll('.renewal-exports button')) {
      button.disabled = !!model.renewalExport || !model.renewalLog?.result?.total;
      button.setAttribute('aria-busy', String(button.dataset.action === model.renewalExport?.action));
    }
  }
  async function exportRenewalLog(action) {
    if (model.renewalExport || !model.renewalLog?.result?.total) return;
    const controller = new AbortController();
    model.renewalExport = { action, controller };
    const options = {
      admin: false,
      tenant: model.user.tenant,
      language: model.language,
      params: model.renewalLog.filters,
      format: action.slice('renewal-'.length),
      signal: controller.signal,
    };
    updateRenewalControls();
    try {
      await ui.subscriptions.download(options);

    } catch (err) {
      if (controller.signal.aborted) return;
      if (err.status === 401) endSession();
      toast(err instanceof TypeError ? tr('تعذر الاتصال') : err.message, true);
    } finally {
      if (!controller.signal.aborted) {
        model.renewalExport = null;
        updateRenewalControls();
      }
    }
  }
  async function loadRenewalLog(number = 1, turnPage = false) {
    if (!owner() || model.page !== 'subscription') return;
    const filters = new URLSearchParams();
    const view = { filters, number, version: model.state.subscription.version };
    for (const key of ['status', 'from', 'to']) {
      const input = document.getElementById('renewal-' + key);
      if (input.value) filters.set(key, input.value);
      if (!input.validity.valid) view.invalid = 'date';
    }
    if (!view.invalid && filters.has('from') && filters.has('to') && filters.get('from') > filters.get('to'))
      view.invalid = 'order';
    model.renewalLog = view;
    updateRenewalControls();
    const previous = document.getElementById('renewal-rows');
    previous.innerHTML = renewalLogRows();
    if (view.invalid) return;
    try {
      const params = new URLSearchParams(filters);
      params.set('page', String(number));
      view.result = await ui.subscriptions.history(params);
      view.number = view.result.page;
    } catch {
      view.error = true;
    }
    // A newer filter, decision, or session invalidates this response.
    if (model.renewalLog !== view) return;
    const target = document.getElementById('renewal-rows');
    if (!target) return;
    target.innerHTML = renewalLogRows();
    updateRenewalControls();
    if (turnPage) {
      target.focus({ preventScroll: true });
      document.getElementById('owner-renewal-history').scrollIntoView({ block: 'start' });
    }
  }

  return { loadRenewalLog, updateRenewalControls, renewalLogPanel, exportRenewalLog };
}
