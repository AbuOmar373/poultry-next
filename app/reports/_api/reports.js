export function reportsApi(api) {
  const post = (path, body) => api(path, { method: 'POST', body });
  return {
    editions: (month) => api('monthly-reports?month=' + month),
    monthly(month, version) {
      const query = new URLSearchParams({ month });
      if (version) query.set('version', version);
      return api('monthly-report?' + query);
    },
    run: (task, month, version) => post('monthly-report/' + task, { month, version: Number(version) }),
    close: (month, previousVersion) => post('close', { month, confirmed: true, previousVersion }),
    reopen: (values, { through, version }) => post('reopen', {
      ...values, closedThrough: through, closedVersion: Number(version) || null,
    }),
  };
}
