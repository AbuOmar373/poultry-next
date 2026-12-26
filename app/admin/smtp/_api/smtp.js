export function smtpApi(request) {
  return {
    settings: () => request('smtp'),
    save: (body) => request('smtp', body),
    test: (body) => request('smtp/test', body),
  };
}
