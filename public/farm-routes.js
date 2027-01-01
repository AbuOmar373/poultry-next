import { stockViews, stockParams } from './stock-routes.js';
import { companyTabs } from './company-settings.js';
import { varianceParams, varianceSection } from './variance-filters.js';
import { accountingViews, professionalSections } from './accounting-menu.js';
import { ledgerDate, ledgerParams } from './ledger-filters.js';
import { trialParams } from './trial-filters.js';
import {statementParams,statementViews} from './customer-filters.js';
import {bankParams,clearanceParams} from './bank-filters.js';
import {chequeParams} from './cheque-filters.js';
import { profitParams } from './profit-filters.js';
import {ageingSide,ageingViews,payableViews,receivableParams,receivableViews} from './receivable-filters.js';
import { dimensionSources } from './dimension-sources.js';
import { dimensionPrefix, dimensionReports, validDimensionCode, validDimensionValue } from './accounting-dimensions.js';

// The Next.js page, preview server and browser accept the same set of paths.
const pages = new Set([
  'dashboard', 'assets', 'flocks', 'inventory', 'stock', 'daily', 'sales', 'accounts',
  'reports', 'audit', 'subscription', 'settings',
  'items', 'item-groups', 'units', 'unit-categories', 'unit-conversions',
]);
const reports = new Set(['cost', 'profit', 'stock', 'trial', 'journal', 'balance', 'close']);
const timelines = ['purchases','sales','bank'];
const dashboardFilters = [
  'board',
  ...timelines.flatMap(id=>['Interval','Range','Start','End'].map(suffix=>id+suffix)),
  'profitInterval','budgetInterval',
];
function validDashboardFilter(key,value) {
  if (key==='board') return /^[a-f0-9]{32}$/.test(value);
  if (key.endsWith('Interval')) return ['monthly','quarterly','yearly'].includes(value) ||
    (['daily','weekly'].includes(value) && timelines.some(id=>key===id+'Interval'));
  if (key.endsWith('Range')) return ['week','month','quarter','year','custom'].includes(value);
  return /^20\d\d-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0,10)===value;
}
const fields = {
  items: ['code', 'new', 'disabled', 'group', 'unitCategory', 'unit'],
  'item-groups': ['code', 'new'],
  units: ['code', 'new', 'category'],
  'unit-categories': ['code', 'new'],
  'unit-conversions': ['code', 'new', 'unit', 'category', 'from', 'to'],
  reports: ['tab', 'flock', 'account'],
  accounts: ['account', 'from', 'party', 'status', 'side', 'period', 'fxAccount', 'center', 'book', 'template',
    'day', 'voucher', 'kind', 'variance', 'groupBy', 'asset', 'barn', 'category', 'desk', 'section'],
  settings: ['view'],
};

