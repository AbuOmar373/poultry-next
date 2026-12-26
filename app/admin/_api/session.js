export function sessionApi(request) {
  return {
    current: () => request('session'),
    setup: (body) => request('setup', body),
    language: (language) => request('language', { language }),
    password: (body) => request('password', body),
    logout: () => request('logout', {}),
  };
}
