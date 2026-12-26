export function renewalsApi(request) {
  return {
    list: (params, signal) => request('renewal-history?' + params, undefined, signal),
    pending: () => request('renewals'),
    events: () => new EventSource('/api/admin/renewal-events'),
    async download(options) {
      const { downloadRenewals } = await import('../../../../public/renewal-export.js');
      return downloadRenewals({ ...options, admin: true });
    },
  };
}
