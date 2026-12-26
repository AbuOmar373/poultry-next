export function createSmtp(ui, api) {
  const { byId, t, btn, badge, escape, icon } = ui;

  async function loadSmtp() {
    const target = byId('adm-results');
    if (!byId('smtp-form')) target.innerHTML = `<div class="adm-empty" role="status">${t('loading')}</div>`;
    try {
      const { settings } = await api.settings();
      if (target.isConnected) showSmtp(settings);
    } catch (error) {
      if (error.status === 401 || byId('smtp-form')) throw error;
      target.innerHTML = `<div class="adm-empty"><p role="alert">${escape(error.message)}</p>${btn('refresh', 'retry', 'refresh')}</div>`;
    }
  }

  function showSmtp(settings, draft) {
    const field = (name, label, attrs = '') => `<div class="field">
      <label for="smtp-${name}">${t(label)}</label>
      <input id="smtp-${name}" name="${name}" dir="ltr" spellcheck="false" autocapitalize="none" ${attrs}>
    </div>`;
    byId('adm-results').innerHTML = `
      <form id="smtp-form" class="smtp-panel" autocomplete="off" aria-labelledby="smtp-heading">
        <h2 id="smtp-heading">${icon('mail')}${t('smtpServer')}</h2>
        <div class="smtp-connection">
          ${field('host', 'smtpHost', 'required maxlength="253" placeholder="smtp.example.com"')}
          ${field('port', 'smtpPort', 'required type="number" inputmode="numeric" min="1" max="65535"')}
          <div class="field"><label for="smtp-secure">${t('smtpSecurity')}</label>
            <select id="smtp-secure" name="secure" dir="ltr">
              <option value="false">STARTTLS</option>
              <option value="true">TLS</option>
            </select>
          </div>
        </div>
        ${field('from', 'smtpFrom', 'required type="email" maxlength="254" placeholder="accounts@example.com"')}
        <div class="smtp-auth">
          ${field('user', 'username', 'maxlength="254" aria-describedby="smtp-password-help"')}
          ${field('password', 'password', 'type="password" maxlength="1024" autocomplete="new-password" aria-describedby="smtp-password-help"')}
          <p id="smtp-password-help" class="caption"></p>
        </div>
        <label class="smtp-toggle">
          <input id="smtp-enabled" name="enabled" type="checkbox" aria-describedby="smtp-scope">
          <span>${t('smtpEnable')}<small id="smtp-scope">${t('smtpScope')}</small></span>
        </label>
        <div class="actions">
          <button id="smtp-save" type="submit" class="btn primary">${t('smtpSave')}</button>
          <span id="smtp-dirty" class="caption" role="status" hidden>${t('smtpDirty')}</span>
        </div>
        <p id="smtp-save-result" class="form-error" role="alert"></p>
      </form>
      <aside class="smtp-side">
        <section class="smtp-panel" aria-labelledby="smtp-state-label">
          <h2 id="smtp-state-label">${t('smtpState')}</h2>
          <div id="smtp-status" role="status"></div>
        </section>
        <form id="smtp-test-form" class="smtp-panel" autocomplete="off" aria-labelledby="smtp-test-heading">
          <h2 id="smtp-test-heading">${icon('send')}${t('smtpTest')}</h2>
          <p>${t('smtpTestHint')}</p>
          ${field('recipient', 'smtpRecipient', 'type="email" maxlength="254" required')}
          <button id="smtp-test" class="btn" type="submit">${t('smtpSend')}</button>
          <p id="smtp-test-result" class="form-error" role="alert"></p>
        </form>
      </aside>`;
    if (draft) byId('smtp-recipient').value = draft.recipient;
    fillSmtp(settings, draft?.values);
  }

  // Only the saved non-secret values live on the form. The password never
  // enters markup or browser storage and is emptied after a successful save.
  function fillSmtp(settings, values = settings) {
    const form = byId('smtp-form');
    form.settings = settings;
    for (const name of ['host', 'port', 'secure', 'from', 'user']) form.elements[name].value = values[name];
    form.elements.enabled.checked = values.enabled;
    form.elements.password.value = values.password ?? '';
    const source = { database: 'smtpDatabase', environment: 'smtpEnvironment', none: 'smtpNone' }[settings.source];
    const status = byId('smtp-status');
    status.dataset.enabled = String(settings.enabled);
    status.innerHTML = `${settings.enabled ? badge('smtpOn', 'green') : badge('smtpOff', 'gold')}
      <p>${t(source)}</p>${settings.from ? `<bdi dir="ltr">${escape(settings.from)}</bdi>` : ''}`;
    updateSmtp();
  }

  function smtpValues(form) {
    const fields = form.elements;
    return {
      host: fields.host.value.trim(),
      port: Number(fields.port.value),
      secure: fields.secure.value === 'true',
      from: fields.from.value.trim(),
      user: fields.user.value.trim(),
      password: fields.password.value,
      enabled: fields.enabled.checked,
    };
  }

  function updateSmtp() {
    const form = byId('smtp-form');
    const saved = form.settings,
      next = smtpValues(form);
    const sameLogin =
      saved.host === next.host.toLowerCase() &&
      ['port', 'secure', 'user'].every((key) => saved[key] === next[key]);
    const keep = saved.hasPassword && sameLogin;
    form.elements.password.required = !!next.user && !keep;
    form.elements.password.placeholder = keep ? '••••••••' : '';
    form.elements.user.required = !!next.password;
    byId('smtp-password-help').textContent = t(
      keep ? 'smtpKeepPassword' : saved.hasPassword && next.user ? 'smtpNeedPassword' : 'smtpAuth',
    );
    byId('smtp-dirty').hidden =
      sameLogin && saved.enabled === next.enabled && saved.from === next.from && !next.password;
    for (const result of byId('admin-smtp').querySelectorAll('.form-error')) result.textContent = '';
  }

  async function submitSmtp(test) {
    const form = byId('smtp-form');
    if (!form.reportValidity()) return;
    const body = { ...smtpValues(form), version: form.settings.version };
    if (test) body.recipient = byId('smtp-recipient').value.trim();
    const result = byId(test ? 'smtp-test-result' : 'smtp-save-result');
    result.setAttribute('role', 'alert');
    const button = byId(test ? 'smtp-test' : 'smtp-save');
    const controls = byId('admin-smtp').querySelectorAll('input,select,button');
    for (const el of controls) el.disabled = true;
    button.textContent = t(test ? 'smtpSending' : 'smtpSaving');
    try {
      const response = await (test ? api.test(body) : api.save(body));
      if (!form.isConnected) return;
      if (!test) fillSmtp(response.settings);
      result.setAttribute('role', 'status');
      result.textContent = t(test ? 'smtpAccepted' : 'saved');
    } finally {
      for (const el of controls) el.disabled = false;
      button.textContent = t(test ? 'smtpSend' : 'smtpSave');
    }
  }

  function render(draft) {
    return draft ? showSmtp(draft.settings, draft) : loadSmtp();
  }

  return { title: 'smtpTitle', render, loadSmtp, updateSmtp, submitSmtp };
}
