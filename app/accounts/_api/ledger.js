import { readTracking } from '../../stock/_components/tracking.js';
import { chartPayload } from '../_components/ledger/chart-dialog.js';
import { statementPayload } from '../_components/banking/statements.js';
import { allocationEvent } from '../_components/banking/allocations.js';
import { collectDimensions, collectRowDimensions } from '../../../public/accounting-dimensions.js';

export const journalIndices = form => Array.from(form.querySelectorAll('[data-line]'), row => Number(row.dataset.line));

// Send decimal strings, never client-calculated balances or a trusted reversal amount.
export function accountingPayload(form, raw) {
  if (form.id === 'acc-settings') return ['accounting/settings', { ...raw, version: Number(form.dataset.version) }];
  if (form.id === 'acc-statement') return ['accounting/clearances', statementPayload(form)];
  if (form.id === 'acc-account' || form.id.startsWith('acc-coa-')) return chartPayload(form,raw);
  if (form.id === 'acc-budget') return ['accounting/budget', {
    version: Number(form.dataset.version),
    targets: Object.entries(raw).filter(([key, v]) => key.startsWith('target-') && v !== '')
      .map(([key, amount]) => ({ account: key.slice(7), amount })),
  }];
  const { ref, date, note } = raw;
  const event = { ref, date, note };
  const value = form.dataset.value;
  if (form.id === 'acc-journal') {
    event.type = value === 'template' ? 'journal_template' : 'journal';
    if (value === 'template') event.name = raw.name;
    if (value.startsWith('use:')) event.journalTemplate = value.slice(4);
    event.lines = journalIndices(form).map(i => ({ account: raw['account' + i], debit: raw['debit' + i],
      credit: raw['credit' + i], ...collectRowDimensions(raw,i) }));
  } else if (form.id === 'acc-transfer') {
    event.type = 'journal';
    event.transfer = true;
    event.lines = [{ account: raw.destination, debit: raw.amount }, { account: raw.source, credit: raw.amount }];
  } else if (form.id === 'acc-reverse') {
    event.type = 'reverse_journal';
    event.journalRef = value;
  } else if (form.id === 'acc-return') {
    event.type = 'return_item';
    const tracking=readTracking(form);
    if (tracking.length) event.tracking=tracking;
    event.invoice = value;
    event.qty = raw.qty;
    if (raw.refundAmount) Object.assign(event, { refundAmount:raw.refundAmount, cashAccount:raw.cashAccount });
  } else if (form.id === 'acc-clear') {
    event.type = 'clearance';
    const [cashAccount, transactionRef, lineNo] = JSON.parse(value);
    Object.assign(event, { cashAccount, transactionRef });
    if (lineNo !== undefined) event.lineNo = lineNo;
    if (raw.allocatedAmount !== undefined)
      return ['event', { event:allocationEvent(form, { ...event, allocatedAmount:raw.allocatedAmount }) }];
  }
  if (event.type === 'journal') {
    if (raw.center) event.center = raw.center;
    if (raw.book) event.book = raw.book;
    if (raw.project) event.project = raw.project;
    Object.assign(event, collectDimensions(raw));
  }
  return ['event', { event }];
}

export function importEntries(kind, rows) {
  return ['accounting/import', { kind, rows }];
}

export function reconcilePayments(date, entries) {
  return ['accounting/reconcile', { date, entries }];
}
