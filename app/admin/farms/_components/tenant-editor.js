export function createTenantEditor(root, model, ui, plans, farms, api) {
  const { t, shift, escape, date, btn, input, footer, username, password, langOptions, byId } = ui;
  const { planOptions, planTerms, planFeatures, requestedPlanLabel, localizedPlan } = plans;
  const { pending } = farms;

  // Term dates are inclusive at the farm service's calendar boundary.
  function termEnd(start, selected, item) {
    if (!start) return '';
    if (item?.unit === 'day') return shift(start, item.duration - 1);
    const months = item
      ? item.duration * (item.unit === 'year' ? 12 : 1)
      : { trial: 3, monthly: 1, annual: 12 }[selected];
    if (!months) return '';
    const anchor = new Date(start);
    const next = new Date(start);
    next.setUTCDate(1);
    next.setUTCMonth(anchor.getUTCMonth() + months);
    const last = new Date(next);
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    next.setUTCDate(Math.min(anchor.getUTCDate() - 1, last.getUTCDate()));
    return next.toISOString().slice(0, 10);
  }
  function subscriptionFields(row) {
    return `<div class="adm-grid">
      <div class="field"><label for="adm-plan">${t('plan')}</label>
        <select id="adm-plan" name="plan" required></select>
      </div>
      ${input('start', 'start', `type="date" min="2000-01-01" max="2099-12-31" value="${escape(row?.start)}"`)}
      ${input('end', 'end', `type="date" max="2099-12-31" value="${escape(row?.end)}"`)}
    </div>
    <div data-dates id="adm-plan-help">
      ${row ? '' : `<p class="callout" data-trial>${t('trialHint')}</p>`}
      <p class="plan-selected" aria-live="polite" hidden></p>
      <p class="caption">${t('dates')}</p>
    </div>
    <div class="callout warning" data-block hidden>${t('datesBlock')}</div>`;
  }
  // Keep the terms visible when this editor opened. Live updates refresh the
  // catalog behind it without silently changing which version gets submitted.
  function planChoices(form, renewing = false, preferred) {
    const row = form.record;
    const request = renewing && pending(row) ? row.renewal : null;
    const selected = preferred || request?.plan || row?.plan || 'trial';
    let items = form.catalog?.filter((item) => item.active);
    const snapshot = request?.package;
    if (snapshot) items = [snapshot, ...items.filter((item) => item.id !== snapshot.id)];
    form.choices = items;
    const select = form.elements.plan;
    select.innerHTML = planOptions(selected, items);
    select.value = selected;
    if (!select.value) {
      const missing = document.createElement('option');
      const existing = !renewing && row?.plan === selected && row.start === form.elements.start.value;
      missing.value = existing ? selected : '';
      missing.textContent = existing ? (row.package ? localizedPlan(row.package).name : t(selected)) : t('planChoose');
      missing.disabled = true;
      select.add(missing, 0);
      select.selectedIndex = 0;
    }
  }
  // Both the editor and its preview must show the same subscription terms.
  // The live catalog can differ from the saved package or renewal request.
  function planSelection(form) {
    const { start, plan } = form.elements;
    const item = form.choices?.find((entry) => entry.id === plan.value);
    const renewing = form.dataset.renew === 'yes';
    const row = form.record;
    const original = !renewing && row?.plan === plan.value && row.start === start.value;
    return { item, renewing, original, shown: original ? row.package : item };
  }
  function dateFields(form, source) {
    const { start, end, plan } = form.elements;
    const { item, renewing, original, shown } = planSelection(form);
    const missing = plan.selectedOptions[0]?.disabled;
    const cleared = !plan.value && !missing;
    const dated = !cleared && plan.value !== 'unlimited';
    const selected = form.querySelector('.plan-selected');
    const row = form.record;
    selected.hidden = !shown && !missing;
    selected.innerHTML = missing ? t('planUnavailable') : shown ? planTerms(shown) : '';
    if (item) plan.selectedOptions[0].textContent = shown ? localizedPlan(shown).name : t(plan.value);
    start.readOnly = !!missing || !!(renewing && item);
    end.readOnly = !!missing || !!item;
    for (const field of [start, end]) {
      field.disabled = !dated;
      field.closest('.field').hidden = !dated;
    }
    form.querySelector('[data-dates]').hidden = !dated;
    if (dated) plan.setAttribute('aria-describedby', 'adm-plan-help');
    else plan.removeAttribute('aria-describedby');
    if (!form.record) form.querySelector('[data-trial]').hidden = plan.value !== 'trial';
    // Keep renewal mode and the requested terms until another plan is chosen.
    if (cleared) {
      end.value = '';
      form.querySelector('[data-block]').hidden = true;
      return;
    }
    if (dated && source === 'plan' && !start.value) start.value = model.data.today;
    if (!dated && form.dataset.renew === 'yes') {
      delete form.dataset.renew;
      planChoices(form);
      plan.value = 'unlimited';
      form.querySelector('[data-renewal]').hidden = true;
      form.querySelector('button[type=submit]').textContent = t(form.record.cancelled ? 'restore' : 'save');
    }
    if (missing) return;
    if (source === 'renew' || (source === 'plan' && form.dataset.renew === 'yes')) {
      const extending = !row.cancelled && row.end >= model.data.today;
      start.value = extending ? row.start : model.data.today;
      const base = extending ? shift(row.end, 1) : model.data.today;
      const length = Date.parse(row.end) - Date.parse(row.start);
      end.value = plan.value === 'custom' ? shift(base, length / 86400000) : termEnd(base, plan.value, item);
    } else if (original && item) {
      end.value = row.end;
    } else if (dated && (source === 'plan' || source === 'start') && plan.value !== 'custom') {
      end.value = termEnd(start.value, plan.value, item);
    }
    end.min = start.value;
    form.querySelector('[data-block]').hidden =
      !dated || !start.value || !end.value || (start.value <= model.data.today && end.value >= model.data.today);
  }
  function reasonField(action) {
    const id = 'adm-' + action + '-reason';
    const limit = 500;
    return `<div class="field adm-reason">
      <label for="${id}">${t('declineReason')}</label>
      <textarea id="${id}" name="reason" dir="auto" rows="4" maxlength="${limit}" aria-describedby="${id}-help"></textarea>
      <div class="adm-row caption" id="${id}-help">
        <span>${t('reasonHint')}</span><bdi dir="ltr"><span data-reason-count>0</span> / ${limit}</bdi>
      </div>
    </div>`;
  }
  function requestPanel(row) {
    if (row.renewal?.status === 'declined' && row.renewal.reason) {
      return `<div class="callout error adm-decline-reason">
        <strong>${t('lastDeclineReason')}</strong> · <bdi>${date(row.renewal.resolvedAt, true)}</bdi>
        <p dir="auto">${escape(row.renewal.reason)}</p>
      </div>`;
    }
    if (!pending(row)) return '';
    return `<div class="adm-request">
      <strong>${requestedPlanLabel(row.renewal) || t('renewal-request')}</strong>
      ${row.renewal.package ? `<div>${planTerms(row.renewal.package)}</div>${planFeatures(localizedPlan(row.renewal.package).features)}` : ''}
      <div>${t('actor')} <bdi class="mono">${escape(row.renewal.requestedBy)}</bdi> ·
        <bdi>${date(row.renewal.requestedAt, true)}</bdi> · ${t('riyadh')}</div>
      <p>${t(row.renewal.package ? 'planLocked' : 'requestHint')}</p>
      <div class="actions">
        ${btn('renew', 'renew', 'refresh', 'small primary')}
        ${btn('decline', 'decline', '', 'small danger')}
      </div>
    </div>`;
  }

  function dialog(action, row) {
    let title, content;
    if (action === 'create') {
      title = 'create';
      content = `<form id="tenant-form">
        <fieldset><legend>${t('farm')}</legend>
          <div class="adm-grid">
            ${input('farmName', 'farmName', 'autocomplete="organization" maxlength="160" dir="auto"')}
            ${input('tenant', 'tenant', 'dir="ltr" autocapitalize="none" autocomplete="off" minlength="3" maxlength="40" aria-describedby="adm-tenant-help"')}
          </div>
          <p id="adm-tenant-help" class="caption">${t('tenantHelp')}</p>
        </fieldset>
        <fieldset><legend>${t('account')}</legend>
          <div class="adm-grid">
            ${input('name', 'ownerName', 'dir="auto" maxlength="80" autocomplete="off"')}
            ${username()}
            ${input('email', 'ownerEmail', 'type="email" dir="ltr" autocomplete="off" autocapitalize="none" maxlength="254" spellcheck="false" aria-describedby="adm-email-help"')}
            ${password('ownerPassword', 10)}
            <div class="field"><label for="adm-owner-language">${t('ownerLanguage')}</label>
              <select id="adm-owner-language" name="language">${langOptions(model.lang)}</select>
            </div>
          </div>
          <p id="adm-email-help" class="caption">${t('ownerEmailHelp')}</p>
        </fieldset>
        <fieldset><legend>${t('subscription')}</legend>${subscriptionFields()}</fieldset>
        ${footer('create')}
      </form>`;
    } else if (action === 'status') {
      title = row.active ? 'suspendFarm' : 'activateFarm';
      content = `<form id="status-form">
        <p>${t(row.active ? 'suspendHint' : 'activateHint')}</p>
        ${!row.active && row.subscriptionStatus !== 'active' ? `<div class="callout warning">${t('blocked')}</div>` : ''}
        ${footer(title, row.active ? 'danger' : 'primary')}
      </form>`;
    } else {
      title = pending(row) ? 'review' : 'manage';
      content = `<form id="subscription-form">
        ${requestPanel(row)}
        ${row.active ? '' : `<div class="callout warning">${t('suspendedHint')}</div>`}
        ${subscriptionFields(row)}
        <div class="callout" data-renewal hidden>${t('renewalHint')}</div>
        <div class="actions adm-terms">
          ${row.end && !pending(row) ? btn('renew', 'renew', 'refresh', 'small') : ''}
          ${row.cancelled ? '' : btn('cancel', 'cancel', '', 'small danger')}
        </div>
        ${footer(row.cancelled ? 'restore' : 'save')}
      </form>
      ${
        pending(row)
          ? `<form id="decline-form" hidden>
        <div class="callout warning">${t('declineHint')}</div>
        ${reasonField('decline')}
        ${footer('decline', 'danger')}
      </form>`
          : ''
      }
      <form id="cancel-form" hidden>
        <div class="callout warning">${t('cancelHint')} ${pending(row) ? t('cancelPending') : ''}</div>
        ${pending(row) ? reasonField('cancel') : ''}
        ${footer('cancel', 'danger')}
      </form>`;
    }
    return { title, content };
  }

  async function save(form, raw, { closeDialog, closeEditorRoute, reload, notice }) {
    const row = form.record;
    if (form.elements.plan) {
      raw.plan = form.elements.plan.value;
      const item = form.choices?.find((entry) => entry.id === raw.plan);
      const renew = form.dataset.renew === 'yes';
      if (!raw.plan) throw Error(t('planChoose'));
      if (item && (renew || row?.plan !== raw.plan || row?.start !== raw.start || row?.end !== raw.end)) {
        raw.planVersion = item.version;
        if (renew && pending(row) && row.renewal.package?.id === item.id) raw.requestId = row.renewal.id;
      }
    }
    if (raw.plan === 'unlimited') raw.start = raw.end = '';
    else if (raw.plan && raw.start > raw.end) throw Error(t('invalid'));
    let partial = false;
    if (form.id === 'tenant-form') {
      raw.tenant = raw.tenant.trim().toLowerCase();
      partial = (await api.create(raw)).partial;
      model.query = model.status = model.plan = '';
      model.page = 0;
    } else {
      const current = { tenant: row.tenant, version: row.version };
      if (form.id === 'status-form') await api.setStatus({ ...current, active: !row.active });
      if (form.id === 'decline-form')
        await api.decline({ ...current, requestId: row.renewal.id, reason: raw.reason.trim() });
      if (form.id === 'cancel-form')
        await api.subscription({
          ...current,
          cancelled: true,
          plan: row.plan,
          start: row.start,
          end: row.end,
          reason: raw.reason?.trim(),
        });
      if (form.id === 'subscription-form') {
        const renew = form.dataset.renew === 'yes' && raw.plan !== 'unlimited';
        if (!renew && !row.cancelled && raw.plan === row.plan && raw.start === row.start && raw.end === row.end) {
          if (pending(row)) throw Error(t('requestHint'));
          return closeDialog();
        }
        await api.subscription({ ...current, ...raw, cancelled: false, renew });
      }
    }
    byId('adm-dialog').close();
    closeEditorRoute(byId('adm-dialog'));
    // A successful write must never be sent twice when the subsequent GET fails.
    root.innerHTML = `<div class="loading">${t('loading')}</div>`;
    await reload();
    notice(t(partial ? 'partial' : form.id === 'tenant-form' ? 'created' : 'saved'));
  }

  return { dialog, planChoices, planSelection, dateFields, save };
}
