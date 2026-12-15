// Both dashboards download a single server snapshot, regardless of pagination.
export async function downloadRenewals({ admin, tenant, language, params, format, signal }) {
  const url = new URLSearchParams(params);
  url.delete('page');
  url.set('format', format);
  const headers = { 'X-Farm-Language': language };
  if (!admin) headers['X-Farm-Tenant'] = tenant;
  const path = admin ? '/api/admin/renewal-history' : '/api/renewal-history';
  const fallback = {
    ar: 'تعذّر تنزيل السجل. حاول مرة أخرى.',
    en: 'Could not download the history. Please try again.',
    hi: 'इतिहास डाउनलोड नहीं हो सका। फिर से कोशिश करें।',
  }[language];
  try {
    const response = await fetch(path + '?' + url, { headers, signal, cache: 'no-store' });
    const disposition = response.headers.get('content-disposition') || '';
    const name = /filename="([a-zA-Z0-9._-]+)"/.exec(disposition)?.[1];
    if (!response.ok || !name?.endsWith('.' + format)) {
      const data = await response.json().catch(() => ({}));
      throw Object.assign(new Error(data.error || fallback), { status: response.status });
    }
    const blob = await response.blob();
    signal?.throwIfAborted();
    const link = document.createElement('a');
    link.download = name;
    link.href = URL.createObjectURL(blob);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  } catch (error) {
    if (error.status || signal?.aborted) throw error;
    throw new Error(fallback);
  }
}
