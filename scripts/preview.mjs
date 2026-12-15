import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { shell } from '../lib/shell.mjs';
import { handle } from '../lib/server.mjs';
const port = Number(process.env.PORT || 3000),
  host = '127.0.0.1';
const routes = {
  '/renewal-export.js': ['renewal-export.js', 'text/javascript; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/farm.js': ['farm.js', 'text/javascript; charset=utf-8'],
  '/farm.css': ['farm.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
for (const name of ['main', 'reports', 'forms']) {
  routes['/i18n/' + name + '.json'] = ['i18n/' + name + '.json', 'application/json; charset=utf-8'];
}
function html(req, admin) {
  const language = /(?:^|;\s*)farmLanguage=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const { lang, dir, title, description, loading, noscript } = shell(language);
  const extra = admin
    ? '<meta name="robots" content="noindex,nofollow"><link rel="stylesheet" href="/admin.css">'
    : '';
  return `<!doctype html><html lang="${lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><meta name="description" content="${description}"><link rel="icon" href="/favicon.svg"><link rel="stylesheet" href="/farm.css">${extra}</head><body><div id="${admin ? 'admin-app' : 'app'}"><main class="loading">${loading}</main></div><noscript>${noscript}</noscript><script src="/${admin ? 'admin' : 'farm'}.js" defer></script></body></html>`;
}
createServer(async (req, res) => {
  try {
    if (!['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host)) {
      res.writeHead(403);
      res.end('Forbidden host');
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    const url = new URL(req.url, 'http://' + req.headers.host);
    if (url.pathname.startsWith('/api/')) {
      let body;
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const chunks = [];
        let length = 0;
        for await (const c of req) {
          length += c.length;
          if (length > 1024 * 1024) {
            res.writeHead(413);
            res.end();
            return;
          }
          chunks.push(c);
        }
        body = Buffer.concat(chunks);
      }
      const abort = new AbortController();
      res.once('close', () => {
        if (!res.writableFinished) abort.abort();
      });
      const request = new Request(url, { method: req.method, headers: req.headers, body, signal: abort.signal });
      const response = await handle(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      await pipeline(response.body, res, { signal: abort.signal });
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405);
      res.end();
      return;
    }
    if (['/', '/admin', '/admin/'].includes(url.pathname)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html(req, url.pathname !== '/'));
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
  } catch (err) {
    if (res.destroyed || res.writableEnded) return;
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('تعذر تنفيذ الطلب');
    console.error(err);
  }
}).listen(port, host, () =>
  console.log(
    `بيّاض — http://localhost:${port}\nواجهة محلية مشتركة مع مشروع Next.js. لا تعرض هذا الخادم على الإنترنت.`,
  ),
);
