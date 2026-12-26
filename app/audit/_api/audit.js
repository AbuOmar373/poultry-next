export function auditApi(api) {
  return {
    entries: async (options) => (await api('audit', options)).audit,
    updateText: (save, kind, key, fields) => save('input-text', { kind, key, fields }),
    voidRecord: (body) => api('void', { method: 'POST', body }),
  };
}
