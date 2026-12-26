export function settingsApi(api) {
  const post = (path, body) => api(path, { method: 'POST', body });
  return {
    users: async (options) => (await api('users', options)).users,
    setUserLanguage: (username, language) => post('user-language', { username, language }),
    setLanguage: (language) => post('language', { language }),
    setUserStatus: (username, active) => post('user-status', { username, active }),
    addUser(save, values) {
      const { language, ...user } = values;
      return save('users', language ? values : user);
    },
    updateFarm: (save, values) => save('settings', values),
    changeEmail: (save, values) => save('email', values),
    changePassword: (values) => post('password', values),
    translations: (options) => api('translations', options),
    saveTranslation: (save, correction) => save('translations', correction),
    backup: () => api('backup'),
  };
}
