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

test('لكل صفحة عنوان مباشر مستقل في المزرعة والإدارة وخادم المعاينة', async () => {
  const routes = [...pages.map(pagePath), ...[...accountingViews].map(view => '/accounts/' + view),
    '/dashboard', '/login', ...adminPaths];
  assert.equal(new Set(routes).size, routes.length);
  for (const page of pages) assert.equal(farmPage(pagePath(page)), page);
  for (const url of [...routes, '/wrong', '/accounts/wrong', '/admin/wrong', '/farm-routes.js', '/admin-routes.js']) {
    let status, body;
    await servePreview({ method: 'GET', url, headers: { host: 'localhost:3001' } }, {
      writeHead(code) { status = code; },
      end(content) { body = content; },
    });
    if (url.endsWith('wrong')) assert.equal(status, 404);
    else {
      assert.equal(status, 200, url);
      if (!url.endsWith('.js')) assert.ok(body.includes(adminPaths.includes(url) ? '/admin.js' : '/farm.js'), url);
    }
  }
});

test('تستعيد الروابط السجل والتبويب وفترة التقرير ووضع التدريب', () => {
  const context = new URLSearchParams('mode=demo&month=2026-06&password=secret&next=other');
  const href = workspaceURL('/items?code=F01#uom', context);
  assert.equal(href, '/items?code=F01&mode=demo&month=2026-06#uom');
  for (const url of [
    href, '/settings?view=translations', '/reports?tab=journal&flock=F01&account=111&month=2026-06',
    '/accounts/general-ledger?account=111&from=2026-04&mode=demo&month=2026-06',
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
  assert.equal(farmRoute('/reports?tab=constructor&month=2026-13&mode=other').url, '/reports');
  assert.equal(farmRoute('/accounts/general-ledger?from=2026-13&account=bad&token=test').url, '/accounts/general-ledger');
  assert.equal(farmRoute('/accounts/constructor'), null);
  assert.equal(farmRoute('/accounts/general-ledger/more'), null);
  assert.equal(adminReturnURL('/admin/email-log?recipient=email&status=failed&page=0'), '/admin/email-log?status=failed');
  assert.equal(adminReturnURL('/admin/renewal-history?from=2026-02-30&to=2026-03-01'), '/admin/renewal-history?to=2026-03-01');
});
