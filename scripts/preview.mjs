import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { shell } from '../lib/shell.mjs';
import { startupMark } from '../lib/startup-mark.mjs';
import { farmPage } from '../public/farm-routes.js';
import { adminPaths } from '../public/admin-routes.js';

// Resolve assets once from trusted directory entries. Request paths are lookup
// keys only, never filesystem paths. Keep Next pages, JSX and server code private.
const routes = new Map();
const publicDir = path.resolve(import.meta.dirname, '../public');
const appDir = path.resolve(import.meta.dirname, '../app');
const javascript = 'text/javascript; charset=utf-8';
for (const file of await readdir(publicDir, { withFileTypes: true })) {
  if (!file.isFile() || !/^[a-z][a-z0-9-]*\.js$/.test(file.name)) continue;
  const asset = [path.join(publicDir, file.name), javascript];
  routes.set('/' + file.name, asset);
  routes.set('/public/' + file.name, asset);
}
const browserModule = /^(?:[a-z0-9-]+\/)*_(?:client|api|components)\/(?:[a-z0-9-]+\/)*[a-z][a-z0-9-]*\.js$/;
for (const file of await readdir(appDir, { withFileTypes: true, recursive: true })) {
  if (!file.isFile()) continue;
  if (/^(?:page|layout|route|server)\.js$/.test(file.name)) continue;
  const absolute = path.join(file.parentPath, file.name);
  const relative = path.relative(appDir, absolute).split(path.sep).join('/');
  if (relative.startsWith('api/') || !browserModule.test(relative)) continue;
  routes.set('/app/' + relative, [absolute, javascript]);
}
// Preview serves native modules without Next's bundler. Expose only the
// browser builds used by the statement importer and its PDF worker.
const statementAssets = new Map([
  ['exceljs/dist/exceljs.bare.min.js', '/vendor/bank-excel.js'],
  ['pdfjs-dist/build/pdf.mjs', '/vendor/bank-pdf.mjs'],
  ['pdfjs-dist/build/pdf.worker.min.mjs', '/vendor/bank-pdf-worker.mjs'],
]);
for (const [module, url] of statementAssets) routes.set(url, [new URL(import.meta.resolve(module)), javascript]);
const farmStyles = ['stock', 'stock-warehouses', 'stock-reports', 'item-units', 'accounting', 'accounting-lines', 'accounting-ledger',
  'accounting-bank-feed', 'accounting-bank-editor', 'accounting-bank-directory', 'accounting-reconciliation', 'accounting-bank-entry-expanded',
  'accounting-clearance-summary',
  'accounting-sales-tax',
  'accounting-cheques', 'accounting-cheque-print',
  'accounting-cheque-templates', 'accounting-cheque-position', 'accounting-cheque-scan',
  'accounting-bank-import', 'accounting-bank-rules'];
for (const name of ['farm', 'admin', 'choice-search', 'mobile-sheets', ...farmStyles]) {
  routes.set('/' + name + '.css', [path.join(publicDir, name + '.css'), 'text/css; charset=utf-8']);
}
for (const name of ['main', 'reports', 'forms', 'units', 'accounting']) {
  routes.set('/i18n/' + name + '.json', [path.join(publicDir, 'i18n', name + '.json'), 'application/json; charset=utf-8']);
}
routes.set('/favicon.svg', [path.join(publicDir, 'favicon.svg'), 'image/svg+xml']);
for (const weight of [400, 500, 600, 700]) {
  const file = `ibm-plex-sans-arabic-${weight}.woff2`;
  routes.set('/fonts/' + file, [path.join(publicDir, 'fonts', file), 'font/woff2']);
}

function html(req, admin) {
  const language = /(?:^|;\s*)farmLanguage=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const { lang, dir, title, description, loading, noscript } = shell(language);
  const extra = admin
    ? '<meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/admin.css">'
    : farmStyles.map(name => `<link rel="stylesheet" href="/${name}.css">`).join('');
  const startup = `<div class="startup" role="status" aria-label="${loading}">${startupMark}</div>`;
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${description}"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/farm.css">${extra}<link rel="stylesheet" href="/choice-search.css"><link rel="stylesheet" href="/mobile-sheets.css" media="screen and (max-width: 720px)"></head><body><div id="${admin ? 'admin-app' : 'app'}">${startup}</div><noscript>${noscript}</noscript><script src="/${admin ? 'admin' : 'farm'}.js" type="module"></script></body></html>`;
}
export async function servePreview(req, res) {
  if (req.method !== 'GET') {
    res.writeHead(405);
    res.end();
    return;
  }
  // Match the raw path so dot segments cannot resolve to a different asset.
  const [pathname] = req.url.split(/[?#]/, 1);
  const pathName = pathname.replace(/\/$/, '') || '/';
  const admin = adminPaths.includes(pathName);
  if (pathName === '/login' || farmPage(pathName) || admin) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html(req, admin));
    return;
  }
  const route = routes.get(pathname);
  if (route) {
    res.writeHead(200, { 'Content-Type': route[1], 'Cache-Control': 'no-cache' });
    let body = await readFile(route[0]);
    if (pathname === '/app/accounts/_components/banking/statement-files.js') {
      body = body.toString();
      for (const [module, url] of statementAssets) body = body.replace(module, url);
    }
    if (pathname === '/vendor/bank-excel.js') body = body.toString() + '\nexport default globalThis.ExcelJS;\n';
    res.end(body);
    return;
  }
  res.writeHead(404);
  res.end('Not found');
}
