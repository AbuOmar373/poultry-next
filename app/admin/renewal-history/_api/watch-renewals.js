export function watchRenewals(model, ui, api, { pending, loadSnapshot, refreshList, notice, sessionEnded, loadHistory }) {
  const { byId, t } = ui;
  let source,
    retry,
    reconnect,
    stopped = false,
    syncing = false,
    dirty = false;
  function invalidate() {
    dirty = true;
    sync();
  }
  // Keep invalidations that arrive during another fetch or a form save.
  // Never let an old response replace a newer dashboard or session.
  async function sync() {
    if (stopped || !dirty || syncing || model.busy || !byId('adm-results')) return;
    dirty = false;
    syncing = true;
    clearTimeout(retry);
    const previous = model.data;
    const known = new Set(previous.tenants.filter(pending).map((row) => row.renewal.id));
    try {
      if (!source) {
        // A lightweight fallback only while streaming is unavailable.
        const { pending: queue } = await api.pending();
        if (stopped || (queue.length === known.size && queue.every(({ id }) => known.has(id)))) return;
      }
      const next = await loadSnapshot();
      if (stopped) return;
      if (model.busy || previous !== model.data) {
        dirty = true;
        return;
      }
      const incoming = next.tenants.filter((row) => pending(row) && !known.has(row.renewal.id));
      refreshList(next);
      if (incoming.length === 1) notice(t('received', { farm: incoming[0].farmName }));
      else if (incoming.length) notice(t('receivedMany'));
    } catch (error) {
      if (stopped) return;
      if (model.busy || previous !== model.data) dirty = true;
      else if (error.status === 401) sessionEnded();
      else retry = setTimeout(invalidate, 2000);
    } finally {
      syncing = false;
      if (!stopped && dirty) sync();
    }
  }
  function refreshEmailLog() {
    if (stopped || model.view !== 'email-log' || !byId('admin-email-log')) return;
    // Coalesce bursts of SMTP events without starving a slow list request.
    if (byId('adm-results').hasAttribute('aria-busy')) model.emailRefreshPending = true;
    else loadHistory(true);
  }
  function connect() {
    clearTimeout(reconnect);
    source?.close();
    if (stopped) return;
    if (!window.EventSource) return disconnected();
    source = api.events();
    // The first event after LISTEN also covers the gap between loading the
    // initial list and connecting, and changes missed while disconnected.
    source.onmessage = invalidate;
    source.addEventListener('plans', invalidate);
    source.addEventListener('email-log', refreshEmailLog);
    source.onopen = refreshEmailLog;
    source.onerror = disconnected;
  }
  function disconnected() {
    source?.close();
    source = undefined;
    if (stopped) return;
    invalidate();
    refreshEmailLog();
    reconnect = setTimeout(connect, 2000);
  }
  function stop() {
    stopped = true;
    source?.close();
    clearTimeout(retry);
    clearTimeout(reconnect);
    window.removeEventListener('online', connect);
  }
  window.addEventListener('online', connect);
  connect();
  return { stop, sync };
}
