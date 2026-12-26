import { copy, languages } from '../_client/messages.js';

const paths = {
  logo: 'M12 2C8.5 2 4 10 4 14a8 8 0 0 0 16 0C20 10 15.5 2 12 2ZM8 15l3-3 2 2 3-4',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20Z',
  lock: 'M5 10h14v11H5zM8 10V6a4 4 0 0 1 8 0v4m-4 5v2',
  logout: 'M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5',
  farm: 'M2 10 12 3l10 7m-18-1v12h16V9M9 21v-8h6v8M8 9h8',
  activity: 'M3 10a9 9 0 1 1 2 8M3 5v6h6m3-4v5l3 2',
  check: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0Zm5 0 3 3 5-6',
  pause: 'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0Zm7-3v6m4-6v6',
  date: 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4m-9 7h2m3 0h2M7 17h2',
  search: 'M3 10a7 7 0 1 1 14 0 7 7 0 1 1-14 0Zm12 5 6 6',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  refresh: 'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6m6 4a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  mail: 'M2 5h20v14H2zM2 6l10 7 10-7',
  send: 'M21 3 3 10l8 3 3 8zM11 13 21 3',
  plans: 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  edit: 'M15 5l4 4m-16 12 5-1L21 7l-4-4L4 16z',
};

export function createControls(model, editorURL) {
  const t = (key, params = {}) =>
    copy[key][{ ar: 0, en: 1, hi: 2 }[model.lang]].replace(/\{(\w+)\}/g, (_, k) => params[k]);
  const escape = (value) =>
    String(value ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const locale = () => ({ ar: 'ar-SA-u-ca-gregory-nu-latn', en: 'en-GB', hi: 'hi-IN' })[model.lang];
  const byId = (id) => document.getElementById(id);
  const icon = (name) =>
    name ? `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>` : '';
  const btn = (action, label, ico = '', style = '') =>
    `<button type="button" data-action="${action}" class="btn ${style}">${icon(ico)}${t(label)}</button>`;
  const editorLink = (action, label, ico, style, row) =>
    `<a href="${escape(editorURL(action, row))}" data-action="${action}" class="btn ${style}" aria-haspopup="dialog">${icon(ico)}${t(label)}</a>`;
  const iconBtn = (action, label, ico) =>
    `<button type="button" class="btn icon-only ghost" data-action="${action}" aria-label="${t(label)}" title="${t(label)}">${icon(ico)}</button>`;
  const options = (choices, value) =>
    choices
      .map(
        (key) => `<option value="${key}" ${value === key ? 'selected' : ''}>${languages[key] || t(key)}</option>`,
      )
      .join('');
  const langOptions = (value) => options(Object.keys(languages), value);
  const langPicker = () =>
    `<label class="adm-language">${icon('globe')}<select id="admin-language" aria-label="${t('language')}">${langOptions(model.lang)}</select></label>`;
  const brand = () =>
    `<div class="adm-brand"><span class="brandmark">${icon('logo')}</span><div><strong>${t('brand')}</strong><small>${t('console')}</small></div></div>`;
  const input = (name, label, attrs = '') =>
    `<div class="field"><label for="adm-${name}">${t(label)}</label><input id="adm-${name}" name="${name}" required ${attrs}></div>`;
  const username = (auth = false) =>
    input(
      'username',
      'username',
      `dir="ltr" autocapitalize="none" minlength="3" maxlength="40" autocomplete="${auth ? 'username' : 'off'}"`,
    );
  const password = (label, min = 12) =>
    input(
      'password',
      label,
      `type="password" dir="ltr" maxlength="200" minlength="${min}" autocomplete="new-password"`,
    );
  const errorBox = '<div class="form-error" role="alert"></div>';
  const submit = (label, style = 'primary') => `<button type="submit" class="btn ${style}">${t(label)}</button>`;
  function date(value, time = false) {
    if (!value) return '—';
    const day = new Date(value);
    if (Number.isNaN(day.getTime())) return '—';
    return new Intl.DateTimeFormat(locale(), {
      timeZone: 'Asia/Riyadh',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(time ? { hour: '2-digit', minute: '2-digit' } : {}),
    }).format(day);
  }
  const shift = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
  const badge = (key, tone) => `<span class="adm-badge ${tone}">${t(key)}</span>`;
  const requestDate = (value) => (value ? `<time datetime="${escape(value)}">${date(value, true)}</time>` : '—');
  function footer(label, style) {
    return errorBox + `<div class="form-foot">${btn('close', 'return')}${submit(label, style)}</div>`;
  }

  return {
    languages, t, escape, locale, byId, icon, btn, editorLink, iconBtn, options, langOptions, langPicker,
    brand, input, username, password, errorBox, submit, date, shift, badge, requestDate, footer,
  };
}
