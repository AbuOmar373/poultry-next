import { fail } from './engine.mjs';
import { enabledCenter } from '../public/center-options.js';

function inactiveCenters(events) {
  return new Set(events.filter(e => e.type === 'cost_center' && !enabledCenter(e)).map(e => e.ref));
}

function checkDocument(inactive, document) {
  function check(ref) {
    if (ref && inactive.has(ref)) fail('مركز التكلفة معطّل. اختر مركزًا نشطًا.');
  }
  function checkRow(row) {
    check(row.center);
    for (const target of row.centerAllocation ?? []) check(target.center);
  }
  if (document.type === 'cost_center') check(document.parentCenter);
  checkRow(document);
  for (const row of document.lines ?? []) checkRow(row);
  for (const tax of document.postedSalesTax ?? document.postedPurchaseTax ?? [])
    for (const row of tax.rows) checkRow(row);
  check(document.postedCompanyAccounts?.depreciationCostCenter);
}

// Drafts may be incomplete. Reject explicitly disabled links without
// requiring the full posting checks until the document is submitted.
export function checkCenterSelection(events, document) {
  checkDocument(inactiveCenters(events), document);
}

// Run only on new writes. Historical vouchers and their original splits
// remain reproducible after a center is disabled or merged. Generated legs
// (returns, credit notes, etc.) can inherit centers absent in the input.
export function checkCenterPostings(data, ledger, added) {
  const inactive = inactiveCenters(data.events);
  if (!inactive.size) return;
  for (const event of data.events) {
    if (!added.has(event.ref)) continue;
    if (event.type==='cost_center' && event.disabled && added.has(event.parentCenter)) continue;
    checkDocument(inactive,event);
  }
  for (const entry of ledger.journal) if (added.has(entry.ref)) checkDocument(inactive, entry);
}
