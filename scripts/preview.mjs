import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { shell } from '../lib/shell.mjs';
const routes = {
  '/renewal-export.js': ['renewal-export.js', 'text/javascript; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/farm.js': ['farm.js', 'text/javascript; charset=utf-8'],
  '/items.js': ['items.js', 'text/javascript; charset=utf-8'],
  '/item-groups.js': ['item-groups.js', 'text/javascript; charset=utf-8'],
  '/units.js': ['units.js', 'text/javascript; charset=utf-8'],
  '/unit-categories.js': ['unit-categories.js', 'text/javascript; charset=utf-8'],
  '/unit-conversions.js': ['unit-conversions.js', 'text/javascript; charset=utf-8'],
  '/conversion-factors.js': ['conversion-factors.js', 'text/javascript; charset=utf-8'],
  '/unit-directory.js': ['unit-directory.js', 'text/javascript; charset=utf-8'],
  '/unit-import.js': ['unit-import.js', 'text/javascript; charset=utf-8'],
  '/stock-units.js': ['stock-units.js', 'text/javascript; charset=utf-8'],
  '/item-units.css': ['item-units.css', 'text/css; charset=utf-8'],
  '/item-import.js': ['item-import.js', 'text/javascript; charset=utf-8'],
  '/farm.css': ['farm.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
for (const name of ['main', 'reports', 'forms', 'units']) {
  routes['/i18n/' + name + '.json'] = ['i18n/' + name + '.json', 'application/json; charset=utf-8'];
}
function html(req, admin) {
  const language = /(?:^|;\s*)farmLanguage=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const { lang, dir, title, description, loading, noscript } = shell(language);
  const extra = admin
    ? '<meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/admin.css">'
    : '<link rel="stylesheet" href="/item-units.css">';
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${description}"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/farm.css">${extra}</head><body><div id="${admin ? 'admin-app' : 'app'}"><main class="loading">${loading}</main></div><noscript>${noscript}</noscript><script src="/${admin ? 'admin' : 'farm'}.js" ${admin ? 'defer' : 'type="module"'}></script></body></html>`;
}
export async function servePreview(req, res) {
  const url = new URL(req.url, 'http://' + req.headers.host);
  if (req.method !== 'GET') {
    res.writeHead(405);
    res.end();
    return;
  }
  if (['/', '/login', '/admin', '/items', '/item-groups', '/units', '/unit-categories', '/unit-conversions']
    .includes(url.pathname.replace(/\/$/, '') || '/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html(req, url.pathname.startsWith('/admin')));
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
