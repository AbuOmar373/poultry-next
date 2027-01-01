import { farmRoute } from '../../../public/farm-routes.js';
import { stockURL, extraStockViews, setupStockViews } from '../../../public/stock-routes.js';
import { stockApi } from '../_api/documents.js';
import { stockNavigation } from './menu.js';
import { createStockReports, reportTitles } from './reports.js';
import { createWarehouses } from './warehouses.js';
import { createCatalogue } from './catalogue.js';
import { createRequests } from './requests.js';
import { createApprovals } from './approvals.js';
import { mountNativeStock,nativeFieldDetails,nativeStockPayload } from './native-fields.js';
import { createFrappeSync } from './frappe-sync.js';
import { createStockCustomFields } from './custom-fields.js';
import { createInventoryDimensions } from './inventory-dimensions.js';
import { createMovements } from './movements.js';
import { createContractPurchases } from './contract-purchases.js';
import { createProduction } from './production.js';
import { createPayroll } from './payroll.js';
import { createShopFloor } from './shop-floor.js';
import { createTradeOrders } from './trade-orders.js';
import { createFulfilments } from './fulfilments.js';
import { createTools } from './tools.js';
import { createPutaway } from './putaway.js';
import { createAlternatives } from './alternatives.js';
import { createShipping } from './shipping.js';
import { createLandedCost } from './landed-cost.js';
import { createStandardCost } from './standard-cost.js';
import { createSupplyReports } from './supply-reports.js';
import { createStockSetup } from './setup.js';
import { createExtendedReports } from './extended-reports.js';
import { createReposting } from './reposting.js';
import { renderHome } from './home.js';

