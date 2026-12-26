export const planLimits = { day: 3650, month: 120, year: 10 };

export function createPlans(model, ui, api) {
  const { t, locale, escape, options, icon, badge, editorLink, btn, languages, input, footer, byId } = ui;
  // Keep a package's name and features together when a translation is missing.
  function localizedPlan(item) {
    const code = [model.lang, 'ar', 'en', 'hi'].find((key) => item.names[key]);
    return { code, name: item.names[code], features: item.features[code] };
  }
  const priceLabel = (item) =>
    item.price == null
      ? t('planContact')
      : new Intl.NumberFormat(locale(), { style: 'currency', currency: 'SAR' }).format(Number(item.price));
  const durationLabel = (item) =>
    new Intl.NumberFormat(locale(), { style: 'unit', unit: item.unit, unitDisplay: 'long' }).format(item.duration);
  const planTerms = (item) => `<bdi>${escape(priceLabel(item))}</bdi> · <bdi>${escape(durationLabel(item))}</bdi>`;
  const planLabel = (record) =>
    record.package ? `<bdi dir="auto">${escape(localizedPlan(record.package).name)}</bdi>` : t(record.plan);
  const planSummary = (record) =>
    planLabel(record) + (record.package ? `<small>${planTerms(record.package)}</small>` : '');
  function requestedPlanLabel(request) {
    if (request?.package) return `${t('requestedPackage')} · ${planLabel(request)}`;
    return request?.plan === 'monthly'
      ? t('requestedMonthly')
      : request?.plan === 'annual'
        ? t('requestedAnnual')
        : '';
  }
  function planOptions(selected, items, filter = false) {
    const catalog = items
      ?.map(
        (item) =>
          `<option value="${escape(item.id)}" dir="auto" ${item.id === selected ? 'selected' : ''}>${escape(localizedPlan(item).name)}${!item.active && filter ? ' · ' + t('suspended') : ''}</option>`,
      )
      .join('');
    return (
      options(['unlimited', 'trial'], selected) +
      (catalog ?? options(['monthly', 'annual'], selected)) +
      options(['custom'], selected)
    );
  }
  const planFeatures = (list) =>
    `<ul class="adm-plan-features">${list
      .map((line) => `<li>${icon('check')}<bdi dir="auto">${escape(line)}</bdi></li>`)
      .join('')}</ul>`;
  function planCard(item) {
    const { name, code, features } = localizedPlan(item);
    const more =
      features.length > 4
        ? `<details><summary>${t('planMore')}</summary>${planFeatures(features.slice(4))}</details>`
        : '';
    return `<article data-plan-id="${escape(item.id)}" class="adm-plan-card">
      <div class="adm-row plan-heading">
        <h2 lang="${code}"><bdi dir="auto">${escape(name)}</bdi></h2>
        ${item.active ? badge('enabled', 'green') : badge('suspended', 'red')}
      </div>
      <div class="plan-cost">
        <strong class="${item.price == null ? 'unpriced' : ''}"><bdi>${escape(priceLabel(item))}</bdi></strong>
        <span>${icon('date')}${escape(durationLabel(item))}</span>
      </div>
      <div lang="${code}">${planFeatures(features.slice(0, 4))}</div>
      ${more}
      <div class="actions">
        ${editorLink('edit-plan', 'editPlan', 'edit', 'small', item)}
        ${btn('plan-status', item.active ? 'disablePlan' : 'enablePlan', item.active ? 'pause' : 'check', item.active ? 'small danger' : 'small primary')}
      </div>
    </article>`;
  }
  function planEditor(item) {
    const textFields = Object.keys(languages)
      .map(
        (code) => `
      <div id="plan-text-${code}" data-plan-fields="${code}">
        <div class="field">
          <label for="adm-name-${code}">${t('planName')} · ${languages[code]}</label>
          <input id="adm-name-${code}" name="name-${code}" lang="${code}" dir="auto" maxlength="80" value="${escape(item?.names[code])}" autocomplete="off">
        </div>
        <div class="field">
          <label for="adm-features-${code}">${t('planFeatures')} · ${languages[code]}</label>
          <textarea id="adm-features-${code}" name="features-${code}" lang="${code}" dir="${code === 'ar' ? 'rtl' : 'ltr'}" rows="4" aria-describedby="plan-features-hint">${escape(item?.features[code]?.join('\n'))}</textarea>
        </div>
      </div>`,
      )
      .join('');
    return `<form id="plan-form">
      <fieldset>
        <div class="plan-languages" role="group" aria-label="${t('language')}">${Object.keys(languages)
          .map(
            (code) =>
              `<button type="button" lang="${code}" data-action="plan-language" data-plan-lang="${code}" aria-controls="plan-text-${code}">${languages[code]}</button>`,
          )
          .join('')}</div>
        <p class="caption">${t('planLocales')}</p>
        ${textFields}
        <p id="plan-features-hint" class="caption">${t('planFeaturesHint')}</p>
      </fieldset>
      <div class="plan-rates">
        ${input('price', 'planPrice', `type="number" step="0.01" min="0" max="99999999.99" inputmode="decimal" dir="ltr" placeholder="0.00" value="${escape(item?.price)}"`)}
        ${input('duration', 'planDuration', `type="number" min="1" max="${planLimits[item?.unit ?? 'month']}" inputmode="numeric" dir="ltr" value="${escape(item?.duration ?? 1)}"`)}
        <div class="field"><label for="adm-unit">${t('planUnit')}</label>
          <select id="adm-unit" name="unit">${options(Object.keys(planLimits), item?.unit ?? 'month')}</select>
        </div>
      </div>
      <label class="plan-visibility"><input type="checkbox" name="active" ${item?.active === false ? '' : 'checked'}>${t('planVisible')}</label>
      ${item ? `<p class="caption">${t('planChanges')}</p>` : ''}
      ${footer('savePlan')}
    </form>`;
  }
  function planLanguage(form, code) {
    for (const field of form.querySelectorAll('[data-plan-fields]'))
      field.hidden = field.dataset.planFields !== code;
    for (const button of form.querySelectorAll('[data-plan-lang]'))
      button.setAttribute('aria-pressed', button.dataset.planLang === code);
  }
  function planValues(form) {
    const fields = form.elements;
    const names = {},
      features = {};
    const invalid = (field, code, key) => {
      planLanguage(form, code);
      fields[field + '-' + code].focus();
      throw Error(t(key));
    };
    for (const code of Object.keys(languages)) {
      names[code] = fields['name-' + code].value.trim();
      features[code] = fields['features-' + code].value
        .split('\n')
        .map((value) => value.trim())
        .filter(Boolean);
      if (!!names[code] !== !!features[code].length)
        invalid(names[code] ? 'features' : 'name', code, 'planIncomplete');
      if (features[code].length > 20 || features[code].some((feature) => feature.length > 200))
        invalid('features', code, 'planFeaturesHint');
    }
    if (!Object.values(names).some(Boolean)) invalid('name', model.lang, 'planLocales');
    return {
      names,
      features,
      price: Number(fields.price.value).toFixed(2),
      unit: fields.unit.value,
      duration: Number(fields.duration.value),
      active: fields.active.checked,
    };
  }

  function dialog(action, row) {
    let title, content;
    if (action === 'add-plan' || action === 'edit-plan') {
      title = row ? 'editPlan' : 'addPlan';
      content = planEditor(row);
    } else if (action === 'plan-status') {
      title = row.active ? 'disablePlan' : 'enablePlan';
      content = `<form id="plan-status-form">
        <div class="adm-record"><div>
          <strong><bdi dir="auto">${escape(localizedPlan(row).name)}</bdi></strong>
          <small>${planTerms(row)}</small>
        </div></div>
        <p>${t(row.active ? 'disablePlanHint' : 'enablePlanHint')}</p>
        ${footer(title, row.active ? 'danger' : 'primary')}
      </form>`;
    }
    return { title, content };
  }

  async function submitPlan(form, { closeDialog, planChoices, dateFields, refreshList, notice }) {
    const row = form.record;
    const current = row ? { id: row.id, version: row.version } : {};
    const { plan: saved } =
      form.id === 'plan-status-form'
        ? await api.setStatus({ ...current, active: !row.active })
        : await api.save({ ...current, ...planValues(form) });
    if (!form.isConnected) return;
    closeDialog();
    const replace = (items) => items.map((item) => (item.id === saved.id ? saved : item));
    const parent = byId('adm-plan')?.form;
    if (parent) {
      // Update just the edited plan. planChoices keeps a pending request's
      // snapshot, and dateFields retains the current subscription's terms.
      const renewing = parent.dataset.renew === 'yes';
      parent.catalog = replace(parent.catalog);
      planChoices(parent, renewing, saved.id);
      dateFields(parent, renewing ? 'renew' : 'start');
      parent.elements.plan.focus();
    }
    refreshList({ ...model.data, plans: row ? replace(model.data.plans) : [...model.data.plans, saved] });
    byId('adm-results')
      .querySelector(`[data-plan-id="${CSS.escape(saved.id)}"] [data-action="edit-plan"]`)
      ?.focus();
    notice(t('saved'));
  }

  function render() {
    byId('adm-results').innerHTML = model.data.plans.map(planCard).join('');
  }

  return {
    title: 'planTitle',
    actions: () => editorLink('add-plan', 'addPlan', 'plus', 'primary'),
    filters: () => `<p class="plan-hint">${t('planHint')}</p>`,
    localizedPlan, priceLabel, durationLabel, planTerms, planLabel, planSummary,
    requestedPlanLabel, planOptions, planFeatures, planLanguage, dialog, submitPlan, render,
  };
}
