import {invoiceTemplates,taxCategoryKey} from './sales-tax-templates.js';

// Shared between the invoice editor and the transaction that creates the
// voucher. Never look up a rule again when replaying a posted invoice.
export function invoiceTax(state, header, line = header) {
  const {professional=[]} = state;
  const { type, date } = header;
  if (!date || !['sale', 'purchase'].includes(type)) return;
  const item = !line.product || line.product === 'item' ? String(line.item ?? '').trim() : '';
  const party = String(header.party ?? '').trim();
  const templates = state.taxSources ?? invoiceTemplates(state);
  let best;
  for (const row of professional) {
    if (row.disabled || row.appliesTo !== type || (row.fromDate && date < row.fromDate) ||
        (row.toDate && date > row.toDate) || (row.item && row.item !== item)) continue;
    if (row.kind === 'item-tax') return row;
    if (row.kind !== 'tax-rule') continue;
    if (row.party && (header.partyKey && row.partyKey ? header.partyKey !== row.partyKey : row.party !== party)) continue;
    const source = templates.find(t => t.type === 'tax_template' && !t.voided &&
      t.ref === row.template && t.date <= date && t.appliesTo === type);
    if (!source) continue;
    // More specific conditions win before numeric priority.
    const specificity = Number(!!row.party) + Number(!!row.item);
    if (!best || specificity > best.specificity ||
        (specificity === best.specificity && row.priority > best.priority))
      best = { ...row, specificity, percent:source.percent,source };
  }
  if (best) return best;
  const field=type==='purchase'?'purchaseTaxCategory':'salesTaxCategory';
  const category = item && taxCategoryKey(state.items?.find(i=>i.code===item)?.[field]);
  const available = templates.filter(t=>t.appliesTo===type && t.date<=date);
  const source = (category && available.find(t=>taxCategoryKey(t.taxCategory)===category)) || available.find(t=>t.isDefault);
  if (source) return {...source,kind:'automatic',template:source.code,source};
}

export const taxRevision = rule => rule.kind + '/' + rule.code + '/' + rule.version +
  (rule.kind==='tax-rule' && rule.source?.version ? '/'+rule.source.version : '');
