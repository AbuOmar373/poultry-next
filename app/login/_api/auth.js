export function authApi(api) {
  return {
    session: (options) => api('session', options),
    platformSession: () => api('admin/session'),
    register: (save, details) => save('register', details),
    login: (save, credentials) => save('login', credentials),
    forgotPassword: (email) => api('forgot-password', { method: 'POST', body: { email } }),
    resetPassword: (save, email, code, password) => save('reset-password', { email, code, password }),
    logout: () => api('logout', { method: 'POST', body: {} }),
  };
}
