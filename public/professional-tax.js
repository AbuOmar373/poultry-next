import {invoiceTemplates,taxCategoryKey} from './sales-tax-templates.js';
import {taxAddressFields as taxRuleAddressFields,taxGroupField} from './tax-rule-details.js';
import {invoiceItemCode} from './sale-products.js';

export const taxRuleGroupKey = value => taxCategoryKey(value).replace(/\s*\/\s*/gu,'/');
const invoiceItem = line => String(invoiceItemCode(line) ?? '').trim();
const active = (row, type, date, item) => !row.disabled && !row.deleted && row.appliesTo === type &&
  (!row.fromDate || row.fromDate <= date) && (!row.toDate || row.toDate >= date) && (!row.item || row.item === item);

// The simulator, live invoice and server use the same ranking. Empty
// categories match only an empty category. Other empty filters are wildcards.
export function taxRuleMatches(state, header, line = header) {
  const {type,date,useForShoppingCart:cart} = header;
  if (!date || !['sale','purchase'].includes(type)) return [];
  const item = invoiceItem(line);
  const party = String(header.party ?? '').trim();
  const field = taxGroupField(type);
  const group = taxRuleGroupKey(header[field]);
  const category = taxCategoryKey(header.taxCategory);
  const templates = new Map((state.taxSources ?? invoiceTemplates(state)).filter(t=>
    t.type === 'tax_template' && !t.voided && !t.disabled && !t.deleted && t.appliesTo === type && t.date <= date
  ).map(t=>[t.ref,t]));
  const matches = [];
  for (const row of state.professional ?? []) {
    if (row.kind !== 'tax-rule' || !active(row,type,date,item) || taxCategoryKey(row.taxCategory) !== category) continue;
    if (row.party && (header.partyKey && row.partyKey ? header.partyKey !== row.partyKey : row.party !== party)) continue;
    // A regular invoice omits the cart filter, so both settings compete.
    if (cart && cart !== ((row.useForShoppingCart ?? true) ? 'yes' : 'no')) continue;
    const ancestor = taxRuleGroupKey(row[field]);
    if (ancestor && group !== ancestor && !group.startsWith(ancestor + '/')) continue;
    const address = taxRuleAddressFields.filter(key=>row[key]);
    if (address.some(key=>taxCategoryKey(row[key]) !== taxCategoryKey(header[key]))) continue;
    const source = templates.get(row.template);
    if (!source) continue;
    const specificity = address.length + [row.party,row.item,ancestor,category,cart === 'yes'].filter(Boolean).length;
    matches.push({...row,specificity,percent:source.percent,source});
  }
  return matches.sort((a,b)=>b.specificity - a.specificity || b.priority - a.priority);
}

// A legacy per-item rate still takes precedence. Item categories and
// company defaults are consulted only after document rules have run.
export function invoiceTax(state, header, line = header) {
  const { type, date } = header;
  if (!date || !['sale', 'purchase'].includes(type)) return;
  const item = invoiceItem(line);
  const direct = state.professional?.find(row=>row.kind === 'item-tax' && active(row,type,date,item));
  if (direct) return direct;
  const templates = state.taxSources ?? invoiceTemplates(state);
  const [best] = taxRuleMatches({professional:state.professional,taxSources:templates},header,line);
  if (best) return best;
  const field=type==='purchase'?'purchaseTaxCategory':'salesTaxCategory';
  const category = taxCategoryKey(header.taxCategory) ||
    (item && taxCategoryKey(state.items?.find(i=>i.code===item)?.[field]));
  const available = templates.filter(t=>!t.voided && !t.disabled && !t.deleted && t.appliesTo===type && t.date<=date);
  const source = (category && available.find(t=>taxCategoryKey(t.taxCategory)===category)) || available.find(t=>t.isDefault);
  if (source) return {...source,kind:'automatic',template:source.code,source};
}

export const taxRevision = rule => rule.kind + '/' + rule.code + '/' + rule.version +
  (rule.kind==='tax-rule' && rule.source?.version ? '/'+rule.source.version : '');