export function createStock(ui) {
  const { model } = ui;
  const { E, I } = ui.format;
  const { tr } = ui.i18n;
  const menu = stockNavigation(ui);
  const api = stockApi(ui.http.api);
  const warehouse = createWarehouses(ui), report = createStockReports(ui), catalogue = createCatalogue(ui);
  const production=createProduction(ui),fulfilments=createFulfilments(ui);
  const tradeOrders=createTradeOrders(ui,fulfilments);
  const shop=createShopFloor(ui);
  const customFields=createStockCustomFields(ui);
  const frappe=createFrappeSync(ui);
  const approvals=createApprovals(ui),inventoryDimensions=createInventoryDimensions(ui);
  const payroll=createPayroll(ui),contractPurchases=createContractPurchases(ui);
  const requests = createRequests(ui), movements = createMovements(ui,fulfilments), tools = createTools(ui);
  const putaway = createPutaway(ui), alternatives = createAlternatives(ui);
  const shipping = createShipping(ui);
  const standard=createStandardCost(ui),supply=createSupplyReports(ui);
  const cost=createLandedCost(ui), setup=createStockSetup(ui);
  const extended=createExtendedReports(ui), repost=createReposting(ui);
  function component(view) {
    if (view==='custom-fields') return customFields;
    if (view==='purchase-order' || view==='sales-order') return tradeOrders;
    if (view==='approvals') return approvals;
    if (view==='dimension-valuation') return inventoryDimensions;
    if (view==='subcontract-purchase') return contractPurchases;
    if (view==='payroll') return payroll;
    if (view==='work-order' || view==='subcontracting-order') return production;
    if (['workstation','job-card','employee'].includes(view)) return shop;
    if (view==='item-standard-cost') return standard;
    if (view==='unquoted-requests' || view==='bom-search') return supply;
    if (extraStockViews.has(view)) return extended;
    if (setupStockViews.has(view)) return setup;
    if (view==='landed-cost-voucher') return cost;
    if (['stock-closing-entry','repost-item-valuation','stock-reposting-settings'].includes(view)) return repost;
    if (Object.hasOwn(reportTitles(tr),view)) return report;
    if (['warehouse','warehouse-type'].includes(view)) return warehouse;
    if (['putaway-rule','warehouse-capacity'].includes(view)) return putaway;
    if (view==='item-alternative') return alternatives;
    if (['shipment','delivery-trip'].includes(view)) return shipping;
    if (['item','brand','item-attribute','item-prices','item-variants'].includes(view)) return catalogue;
    if (['material-request','pick-list','stock-reservation','reorder','delayed-orders'].includes(view)) return requests;
    if (['stock-entry','stock-reconciliation','purchase-receipt','delivery-note','stock-dimension'].includes(view)) return movements;
    return tools;
  }
  function link(view,label,params,classes='btn small',icon='') {
    return `<a class="${classes}" data-action="stock-link" href="${E(ui.routing.withPeriod(stockURL(view,params)))}">${icon?I(icon):''}${E(label)}</a>`;
  }
  function go(view,params) {
    const path = stockURL(view,params);
    if (!menu.allowed(path)) return;
    model.stockPath = path;
    model.translationView = null;
    model.page = 'stock';
    ui.routing.writeURL(ui.routing.withPeriod(path),true);
    ui.shell.draw();
    window.scrollTo(0,0);
  }
  function render() {
    if (!menu.allowed(model.stockPath)) model.stockPath='/stock';
    const view = menu.active();
    const params = new URLSearchParams(model.stockPath.split('?')[1]);
    const title = menu.sections().flatMap(s=>s.links).find(i=>i.view===view).label;
    const content = !view || view==='dashboard' ? renderHome(ui,view,params) : component(view).render(view,params);
    const crumb = view ? `<div class="stock-crumbs">${link('',tr('المخازن'),{},'','stock')}${I('arrow')}${E(title)}</div>` : '';
    return `<div class="stock-workspace">${crumb}${content}${view==='custom-fields'?frappe.render()+nativeFieldDetails(ui,params.get('type')):''}</div>`;
  }
  async function finish(request) {
    const result = await request;
    document.getElementById('dialog')?.close();
    await ui.workspace.refresh();
    if (result?.kind==='stock-approval' && result.status==='pending') {
      ui.widgets.toast(tr('أُحيل المستند للموافقة دون ترحيل.'));
      if (ui.permissions.finance()) go('approvals',{ref:result.code});
    } else ui.widgets.toast(tr('تم الحفظ بنجاح'));
    return result;
  }
  const save = body => finish(api.save(nativeStockPayload(body)));
  function handler(name) {
    if (name.startsWith('stock-frappe-')) return frappe;
    if (name.startsWith('stock-custom-')) return customFields;
    if (name.startsWith('stock-approval-')) return approvals;
    if (name.startsWith('stock-inventory-dimension-')) return inventoryDimensions;
    if (name.startsWith('stock-contract-purchase-')) return contractPurchases;
    if (name.startsWith('stock-production-')) return production;
    if (name.startsWith('stock-payroll-')) return payroll;
    if (name.startsWith('stock-shop-')) return shop;
    if (name.startsWith('stock-trade-')) return tradeOrders;
    if (name.startsWith('stock-fulfil-')) return fulfilments;
    if (name.startsWith('stock-standard-')) return standard;
    if (name.startsWith('stock-supply-')) return supply;
    if (name.startsWith('stock-voucher-')) return movements.vouchers;
    if (name.startsWith('stock-cost-')) return cost;
    if (name.startsWith('stock-setup-')) return setup;
    if (name.startsWith('stock-extra-')) return extended;
    if (name.startsWith('stock-repost-')) return repost;
    if (name.startsWith('stock-shipping-')) return shipping;
    if (name.startsWith('stock-putaway-')) return putaway;
    if (name.startsWith('stock-alternative-')) return alternatives;
    if (name.startsWith('stock-warehouse-')) return warehouse;
    if (name.startsWith('stock-catalogue-')) return catalogue;
    if (name.startsWith('stock-report-')) return report;
    if (name.startsWith('stock-request-')) return requests;
    if (name.startsWith('stock-move-')) return movements;
    return tools;
  }
  function action(name,value,el) {
    if (name==='stock-link') {
      const route=farmRoute(el.pathname+el.search);
      if (route?.page==='stock') return go(el.pathname.split('/')[2],route.params);
      return;
    }
    if (model.page !== 'stock') return;
    if (name==='stock-print') return window.print();
    if (name==='stock-refresh') return ui.workspace.refresh();
    return handler(name).action(name,value,el);
  }
  function submit(form,raw,submitter) {
    if (form.id==='stock-filters') return go(menu.active(),raw);
    return handler(form.id).submit(form,raw,submitter);
  }
  function dialog(name,value,preset) {
    const result=handler(name).dialog(name,value,preset);
    const mount=()=>mountNativeStock(ui,menu.active());
    if (result?.then) return result.then(value=>{mount();return value;});
    mount();
    return result;
  }
  function restore(previous) {
    const form = document.getElementById(previous.id);
    if (!form) return;
    if (previous.id.startsWith('stock-approval-')) approvals.restore?.(form,previous);
    if (previous.id.startsWith('stock-inventory-dimension-')) inventoryDimensions.restore?.(form,previous);
    if (previous.id.startsWith('stock-production-')) production.restore(form,previous);
    if (previous.id.startsWith('stock-shop-')) shop.restore(form,previous);
    if (previous.id.startsWith('stock-trade-')) tradeOrders.restore(form,previous);
    if (previous.id.startsWith('stock-fulfil-')) fulfilments.restore(form,previous);
    if (previous.id==='stock-voucher-edit') form.restoreLines(previous);
    if (previous.id==='stock-supply-bom') form.restoreLines(previous);
    if (previous.id === 'stock-extra-product') extended.restore(form,previous);
    if (previous.id === 'stock-cost-new') cost.restore(form,previous);
    if (previous.id === 'stock-request-form') requests.restore(form,previous);
    form.restoreDefinitions?.(previous);
    form.restoreCustom?.(previous);
    if (previous.dataset.stale || ['version','original','orderVersion','customVersion'].some(key=>form.dataset[key] !== previous.dataset[key])) {
      form.dataset.stale='yes';
      for (const button of form.querySelectorAll('button[type=submit]')) button.disabled=true;
      form.querySelector('.form-error').textContent=tr('تغيّر المستند. انسخ مسودتك ثم أعد فتح المستند لمراجعة التعديلات.');
    }
  }
  return {...menu,render,link,go,action,submit,dialog,restore,save,payroll:api.payroll,note:(...args)=>finish(api.note(...args))};
}
