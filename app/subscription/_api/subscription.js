export function subscriptionApi(api) {
  return {
    current: () => api('subscription'),
    history: (params) => api('renewal-history?' + params),
    markRead: (requestId) => api('renewal-read', { method: 'POST', body: { requestId } }),
    renew: (save, request) => save('renewal-request', request),
    renewExpired: (save, request) => save('expired-renewal', request),
    async download(options) {
      const { downloadRenewals } = await import('../../../public/renewal-export.js');
      return downloadRenewals(options);
    },
  };
}
