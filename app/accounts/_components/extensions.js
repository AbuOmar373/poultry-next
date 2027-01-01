import * as fx from './banking/foreign-currency.js';
import * as shares from './ledger/shares.js';
import * as accruals from './ledger/accruals.js';
import * as collections from './parties/collections.js';
import * as setup from './ledger/templates.js';
import * as banking from './banking/instruments.js';
import * as performance from './reports/performance.js';
import * as consolidation from './reports/consolidation.js';
import * as imports from './ledger/imports.js';
import * as audit from './reports/audit.js';
import * as credit from './parties/credit.js';
import * as feed from './banking/feed.js';
import * as ba from './banking/account-directory.js';
import * as br from './banking/reconciliation.js';
import * as tax from './invoices/e-invoicing.js';
import * as lines from './invoices/lines.js';
import * as co from './ledger/company.js';
import * as fy from './ledger/fiscal-years.js';
import * as pconfig from './ledger/professional-setup.js';
import * as ptax from './ledger/professional-tax.js';
import * as wh from './ledger/withholding-categories.js';
import * as trule from './ledger/tax-rules.js';
import * as itpl from './ledger/item-tax-templates.js';
import * as stax from './ledger/sales-tax-templates.js';
import * as bdoc from './ledger/budget-documents.js';
import * as bcommit from './ledger/budget-commitments.js';
import * as pbudget from './ledger/professional-budget.js';
import * as md from './ledger/monthly-distribution.js';
import * as mdtarget from './ledger/distribution-target.js';
import * as ac from './ledger/category-directory.js';
import * as ad from './ledger/dimension-directory.js';
import * as cc from './ledger/center-editor.js';
import * as cca from './ledger/cost-center-allocation.js';
import * as policy from './ledger/policy.js';
import * as costitem from './ledger/cost-items.js';

const extensions = { lines, tax, feed, fx, collections, credit, audit, setup, performance, accruals, shares, banking, consolidation, import: imports };
const handlers = { ...extensions, co, fy, pconfig, ptax, wh, trule, stax, itpl, ptpl:stax, pbudget, ac, ad, cc, cca, md, mdtarget, bdoc, bcommit, policy, costitem, ba, br };
const pages = new Map([['cost-items', costitem]]);
for (const extension of Object.values(extensions)) {
  for (const view of Object.keys(extension.menu(key => key)[2])) pages.set(view, extension);
}

export { extensionMenus } from './extension-menus.js';
export const extensionTypes = tr => Object.assign({}, ...Object.values(extensions).map(ext => ext.types?.(tr)));
export const extensionPage = view => pages.get(view);
export function extensionFor(action) {
  if (action==='acc-setup-cost_center') return cc;
  if (action==='acc-pbudget-distribution') return md;
  if (action==='acc-pbudget-allocation') return cca;
  const name = action.split('-')[1];
  return Object.hasOwn(handlers, name) ? handlers[name] : undefined;
}
