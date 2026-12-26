import { accountingViews } from './accounting-menu.js';

// The Next.js page, preview server and browser accept the same set of paths.
const pages = new Set([
  'dashboard', 'assets', 'flocks', 'inventory', 'daily', 'sales', 'accounts',
  'reports', 'audit', 'subscription', 'settings',
  'items', 'item-groups', 'units', 'unit-categories', 'unit-conversions',
]);
const reports = new Set(['cost', 'profit', 'stock', 'trial', 'journal', 'balance', 'close']);
const fields = {
  items: ['code', 'new', 'disabled', 'group', 'unitCategory', 'unit'],
  'item-groups': ['code', 'new'],
  units: ['code', 'new', 'category'],
  'unit-categories': ['code', 'new'],
  'unit-conversions': ['code', 'new', 'unit', 'category', 'from', 'to'],
  reports: ['tab', 'flock', 'account'],
  accounts: ['account', 'from', 'party', 'status', 'side', 'period', 'fxAccount', 'center', 'book', 'template',
    'day', 'voucher', 'kind', 'variance', 'groupBy', 'asset', 'barn', 'desk', 'section'],
  settings: ['view'],
};

export function farmPage(path) {
  if (path === '/') return 'dashboard';
  if (!path.startsWith('/')) return null;
  const name = path.slice(1).replace(/\/$/, '');
  if (name.startsWith('accounts/') && accountingViews.has(name.slice(9))) return 'accounts';
  return pages.has(name) ? name : null;
}

export function pagePath(page) {
  return page === 'dashboard' ? '/' : '/' + page;
}

// Only carry page identifiers and documented filter parameters through login.
// Never use a supplied return address as a redirect target directly.
export function farmRoute(candidate) {
  if (typeof candidate !== 'string') return null;
  const [address, hash] = candidate.split('#', 2);
  const [path, search] = address.split('?', 2);
  const page = farmPage(path);
  if (!page) return null;
  const input = new URLSearchParams(search);
  const section = page === 'accounts' ? path.split('/')[2] : '';
  const params = new URLSearchParams();
  for (const name of fields[page] ?? []) {
    const value = input.get(name);
    if (!value || value.length > 160 || /[\u0000-\u001f]/.test(value)) continue;
    if (name === 'tab' && !reports.has(value)) continue;
    if (name === 'view' && value !== 'translations') continue;
    if (name === 'new' && value !== '1') continue;
    if (page === 'accounts') {
      if (!section) continue;
      if (name === 'desk' && (value !== 'professional' || section !== 'tax-templates')) continue;
      if (name === 'section' && (params.get('desk') !== 'professional' ||
          !['item-tax-template', 'tax-rule'].includes(value))) continue;
      if (name === 'from' && !/^20\d\d-(0[1-9]|1[0-2])$/.test(value)) continue;
      if (name === 'account' && !/^(?:\d{1,12}|[A-Z]{2}\d{1,3})$/.test(value)) continue;
      if (name === 'side' && !['ar','ap'].includes(value)) continue;
      if (name === 'day' && !/^20\d\d-\d\d-\d\d$/.test(value)) continue;
      if (name === 'variance' && value !== 'yes') continue;
      if (name === 'groupBy' && value !== 'account') continue;
      if (name === 'period' && !['month','all'].includes(value)) continue;
      if (name === 'status' && !['paid','partial','unpaid','free','returned','overdue','cleared','pending','manual'].includes(value)) continue;
    }
    params.set(name, value);
  }
  if (input.get('mode') === 'demo') params.set('mode', 'demo');
  if (/^20\d\d-(0[1-9]|1[0-2])$/.test(input.get('month'))) params.set('month', input.get('month'));
  const fragment = page === 'items' && hash && /^[a-z-]+$/.test(hash) ? '#' + hash : '';
  const url = pagePath(page) + (section ? '/' + section : '') + (params.size ? '?' + params : '') + fragment;
  return { page, url, params };
}

export function workspaceURL(href, context = new URLSearchParams(location.search)) {
  const [address, hash] = href.split('#', 2);
  const [path, search] = address.split('?', 2);
  const params = new URLSearchParams(search);
  for (const key of ['mode', 'month']) {
    if (context.has(key)) params.set(key, context.get(key));
    else params.delete(key);
  }
  return path + (params.size ? '?' + params : '') + (hash ? '#' + hash : '');
}

// Search and pagination rebuild result rows without redrawing the workspace.
// Their copyable links must still open the selected dataset in a new tab.
export function syncWorkspaceLinks(container) {
  const context = new URLSearchParams(location.search);
  if (!context.has('mode') && !context.has('month')) return;
  for (const link of container.querySelectorAll('a[href^="/"]')) {
    if (farmPage(link.pathname)) link.setAttribute('href', workspaceURL(link.getAttribute('href'), context));
  }
}

export function loginStep(search) {
  const step = new URLSearchParams(search).get('step');
  return step === 'register' || step === 'forgot-password' ? step : 'login';
}
