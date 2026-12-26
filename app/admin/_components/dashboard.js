export function createDashboard(root, model, ui, views, { syncFilters, sessionEnded }) {
  const { t, brand, icon, langPicker, escape, iconBtn, date, btn, byId } = ui;
  const { historyParams, updateExportButtons } = views['renewal-history'];
  const size = 12;

  function dashboard(smtpDraft) {
    clearTimeout(model.emailSearchTimer);
    model.emailRows = [];
    model.historyRequest?.abort();
    const tabs = {
      farms: 'farm',
      plans: 'plans',
      'renewal-history': 'date',
      activity: 'activity',
      smtp: 'mail',
      'email-log': 'send',
    };
    const { title, actions, filters } = views[model.view];
    document.title = t(title) + ' · ' + t('brand');
    root.innerHTML = `
      <header class="adm-header"><div class="adm-wrap">
        ${brand()}
        <nav aria-label="${t('console')}">${Object.entries(tabs)
          .map(
            ([key, ico]) =>
              `<a href="/admin/${key}" data-action="${key}" ${model.view === key ? 'aria-current="page"' : ''}>${icon(ico)}${t(key)}</a>`,
          )
          .join('')}</nav>
        <div class="adm-tools">${langPicker()}<span class="adm-user" dir="ltr">${escape(model.admin.username)}</span>${iconBtn('password', 'changePassword', 'lock')}${iconBtn('logout', 'logout', 'logout')}</div>
      </div></header>
      <main class="adm-wrap">
        <div id="admin-${model.view}">
        <div class="adm-row adm-title">
          <div><h1>${t(title)}</h1><p><span id="adm-today">${date(model.data.today)}</span> · ${t('riyadh')}</p></div>
          <div class="actions">${btn('refresh', 'refresh', 'refresh')}${actions?.() ?? ''}</div>
        </div>
        ${filters?.() ?? ''}
        <section id="adm-results" aria-label="${t(model.view)}"></section>
        </div>
        <footer>${btn('password', 'changePassword', 'lock', 'small ghost')}</footer>
      </main>
      <dialog id="adm-dialog" class="dialog" aria-labelledby="adm-dialog-heading"></dialog>`;
    if (model.view === 'smtp') return views.smtp.render(smtpDraft);
    renderList();
  }

  // A later filter, tab switch or live event supersedes an in-flight page.
  // Keep the controls mounted while fetching to preserve keyboard focus.
  async function loadHistory(live = false) {
    model.emailRefreshPending = false;
    clearTimeout(model.emailSearchTimer);
    model.historyRequest?.abort();
    model.historyRequest = new AbortController();
    const { signal } = model.historyRequest;
    const target = byId('adm-results');
    const email = model.view === 'email-log';
    const filter = email ? model.emailFilter : model.historyFilter;
    const params = historyParams(filter);
    const filters = params.size > 0;
    const { from, to } = filter;
    const invalidDate = !email && (!byId('renewal-from').validity.valid || !byId('renewal-to').validity.valid);
    root.querySelector('[data-action=clear]').hidden = !filters && !invalidDate;
    model.canExport = false;
    updateExportButtons();
    if (invalidDate || (from && to && from > to)) {
      target.removeAttribute('aria-busy');
      target.innerHTML = `<div class="adm-empty renewal-invalid" role="alert">${t(invalidDate ? 'invalidDate' : 'invalidPeriod')}</div>`;
      return;
    }
    params.set('page', String(filter.page));
    if (!live) target.innerHTML = `<div class="adm-empty" role="status">${t('loading')}</div>`;
    target.setAttribute('aria-busy', 'true');
    try {
      const section = views[model.view];
      const result = await section.list(params, signal);
      if (signal.aborted || !target.isConnected) return;
      if (filter.page !== result.page) {
        filter.page = result.page;
        syncFilters();
      }
      if (email) model.emailRows = result.rows;
      if (!result.rows.length) {
        const empty = email
          ? filters
            ? 'noEmailsMatch'
            : 'noEmails'
          : filters
            ? 'noRequestsMatch'
            : 'noRequests';
        target.innerHTML = `<div class="adm-empty" role="status">${icon(email ? 'mail' : 'date')}<p>${t(empty)}</p></div>`;
        return;
      }
      const focused = document.activeElement?.closest('#adm-results button');
      const emailId = focused?.closest('tr')?.dataset.emailId;
      const farms = !email && new Map(model.data.tenants.map((row) => [row.tenant, row]));
      renderTable(
        section.heads,
        result.rows,
        (row) => section.cells(row, farms),
        (result.page - 1) * result.pageSize,
        result.total,
        result.pageSize,
      );
      if (!email) {
        model.canExport = true;
        updateExportButtons();
      }
      if (focused) {
        const scope = emailId ? `tr[data-email-id="${CSS.escape(emailId)}"] ` : '';
        const button = target.querySelector(`${scope}[data-action="${focused.dataset.action}"]:enabled`);
        (button ?? byId(email ? 'email-status' : 'renewal-status')).focus({ preventScroll: true });
      }
    } catch (error) {
      if (signal.aborted || !target.isConnected) return;
      if (error.status === 401) return sessionEnded();
      const retry = `<p role="alert">${escape(error.message)}</p>${btn('retry-history', 'retry', 'refresh')}`;
      if (live && target.querySelector('table')) {
        target.querySelector('.adm-history-error')?.remove();
        target.insertAdjacentHTML('afterbegin', `<div class="adm-row adm-history-error">${retry}</div>`);
      } else target.innerHTML = `<div class="adm-empty">${retry}</div>`;
    } finally {
      if (!signal.aborted) {
        target.removeAttribute('aria-busy');
        if (email && model.emailRefreshPending) loadHistory(true);
      }
    }
  }

  function renderList() {
    const section = views[model.view];
    if (section.list) return loadHistory();
    if (section.render) return section.render();
    const { rows: list, heads, cells, image, empty } = section.table();
    const target = byId('adm-results');
    const last = Math.max(0, Math.ceil(list.length / size) - 1);
    if (model.page > last) {
      model.page = last;
      syncFilters();
    }
    if (!list.length) {
      target.innerHTML = `<div class="adm-empty">${icon(image)}<p>${t(empty)}</p></div>`;
      return;
    }
    const from = model.page * size,
      to = Math.min(list.length, from + size);
    renderTable(heads, list.slice(from, to), cells, from, list.length, size);
  }

  function renderTable(heads, rows, cells, from, total, limit) {
    const target = byId('adm-results');
    const to = from + rows.length;
    const history = model.view === 'renewal-history' || model.view === 'email-log';
    const rowAttrs = (row) => {
      if (model.view === 'email-log')
        return `data-email-id="${escape(row.id)}" data-type="${escape(row.type)}" data-status="${escape(row.status)}"`;
      return `data-tenant="${escape(row.tenant)}" ${history ? `data-request-id="${escape(row.id)}" data-status="${escape(row.status)}"` : ''}`;
    };
    target.innerHTML = `
      <table><thead><tr>${heads.map((key) => `<th scope="col">${t(key)}</th>`).join('')}</tr></thead>
        <tbody>${rows
          .map(
            (row) => `
          <tr ${rowAttrs(row)}>${cells(row)
            .map((value, i) => `<td data-heading="${t(heads[i])}"><div>${value}</div></td>`)
            .join('')}</tr>`,
          )
          .join('')}
        </tbody>
      </table>
      <div class="adm-row adm-pages">
        <span role="status">${t('results', { from: from + 1, to, total })}${history && total > limit ? ' · ' + t('historyPage', { page: from / limit + 1, pages: Math.ceil(total / limit) }) : ''}</span>
        ${total > limit ? `<div class="actions">${btn('prev', 'prev', '', 'small')}${btn('next', 'next', '', 'small')}</div>` : ''}
      </div>`;
    if (total > limit) {
      target.querySelector('[data-action=prev]').disabled = from === 0;
      target.querySelector('[data-action=next]').disabled = to === total;
    }
  }

  return { dashboard, renderList, loadHistory };
}
