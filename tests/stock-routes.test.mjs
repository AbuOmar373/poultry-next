import assert from 'node:assert/strict';
import test from 'node:test';
import { stockMenu } from '../app/stock/_components/menu.js';
import { farmRoute, workspaceURL } from '../public/farm-routes.js';
import { stockURL, stockViews } from '../public/stock-routes.js';

test('كل رابط مخازن مسجل مرة واحدة ويحفظ الشهر دون تسريب مرشحات الحسابات',()=>{
  const links=financial=>stockMenu(String,financial).flatMap(group=>group.links.map(row=>row.view));
  const views=links(true).filter(path=>path && !path.startsWith('/'));
  assert.equal(views.length,stockViews.size);
  assert.deepEqual(new Set(views),stockViews);
  for (const view of ['',...views]) {
    const location=stockURL(view,{location:'MAIN',term:'مخزن 1',desk:'professional'});
    const url=workspaceURL(location,new URLSearchParams({month:'2025-02'}));
    assert.equal(farmRoute(url).page,'stock');
    assert.equal(farmRoute(url).url,url);
    assert.ok(!url.includes('desk'));
  }
  const warehouse=links(false);
  for (const view of ['item-prices','stock-audit','cogs-by-group','packing-slip','shipment','delivery-trip','stock-dimension','employee','payroll','subcontract-purchase','approvals','dimension-valuation','purchase-order','sales-order'])
    assert.ok(!warehouse.includes(view),view);
  for (const view of ['stock-ledger','stock-balance','warehouse','material-request','pick-list','stock-trace-balance'])
    assert.ok(warehouse.includes(view),view);
  assert.equal(farmRoute('/stock/dashboard?board=budget&year=2025').url,'/stock/dashboard');
  assert.equal(farmRoute('/stock/stock-entry?mode=demo').url,'/');
  assert.equal(farmRoute('/stock/no-such-view'),null);
  assert.equal(farmRoute('/stock//stock-ledger'),null);
  assert.equal(farmRoute('https://example.org/stock'),null);
  assert.equal(farmRoute('/stock/stock-ledger?ref=SO%0A1&from=2025-02-29').url,'/stock/stock-ledger');
  assert.equal(farmRoute('/stock/traceability?serial=N1').url,'/stock/traceability?serial=N1');
  assert.equal(farmRoute('/accounts/professional').page,'accounts');
  assert.equal(farmRoute('/inventory').page,'inventory');
});
