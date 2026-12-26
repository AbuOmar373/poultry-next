export function bankRequest(form, raw) {
  const { cashAccount, fxAccount, from, to, transactionRef, ref } = raw;
  const account = fxAccount ? { fxAccount } : { cashAccount };
  if (form.id === 'acc-feed-auto') return ['accounting/bank-auto', { fxAccount, from, to }];
  if (form.id === 'acc-feed-disable') {
    return ['accounting/bank-schedule', { connectionId: form.dataset.bankConnection, enabled: false }];
  }
  if (form.id === 'acc-feed-sync' || form.id === 'acc-feed-schedule') {
    const autoMatch = form.elements?.autoMatch?.checked ?? (raw.autoMatch === 'on' || raw.autoMatch === true);
    const options = fxAccount ? { autoMatch } : {};
    if (form.id === 'acc-feed-schedule') {
      return ['accounting/bank-schedule', {
        ...account,
        connectionId: form.dataset.bankConnection,
        enabled: true,
        time: raw.time,
        lookback: Number(raw.lookback),
        ...options,
      }];
    }
    return ['accounting/bank-sync', { ...account, from, to, ...options }];
  }
  return ['accounting/bank-match', { id: form.dataset.bankRow, ...account, transactionRef, ref }];
}

export function currencyRequest(form, raw, type) {
  if (form.id === 'acc-fx-sync') return ['accounting/rate-sync', { date: raw.date }];
  if (form.id === 'acc-fx-schedule') {
    const enabled = form.elements?.enabled?.checked ?? (raw.enabled === 'on' || raw.enabled === true);
    return ['accounting/rate-settings', { enabled }];
  }
  const event = { ...raw, type };
  if (form.dataset.fxAccount) event.fxAccount = form.dataset.fxAccount;
  return ['event', { event }];
}
