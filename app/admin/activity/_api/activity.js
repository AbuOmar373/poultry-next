// Activity and the current farm statuses come from the same server snapshot.
export function loadActivitySnapshot(request) {
  return request('tenants');
}
