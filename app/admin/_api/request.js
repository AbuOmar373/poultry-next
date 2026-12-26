export function createAdminRequest(model, t, lifetime) {
  async function request(endpoint, body, signal = lifetime) {
    let response, result;
    try {
      response = await fetch('/api/admin/' + endpoint, {
        signal,
        method: body ? 'POST' : 'GET',
        cache: 'no-store',
        headers: { 'X-Farm-Language': model.lang, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: JSON.stringify(body),
      });
      result = await response.json();
    } catch {
      lifetime.throwIfAborted();
      throw Error(t('error'));
    }
    lifetime.throwIfAborted();
    if (!response.ok) throw Object.assign(Error(result.error || t('error')), { status: response.status });
    if (response.headers.get('X-Farm-Translation') === 'partial') result.partial = true;
    return result;
  }

  return request;
}