export function farmPage(path) {
  if (path === '/') return 'dashboard';
  if (!path.startsWith('/')) return null;
  const name = path.slice(1).replace(/\/$/, '');
  if (name.startsWith('accounts/') && accountingViews.has(name.slice(9))) return 'accounts';
  if (name.startsWith('stock/') && stockViews.has(name.slice(6))) return 'stock';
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
  // Never open an old dataset's record or form against the current farm.
  if (input.getAll('mode').some(value => value !== 'live'))
    return { page: 'dashboard', url: '/', params: new URLSearchParams() };
  const section = ['accounts','stock'].includes(page) ? path.split('/')[2] : '';
  const params = new URLSearchParams();
  if (page === 'stock') stockParams(input,params);
  if (section==='cost-centers') {
    params.set('desk','professional');
    for (const [key,max] of [['ccSearch',160],['ccRef',80]]) {
      const value=input.get(key)?.trim();
      if (value && value.length<=max && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(key,value);
    }
    if (input.get('ccView')==='list') params.set('ccView','list');
    if (input.get('ccAll')==='1') params.set('ccAll','1');
    if (['asc','desc','number'].includes(input.get('ccOrder'))) params.set('ccOrder',input.get('ccOrder'));
  }
  if (section==='settings' && input.get('section')==='account-category' && (!input.has('desk') || input.get('desk')==='professional')) {
    params.set('desk','professional');
    const code=input.get('acCode'), page=input.get('acPage');
    if (code && code.length<=50 && /^(?:[\p{L}\p{N}]\p{M}*|[_-])+$/u.test(code)) params.set('acCode',code);
    if (page && /^[1-9]\d{0,4}$/.test(page)) params.set('acPage',page);
    for (const key of ['acSearch','acId']) {
      const value=input.get(key)?.trim();
      if (value && value.length<=160 && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(key,value);
    }
    if (['asset','liability','equity','income','expense','any'].includes(input.get('acGroup'))) params.set('acGroup',input.get('acGroup'));
    if (['active','disabled','empty','assigned'].includes(input.get('acStatus'))) params.set('acStatus',input.get('acStatus'));
    if (['asc','desc','oldest','group'].includes(input.get('acOrder'))) params.set('acOrder',input.get('acOrder'));
  }
  if (section==='settings' && input.get('section')==='accounting-dimension' && (!input.has('desk') || input.get('desk')==='professional')) {
    params.set('desk','professional');
    const code=input.get('adCode'), term=input.get('adSearch')?.trim();
    if (validDimensionCode(code)) params.set('adCode',code);
    if (term && term.length<=160 && !/[\p{Cc}\p{Cf}]/u.test(term)) params.set('adSearch',term);
    if (dimensionSources.includes(input.get('adType'))) params.set('adType',input.get('adType'));
    if (['active','disabled'].includes(input.get('adStatus'))) params.set('adStatus',input.get('adStatus'));
    if (['asc','desc','newest'].includes(input.get('adOrder'))) params.set('adOrder',input.get('adOrder'));
  }
  // The public section link also works when copied without the desk flag.
  if (section==='settings' && input.get('section')==='fiscal-year' && (!input.has('desk') || input.get('desk')==='professional')) {
    params.set('desk','professional');
    const code=input.get('fyCode'),term=input.get('fyTerm')?.trim();
    if (code && code.length<=50 && /^[\p{L}\p{N}\p{M}_-]+$/u.test(code)) params.set('fyCode',code);
    if (term && term.length<=140 && !/[\p{Cc}\p{Cf}]/u.test(term)) params.set('fyTerm',term);
    if (ledgerDate(input.get('fyDay'))) params.set('fyDay',input.get('fyDay'));
    for (const [key,options] of Object.entries({fyStatus:['active','disabled'],fyKind:['standard','custom'],fySource:['manual','auto']}))
      if (options.includes(input.get(key))) params.set(key,input.get(key));
  }
  if (section==='settings' && input.get('section')==='company' && (!input.has('desk') || input.get('desk')==='professional')) {
    params.set('desk','professional');
    const tab=input.get('coTab');
    if (companyTabs.includes(tab) && tab!=='profile') params.set('coTab',tab);
  }
  if (section==='budgets') {
    params.set('desk','professional');
    for (const [name,allowed] of Object.entries({
      bdAgainst:['center','project','dimension'],bdStatus:['draft','submitted','cancelled'],
    })) if (allowed.includes(input.get(name))) params.set(name,input.get(name));
    const year=input.get('bdYear'), term=input.get('bdTerm')?.trim(), account=input.get('bdAccount');
    if (/^20\d\d-(0[1-9]|1[0-2])$/.test(year)) params.set('bdYear',year);
    if (term && term.length<=160 && !/[\p{Cc}\p{Cf}]/u.test(term)) params.set('bdTerm',term);
    if (account && /^[A-Z0-9]{1,12}$/.test(account)) params.set('bdAccount',account);
  }
  if (section==='budget' && input.get('section')===varianceSection) varianceParams(input,params);
  if (section==='budget' && input.get('section')==='monthly-distribution') {
    params.set('desk','professional');
    for (const key of ['mdTerm','mdCode','mdYear']) {
      const value=input.get(key)?.trim();
      if (value && value.length<=(key==='mdTerm'?160:50) && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(key,value);
    }
    if (['active','disabled'].includes(input.get('mdStatus'))) params.set('mdStatus',input.get('mdStatus'));
    if (['monthly','quarterly','half-yearly','yearly'].includes(input.get('mdPeriod'))) params.set('mdPeriod',input.get('mdPeriod'));
  }
  if (section==='budget' && input.get('section')==='cost-center-allocation') {
    params.set('desk','professional');
    for (const key of ['ccSource','ccTarget','ccTerm']) {
      const value=input.get(key)?.trim();
      if (value && value.length<=(key==='ccTerm'?160:80) && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(key,value);
    }
    const status=input.get('ccStatus');
    if (['draft','submitted','cancelled','effective','scheduled','expired'].includes(status)) params.set('ccStatus',status);
    if (ledgerDate(input.get('ccDate'))) params.set('ccDate',input.get('ccDate'));
  }
  const rulePage=section==='tax-templates' && input.get('section')==='tax-rule';
  const withholdingPage=section==='tax-templates' && input.get('section')==='tax-withholding-category';
  if (rulePage || withholdingPage || (section==='tax-templates' && ['sales-tax-template','purchase-tax-template','item-tax-template'].includes(input.get('section')))) params.set('desk','professional');
  for (const name of fields[page] ?? []) {
    const value = input.get(name);
    if (!value || value.length > 160 || /[\u0000-\u001f]/.test(value)) continue;
    if (name === 'tab' && !reports.has(value)) continue;
    if (name === 'view' && value !== 'translations') continue;
    if (name === 'new' && value !== '1') continue;
    if (page === 'accounts') {
      if (!section) continue;
      if (name === 'desk' && (value !== 'professional' || ['professional', 'dashboard'].includes(section))) continue;
      if (name === 'section' && (params.get('desk') !== 'professional' || professionalSections.get(value) !== section)) continue;
      if (name === 'category' && (section !== 'general-ledger' || value.length > 50 || !/^(?:[\p{L}\p{N}]\p{M}*|[_-])+$/u.test(value))) continue;
      if (name === 'from' && !/^20\d\d-(0[1-9]|1[0-2])$/.test(value)) continue;
      if (name === 'account' && !/^(?:\d{1,12}|[A-Z]{2}\d{1,3})$/.test(value) &&
          !(section === 'general-ledger' && ['asset','liability','equity','income','expense','GRNI','SDNB'].includes(value)) &&
          !(section==='dashboard' && /^fx:.{1,80}$/u.test(value))) continue;
      if (name === 'side' && !['ar','ap'].includes(value) && !(section==='payments' && value==='transfer')) continue;
      if (name === 'day' && !/^20\d\d-\d\d-\d\d$/.test(value)) continue;
      if (name === 'variance' && value !== 'yes') continue;
      if (name === 'groupBy' && value !== 'account') continue;
      if (name === 'period' && !['month','all'].includes(value) &&
          !(value==='year' && ['sales-invoices','purchase-invoices','payments','journal-entry'].includes(section))) continue;
      if (name === 'status' && !['paid','partial','unpaid','free','returned','overdue','cleared','pending','manual'].includes(value) &&
          !(receivableViews.includes(section) && value==='credit') &&
          !(payableViews.includes(section) && ['debit','hold'].includes(value)) &&
          !(section==='journal-entry' && ['draft','posted','cancelled','automatic','reversed','reversal','bank_cash','opening','depreciation'].includes(value)) &&
          !(section==='payments' && ['draft','posted','cancelled','unallocated','uncleared'].includes(value)) &&
          !(['sales-invoices','purchase-invoices'].includes(section) && ['draft','posted','cancelled','return','credit','debit','open','credited','delivered','credits','written_off'].includes(value)) &&
          !(section==='sales-invoices' && value==='financed') &&
          !(section==='purchase-invoices' && ['hold','temporary','debits'].includes(value)) &&
          !(section==='purchase-invoices' && value==='credited')) continue;
    }
    params.set(name, value);
  }
  const aging=['receivables','payables'].includes(section) && params.has('account') &&
    ledgerDate(input.get('glFrom')) && ledgerDate(input.get('glTo'));
  if (section==='general-ledger' || aging) ledgerParams(input,params);
  if (ageingViews.includes(section)) receivableParams(input,params,ageingSide(section));
  if (section==='trial-balance') trialParams(input,params);
  if (section==='bank-feed' || section==='bank-reconciliation') bankParams(input,params,section==='bank-reconciliation');
  if (section==='bank-clearance-summary') clearanceParams(input,params);
  if (section==='cheque-register') chequeParams(input,params);
  const taxTemplate=['sales-tax-template','purchase-tax-template','item-tax-template'].includes(params.get('section'));
  const invoicePage=['sales-invoices','purchase-invoices'].includes(section);
  if (taxTemplate || withholdingPage || rulePage || invoicePage) {
    for (const key of taxTemplate || withholdingPage || rulePage ? ['stRef','stCategory','stTerm'] : ['stRef']) {
      const value=input.get(key)?.trim();
      if (value && value.length<=(key==='stRef'?80:160) && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(key,value);
    }
    if (taxTemplate) for (const [key,options] of Object.entries({
      stStatus:['active','default','disabled'],stOrder:['recent','old','name'],
    })) if (options.includes(input.get(key))) params.set(key,input.get(key));
  }
  if (withholdingPage && ['active','disabled','upcoming','expired'].includes(input.get('stStatus'))) params.set('stStatus',input.get('stStatus'));
  if (rulePage) {
    for (const [name,options] of Object.entries({
      stStatus:['active','disabled','upcoming','expired'],stOrder:['priority','name','recent'],trSide:['sale','purchase'],
    })) if (options.includes(input.get(name))) params.set(name,input.get(name));
  }
  if (rulePage || invoicePage) {
    const rule=input.get('trRef')?.trim();
    if (rule && rule.length<=50 && !/[\p{Cc}\p{Cf}]/u.test(rule)) params.set('trRef',rule);
  }
  if (invoicePage) {
    const ref=input.get('itRef')?.trim();
    if (ref && ref.length<=50 && !/[\p{Cc}\p{Cf}]/u.test(ref)) params.set('itRef',ref);
  }
  if (section==='cheque-templates') {
    const ref=input.get('cpRef')?.trim();
    if (ref && ref.length<=80 && !/[\p{Cc}\p{Cf}]/u.test(ref)) params.set('cpRef',ref);
    const term=input.get('cpTerm')?.trim();
    if (term && term.length<=160 && !/[\p{Cc}\p{Cf}]/u.test(term)) params.set('cpTerm',term);
    for (const [key,list] of Object.entries({cpPaper:['regular','A4'],
      cpStatus:['draft','published','changed'],cpOrder:['name','recent','old']})) {
      if (list.includes(input.get(key))) params.set(key,input.get(key));
    }
  }
  if (section==='bank-accounts') {
    for (const name of ['baRef','baTerm','baBank']) {
      const value=input.get(name)?.trim();
      if (value && value.length<=(name==='baRef'?80:160) && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(name,value);
    }
    for (const [key,list] of Object.entries({baOwner:['company','parties','customer','supplier','employee'],
      baStatus:['active','disabled','default','linked','card'],baOrder:['name','bank','recent']})) {
      if (list.includes(input.get(key))) params.set(key,input.get(key));
    }
  }
  if (statementViews.includes(section)) statementParams(input,params,section==='suppliers');
  if (section==='payments' && ['customer','supplier','other'].includes(input.get('partyType')))
    params.set('partyType',input.get('partyType'));
  if (['balance-sheet','profit-and-loss','cash-flow'].includes(section))
    profitParams(input,params,section==='balance-sheet',section==='cash-flow');
  if (page==='accounts' && section==='dashboard') for (const key of dashboardFilters) {
    const value = input.get(key);
    if (value && validDashboardFilter(key,value)) params.set(key,value);
  }
  if (aging || statementViews.includes(section) || ageingViews.includes(section) || dimensionReports.has(section)) for (const [key, value] of input) {
    if (key.startsWith(dimensionPrefix) && validDimensionCode(key.slice(dimensionPrefix.length)) &&
        validDimensionValue(value) && !params.has(key)) params.set(key, value);
  }
  if (/^20\d\d-(0[1-9]|1[0-2])$/.test(input.get('month'))) params.set('month', input.get('month'));
  const fragment = page === 'items' && hash && /^[a-z-]+$/.test(hash) ? '#' + hash : '';
  const url = pagePath(page) + (section ? '/' + section : '') + (params.size ? '?' + params : '') + fragment;
  return { page, url, params };
}

export function workspaceURL(href, context = new URLSearchParams(location.search)) {
  const [address, hash] = href.split('#', 2);
  const [path, search] = address.split('?', 2);
  const params = new URLSearchParams(search);
  if (params.getAll('mode').some(value => value !== 'live')) return '/';
  params.delete('mode');
  if (context.has('month')) params.set('month', context.get('month'));
  else params.delete('month');
  return path + (params.size ? '?' + params : '') + (hash ? '#' + hash : '');
}

// Search and pagination rebuild result rows without redrawing the workspace.
// Their copyable links must still open the selected month in a new tab.
export function syncWorkspaceLinks(container) {
  const context = new URLSearchParams(location.search);
  if (!context.has('month')) return;
  for (const link of container.querySelectorAll('a[href^="/"]')) {
    if (farmPage(link.pathname)) link.setAttribute('href', workspaceURL(link.getAttribute('href'), context));
  }
}

export function loginStep(search) {
  const step = new URLSearchParams(search).get('step');
  return step === 'register' || step === 'forgot-password' ? step : 'login';
}
