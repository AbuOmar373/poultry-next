const emailTypes = {
  test: ['emailTest', 'resendTest', 'smtpAccepted'],
  reset: ['emailReset', 'resendReset', 'resentReset'],
  changed: ['emailChanged', 'resendChanged', 'resentChanged'],
};
const emailStates = {
  sent: ['emailSent', 'green'],
  failed: ['emailFailed', 'red'],
  pending: ['emailPending', 'gold'],
};

export function createEmailLog(model, ui, api) {
  const { t, btn, escape, icon, requestDate, badge, footer } = ui;

  function emailFilters() {
    const select = (name, title, choices) => `<div class="field"><label for="email-${name}">${t(title)}</label>
      <select id="email-${name}"><option value="">${t(name === 'type' ? 'allEmailTypes' : 'all')}</option>
        ${Object.entries(choices)
          .map(
            ([key, [label]]) =>
              `<option value="${key}" ${model.emailFilter[name] === key ? 'selected' : ''}>${t(label)}</option>`,
          )
          .join('')}
      </select></div>`;
    return `<div class="email-filters">
        <div class="field"><label for="email-recipient">${t('emailRecipient')}</label>
          <input type="search" id="email-recipient" autocomplete="off" dir="auto" spellcheck="false" maxlength="254"
            placeholder="${t('emailSearch')}" value="${escape(model.emailFilter.recipient)}">
        </div>
        ${select('type', 'emailType', emailTypes)}
        ${select('status', 'emailStatus', emailStates)}
        ${btn('clear', 'clear', '', 'ghost small')}
      </div>
      <p class="caption email-hint">${t('emailHint')}</p>`;
  }
  function emailCells(row) {
    const retry = row.retryOf
      ? ' · ' + t('emailRetryOf', { id: `<bdi dir="ltr">#${escape(row.retryOf)}</bdi>` })
      : '';
    const unavailable = row.status === 'pending' ? 'emailPending' : 'resendUnavailable';
    return [
      requestDate(row.sentAt || row.createdAt) + (row.sentAt ? '' : `<small>${t('emailAttempt')}</small>`),
      `<bdi dir="ltr">${escape(row.recipient)}</bdi>`,
      `${t(emailTypes[row.type][0])}<small><bdi dir="ltr">#${escape(row.id)}</bdi>${retry}</small>`,
      badge(...emailStates[row.status]),
      row.status === 'failed' && row.reason ? `<bdi dir="auto">${escape(row.reason)}</bdi>` : '—',
      `<button type="button" data-action="resend-email" class="btn small" aria-haspopup="dialog"
        aria-label="${t('resendEmail')} · ${escape(row.recipient)} · #${escape(row.id)}" ${row.canResend ? '' : 'disabled'}>
        ${icon('send')}${t('resendEmail')}</button>${row.canResend ? '' : `<small>${t(unavailable)}</small>`}`,
    ];
  }

  function dialog(row) {
    const [type, hint] = emailTypes[row.type];
    const content = `<form id="resend-email-form">
      <div class="adm-record">
        <div><strong><bdi dir="ltr">${escape(row.recipient)}</bdi></strong>
          <small>${t(type)} · <bdi dir="ltr">#${escape(row.id)}</bdi> · ${requestDate(row.sentAt || row.createdAt)}</small>
        </div>${badge(...emailStates[row.status])}
      </div>
      <p class="callout ${row.type === 'reset' ? 'warning' : ''}">${t(hint)}</p>
      ${footer('resendEmail')}
    </form>`;
    return { title: 'resendTitle', content };
  }

  async function resend(form, { notice, closeDialog, loadHistory }) {
    const row = form.record;
    form.querySelector('button[type=submit]').textContent = t('smtpSending');
    try {
      await api.resend(row.id);
      notice(t(emailTypes[row.type][2]));
    } catch (error) {
      if (error.status === 401) throw error;
      notice(error.status ? error.message : t('resendUnknown'), true);
    }
    // A failed SMTP handoff also creates an attempt. Dismiss the confirmation
    // before refreshing so a failed GET cannot repeat the POST.
    if (!form.isConnected) return;
    closeDialog();
    return loadHistory(true);
  }

  return {
    title: 'emailLogTitle',
    filters: emailFilters,
    heads: ['emailDate', 'emailRecipient', 'emailType', 'emailStatus', 'emailFailure', 'actions'],
    cells: emailCells,
    list: api.list,
    dialog, resend,
  };
}
