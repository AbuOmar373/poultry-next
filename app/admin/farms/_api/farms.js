export function farmsApi(request) {
  return {
    overview: () => request('tenants'),
    create: (body) => request('tenants', body),
    setStatus: (body) => request('status', body),
    decline: (body) => request('decline', body),
    subscription: (body) => request('subscription', body),
  };
}
