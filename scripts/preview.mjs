import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { shell } from '../lib/shell.mjs';
import { farmPage } from '../public/farm-routes.js';
import { adminPaths } from '../public/admin-routes.js';
const routes = {
  '/monthly-reports.js': ['monthly-reports.js', 'text/javascript; charset=utf-8'],
  '/farm-routes.js': ['farm-routes.js', 'text/javascript; charset=utf-8'],
  '/admin-routes.js': ['admin-routes.js', 'text/javascript; charset=utf-8'],
  '/renewal-export.js': ['renewal-export.js', 'text/javascript; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/farm.js': ['farm.js', 'text/javascript; charset=utf-8'],
  '/accounting.css': ['accounting.css', 'text/css; charset=utf-8'],
  '/accounting-lines.css': ['accounting-lines.css', 'text/css; charset=utf-8'],
  '/accounting-statement.js': ['accounting-statement.js', 'text/javascript; charset=utf-8'],
  '/search-text.js': ['search-text.js', 'text/javascript; charset=utf-8'],
  '/search-options.js': ['search-options.js', 'text/javascript; charset=utf-8'],
  '/choice-search.js': ['choice-search.js', 'text/javascript; charset=utf-8'],
  '/advanced-search.js': ['advanced-search.js', 'text/javascript; charset=utf-8'],
  '/record-links.js': ['record-links.js', 'text/javascript; charset=utf-8'],
  '/record-target.js': ['record-target.js', 'text/javascript; charset=utf-8'],
  '/linked-masters.js': ['linked-masters.js', 'text/javascript; charset=utf-8'],
  '/choice-search.css': ['choice-search.css', 'text/css; charset=utf-8'],
  '/items.js': ['items.js', 'text/javascript; charset=utf-8'],
  '/item-groups.js': ['item-groups.js', 'text/javascript; charset=utf-8'],
  '/units.js': ['units.js', 'text/javascript; charset=utf-8'],
  '/unit-categories.js': ['unit-categories.js', 'text/javascript; charset=utf-8'],
  '/unit-conversions.js': ['unit-conversions.js', 'text/javascript; charset=utf-8'],
  '/unit-calculator.js': ['unit-calculator.js', 'text/javascript; charset=utf-8'],
  '/unit-calculator-math.js': ['unit-calculator-math.js', 'text/javascript; charset=utf-8'],
  '/conversion-factors.js': ['conversion-factors.js', 'text/javascript; charset=utf-8'],
  '/conversion-formulas.js': ['conversion-formulas.js', 'text/javascript; charset=utf-8'],
  '/conversion-ratios.js': ['conversion-ratios.js', 'text/javascript; charset=utf-8'],
  '/unit-directory.js': ['unit-directory.js', 'text/javascript; charset=utf-8'],
  '/unit-import.js': ['unit-import.js', 'text/javascript; charset=utf-8'],
  '/stock-units.js': ['stock-units.js', 'text/javascript; charset=utf-8'],
  '/item-units.css': ['item-units.css', 'text/css; charset=utf-8'],
  '/item-import.js': ['item-import.js', 'text/javascript; charset=utf-8'],
  '/farm.css': ['farm.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
for (const name of ['accounting', 'accounting-menu', 'accounting-reports', 'accounting-parties', 'accounting-forms',
  'accounting-books', 'accounting-invoice', 'accounting-analytics', 'accounting-extensions', 'accounting-fx',
  'accounting-accruals', 'accounting-shares', 'accounting-banking', 'accounting-collections', 'accounting-setup',
  'accounting-performance', 'accounting-consolidation', 'accounting-import', 'accounting-matching',
  'accounting-audit', 'accounting-credit', 'accounting-feed', 'accounting-tax','invoice-currency','bank-fx',
  'accounting-lines','invoice-lines']) {
  routes['/' + name + '.js'] = [name + '.js', 'text/javascript; charset=utf-8'];
}
for (const name of ['main', 'reports', 'forms', 'units', 'accounting']) {
  routes['/i18n/' + name + '.json'] = ['i18n/' + name + '.json', 'application/json; charset=utf-8'];
}
function html(req, admin) {
  const language = /(?:^|;\s*)farmLanguage=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const { lang, dir, title, description, loading, noscript } = shell(language);
  const extra = admin
    ? '<meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/admin.css">'
    : '<link rel="stylesheet" href="/item-units.css"><link rel="stylesheet" href="/accounting.css"><link rel="stylesheet" href="/accounting-lines.css">';
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${description}"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/farm.css">${extra}<link rel="stylesheet" href="/choice-search.css"></head><body><div id="${admin ? 'admin-app' : 'app'}"><main class="loading">${loading}</main></div><noscript>${noscript}</noscript><script src="/${admin ? 'admin' : 'farm'}.js" type="module"></script></body></html>`;
}
export async function servePreview(req, res) {
  const url = new URL(req.url, 'http://' + req.headers.host);
  if (req.method !== 'GET') {
    res.writeHead(405);
    res.end();
    return;
  }
  const pathName = url.pathname.replace(/\/$/, '') || '/';
  const admin = adminPaths.includes(pathName);
  if (pathName === '/login' || farmPage(pathName) || admin) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html(req, admin));
    return;
  }
  const route = routes[url.pathname];
  if (route) {
    res.writeHead(200, { 'Content-Type': route[1], 'Cache-Control': 'no-cache' });
    res.end(await readFile(path.join(process.cwd(), 'public', route[0])));
    return;
  }
  res.writeHead(404);
  res.end('Not found');
}
