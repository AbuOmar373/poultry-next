import * as fx from './accounting-fx.js';
import * as shares from './accounting-shares.js';
import * as accruals from './accounting-accruals.js';
import * as collections from './accounting-collections.js';
import * as setup from './accounting-setup.js';
import * as banking from './accounting-banking.js';
import * as performance from './accounting-performance.js';
import * as consolidation from './accounting-consolidation.js';
import * as imports from './accounting-import.js';
import * as audit from './accounting-audit.js';
import * as credit from './accounting-credit.js';
import * as feed from './accounting-feed.js';
import * as tax from './accounting-tax.js';
import * as lines from './accounting-lines.js';

const extensions = { lines, tax, feed, fx, collections, credit, audit, setup, performance, accruals, shares, banking, consolidation, import: imports };
const pages = new Map();
for (const extension of Object.values(extensions)) {
  for (const view of Object.keys(extension.menu(key => key)[2])) pages.set(view, extension);
}

export const extensionMenus = tr => Object.values(extensions).map(ext => ext.menu(tr));
export const extensionTypes = tr => Object.assign({}, ...Object.values(extensions).map(ext => ext.types?.(tr)));
export const extensionPage = view => pages.get(view);
export function extensionFor(action) {
  const name = action.split('-')[1];
  return Object.hasOwn(extensions, name) ? extensions[name] : undefined;
}
