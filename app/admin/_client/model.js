import { languages } from './messages.js';

// One instance per mounted console. Async callbacks read the current language,
// session and filters instead of capturing the initial response.
export function createAdminModel(section, language) {
  return {
    view: section,
    lang: Object.hasOwn(languages, language) ? language : 'ar',
    admin: null,
    data: null,
    redirecting: false,
    busy: false,
    routePending: false,
    closingTo: undefined,
    noticeTimer: undefined,
    page: 0,
    query: '',
    status: '',
    plan: '',
    historyFilter: { tenant: '', status: '', from: '', to: '', page: 1 },
    emailFilter: { recipient: '', type: '', status: '', page: 1 },
    emailRows: [],
    emailRefreshPending: false,
    emailSearchTimer: undefined,
    historyRequest: undefined,
    historyExport: undefined,
    canExport: false,
  };
}
