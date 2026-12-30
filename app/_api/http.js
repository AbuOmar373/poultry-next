export function createHttp(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;

  async function api(path, { method = 'GET', body, lang = model.language, signal } = {}) {
    // If another tab has signed in to a different farm, the shared session
    // cookie may have changed. The server checks this against its session.
    const account = model.user;
    const u = path.includes('?')
      ? path + '&mode=' + encodeURIComponent(model.mode)
      : path + '?mode=' + encodeURIComponent(model.mode);
    let r, j;
    try {
      r = await fetch('/api/' + u, {
        method,
        signal: signal ? AbortSignal.any([signal, ui.signal]) : ui.signal,
        credentials: 'same-origin',
        headers: {
          'X-Farm-Language': lang,
          ...(account ? { 'X-Farm-Tenant': account.tenant } : {}),
          ...(account && method === 'POST' && model.state?.mode === model.mode && model.state.baseCurrency
            ? { 'X-Farm-Currency': model.state.baseCurrency } : {}),
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        cache: 'no-store',
      });
      j = await r.json();
    } catch {
      throw new Error(tr('تعذر الاتصال'));
    }
    if (ui.signal.aborted) throw ui.signal.reason;
    if (account !== model.user) throw new Error(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'));
    if (!r.ok) {
      if (r.status === 401 && account) ui.session.endSession();
      throw Object.assign(new Error(j.error || tr('تعذر الاتصال')), {
        status: r.status,
        chooseAccount: path === 'login' && r.status === 409 && j.chooseAccount,
        expiredSubscription: path === 'login' && r.status === 403 ? j.expiredSubscription : undefined,
      });
    }
    if (r.headers.has('X-Farm-Budget')) j.budgetWarning=decodeURIComponent(r.headers.get('X-Farm-Budget'));
    if (r.headers.has('X-Farm-Translation')) j.translationStatus = r.headers.get('X-Farm-Translation');
    return j;
  }

  return { api };
}
