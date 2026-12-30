import assert from 'node:assert/strict';
import test from 'node:test';
import { farmPage, farmRoute, loginStep, pagePath, workspaceURL } from '../public/farm-routes.js';
import { adminPaths, adminReturnURL } from '../public/admin-routes.js';
import { servePreview } from '../scripts/preview.mjs';
import { accountingViews } from '../public/accounting-menu.js';

const pages = [
  'dashboard', 'assets', 'flocks', 'inventory', 'items', 'item-groups', 'units',
  'unit-categories', 'unit-conversions', 'daily', 'sales', 'accounts', 'reports',
  'audit', 'subscription', 'settings',
];

async function preview(url, method = 'GET') {
  const result = {};
  await servePreview({ method, url, headers: { host: 'localhost:3001' } }, {
    writeHead(status, headers) { Object.assign(result, { status, headers }); },
    end(content) { result.body = content?.toString(); },
  });
  return result;
}

test('لكل صفحة عنوان مباشر مستقل في المزرعة والإدارة وخادم المعاينة', async () => {
  const routes = [...pages.map(pagePath), ...[...accountingViews].map(view => '/accounts/' + view),
    '/dashboard', '/login', ...adminPaths];
  assert.equal(new Set(routes).size, routes.length);
  for (const page of pages) assert.equal(farmPage(pagePath(page)), page);
  for (const url of [...routes, '/wrong', '/accounts/wrong', '/admin/wrong', '/farm-routes.js', '/admin-routes.js']) {
    const { status, body } = await preview(url);
    if (url.endsWith('wrong')) assert.equal(status, 404);
    else {
      assert.equal(status, 200, url);
      if (!url.endsWith('.js')) assert.ok(body.includes(adminPaths.includes(url) ? '/admin.js' : '/farm.js'), url);
    }
  }
});

