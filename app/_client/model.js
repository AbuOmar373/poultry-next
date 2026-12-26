// Each Next.js mount owns its session, filters and drafts.
export function createFarmModel(section, view) {
  return {
    language: document.documentElement.lang,
    TYPE: {}, COST: {}, GROUP: {}, ROLE: {}, navigation: [],
    stopLanguageUpdates: null,
    user: null,
    state: null,
    mode: 'live',
    month: '',
    page: section === 'login' ? 'dashboard' : section,
    accountingPath: view ? '/accounts/' + view : '/accounts',
    reportTab: 'cost',
    flockFilter: '',
    ledgerAccount: '',
    search: '',
    audit: [],
    users: [],
    renewalLog: null,
    renewalExport: null,
    translationView: null,
    toastTimer: null,
    refreshing: 0,
    loading: false,
  };
}