test('تخدم المعاينة ملفات المزرعة والإدارة وكل ما تستورده من الأقسام والمكتبات المشتركة', async () => {
  const scripts = new Set(['/farm.js', '/admin.js']);
  for (const url of scripts) {
    const { status, headers, body } = await preview(url);
    assert.equal(status, 200, url);
    assert.equal(headers['Content-Type'], 'text/javascript; charset=utf-8', url);
    // Follow static imports, re-exports and lazy imports as the browser resolves them.
    for (const [, specifier] of body.matchAll(/\b(?:from\s+|import\s*(?:\(\s*)?)['"]([^'"]+\.js)['"]/g)) {
      assert.match(specifier, /^(?:\.{1,2})?\//, url);
      scripts.add(new URL(specifier, 'http://localhost' + url).pathname);
    }
  }
  for (const path of [
    '/app/items/_components/items.js', '/app/items/_api/items.js',
    '/app/units/_components/unit-import.js', '/app/accounts/_components/banking/statements.js',
    '/public/search-text.js',
  ]) assert.ok(scripts.has(path), path);
  assert.deepEqual(await preview('/public/search-text.js?v=1'), await preview('/search-text.js'));
});

test('تخدم المعاينة أوزان خط الواجهة محليًا', async () => {
  const { body: css } = await preview('/farm.css');
  assert.match(css, /IBM Plex Sans Arabic/);
  const fonts = [...css.matchAll(/url\(["']?(\/fonts\/[^"')]+\.woff2)/g)];
  assert.equal(fonts.length, 4);
  for (const [, path] of fonts) {
    const { status, headers, body } = await preview(path);
    assert.equal(status, 200, path);
    assert.equal(headers['Content-Type'], 'font/woff2');
    assert.equal(body.slice(0, 4), 'wOF2');
  }
});

test('تحجب المعاينة ملفات الخادم وصفحات Next.js والمسارات خارج الملفات المسموحة', async () => {
  for (const path of [
    '/app/page.js', '/app/layout.js', '/app/items/page.js', '/app/language.js', '/app/farm-assets.js',
    '/app/_components/FarmPage.js', '/app/api/route.js', '/app/items/_api/missing.js',
    '/lib/server.mjs', '/backend/dist/main.js', '/package.json', '/public/.env.local',
    '/app/items/_api/../../language.js', '/public/../farm.js', '/public/%2e%2e/farm.js',
    '/app/%2e%2e%2fpublic/farm.js', '/app/items/_components/..\\page.js',
  ]) assert.equal((await preview(path)).status, 404, path);
  assert.equal((await preview('/app/items/_api/items.js', 'POST')).status, 405);
});

test('تحمّل المعاينة قارئ الكشف وعامل PDF من الملفات المسموح بها محليًا', async () => {
  const {body} = await preview('/app/accounts/_components/banking/statement-files.js');
  for (const file of ['/vendor/bank-excel.js', '/vendor/bank-pdf.mjs', '/vendor/bank-pdf-worker.mjs']) {
    assert(body.includes(file));
    const asset=await preview(file);
    assert.equal(asset.status,200);
    assert.equal(asset.headers['Content-Type'],'text/javascript; charset=utf-8');
  }
  assert.equal((await preview('/vendor/../package.json')).status,404);
  assert.equal((await preview('/vendor/pdfjs-dist/package.json')).status,404);
});

test('تستعيد الروابط السجل والتبويب وفترة التقرير', () => {
  const context = new URLSearchParams('mode=live&month=2026-06&password=secret&next=other');
  const href = workspaceURL('/items?code=F01#uom', context);
  assert.equal(href, '/items?code=F01&month=2026-06#uom');
  for (const url of [
    href, '/settings?view=translations', '/reports?tab=journal&flock=F01&account=111&month=2026-06',
    '/accounts/general-ledger?account=111&from=2026-04&month=2026-06',
    '/accounts/settings?desk=professional&section=fiscal-year&month=2026-06',
    '/accounts/trial-balance?desk=professional',
    '/accounts/purchase-invoices?party=xyz&status=unpaid&period=all',
    '/unit-conversions?category=mass&from=kg&to=gram', '/units?new=1&category=mass',
  ]) assert.equal(farmRoute(url).url, url);
  assert.equal(workspaceURL(href, new URLSearchParams()), '/items?code=F01#uom');
  assert.equal(loginStep('?step=register'), 'register');
  assert.equal(loginStep('?step=reset-password'), 'login');
  assert.equal(adminReturnURL('/admin/plans?edit=monthly'), '/admin/plans?edit=monthly');
  assert.equal(adminReturnURL('/admin/farms?subscription=farm-01'), '/admin/farms?subscription=farm-01');
});

test('ترفض وجهات العودة الخارجية والمسارات المجهولة وتحذف القيم غير الصالحة والحقول الخاصة', () => {
  for (const url of ['//example.test', 'https://example.test/admin', '/\\example.test', '/api/session',
    '/not-found', '/admin/constructor', '/__proto__', '/login?next=/reports', null]) {
    assert.equal(farmRoute(url), null);
    assert.equal(adminReturnURL(url), null);
  }
  assert.equal(farmRoute('/settings?view=secret&password=secret&email=a&code=123#x').url, '/settings');
  assert.equal(farmRoute('/reports?tab=constructor&month=2026-13&mode=other').url, '/');
  for (const mode of ['demo', 'live&mode=demo', 'demo&mode=live']) {
    const url = '/items?code=F01&mode=' + mode + '#uom';
    assert.equal(farmRoute(url).url, '/');
    assert.equal(workspaceURL(url, new URLSearchParams()), '/');
  }
  assert.equal(farmRoute('/accounts/general-ledger?from=2026-13&account=bad&token=test').url, '/accounts/general-ledger');
  assert.equal(farmRoute('/accounts/settings?desk=other&section=company').url, '/accounts/settings');
  assert.equal(farmRoute('/accounts/budget?desk=professional&section=company').url, '/accounts/budget?desk=professional');
  assert.equal(farmRoute('/accounts/constructor'), null);
  assert.equal(farmRoute('/accounts/general-ledger/more'), null);
  assert.equal(adminReturnURL('/admin/email-log?recipient=email&status=failed&page=0'), '/admin/email-log?status=failed');
  assert.equal(adminReturnURL('/admin/renewal-history?from=2026-02-30&to=2026-03-01'), '/admin/renewal-history?to=2026-03-01');
});
