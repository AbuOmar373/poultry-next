import {ledgerDate} from './ledger-filters.js';
import {dimensionPrefix,validDimensionCode,validDimensionValue} from './accounting-dimensions.js';
import {ageingRanges,receivableSelections} from './receivable-filters.js';

export const statementViews=['customers','suppliers'];
export const statementItems=payable=>payable?'payables':'receivables';
export const customerFlags=['ignoreNotes','ignoreFx','showOpening','net','transaction','remarks',
  'ageing','terms','future','currency'];
export const customerGroups=['none','consolidated','voucher','account'];
export const customerFields=['customerGroup','territory','salesPerson','salesPartner','termRef'];
export const supplierFields=['supplierGroup','termRef'];

export function customerSelections(value,payable=false) {
  const lists=receivableSelections(value);
  if (lists.party?.includes('') || (payable?customerFields.some(k=>k!=='termRef' && lists[k]):lists.supplierGroup)) return {};
  return lists;
}

// A damaged link to one statement must not turn into a batch for all parties.
export function statementParams(input,params,payable) {
  let invalid=input.get('csInvalid')==='1' || ['party','account','center','book'].some(k=>input.has(k) && !params.has(k));
  for (const [key,value] of input) if (key.startsWith(dimensionPrefix) &&
      (!validDimensionCode(key.slice(dimensionPrefix.length)) || !validDimensionValue(value))) invalid=true;
  for (const key of ['glFrom','glTo']) if (input.has(key)) {
    if (ledgerDate(input.get(key))) params.set(key,input.get(key));
    else invalid=true;
  }
  if (['summary','ledger',statementItems(payable)].includes(input.get('csMode'))) params.set('csMode',input.get('csMode'));
  else if (input.has('csMode')) invalid=true;
  if (payable && input.has('csType')) {
    if (['supplier','other'].includes(input.get('csType'))) params.set('csType',input.get('csType'));
    else invalid=true;
  }
  if (customerGroups.includes(input.get('groupBy'))) params.set('groupBy',input.get('groupBy'));
  if (/^[A-Z]{3}$/.test(input.get('glCurrency'))) params.set('glCurrency',input.get('glCurrency'));
  else if (input.has('glCurrency')) invalid=true;
  if (['posting','due'].includes(input.get('arBasis')) || payable && input.get('arBasis')==='bill')
    params.set('arBasis',input.get('arBasis'));
  if (input.get('arRanges')) {
    const ranges=ageingRanges(input.get('arRanges'));
    if (!ranges) invalid=true;
    else params.set('arRanges',ranges.join(','));
  }
  const flags=new Set(input.get('csFlags')?.split(','));
  const selected=customerFlags.filter(key=>flags.has(key));
  if (selected.length) params.set('csFlags',selected.join(','));
  if (input.has('csMulti')) {
    const lists=customerSelections(input.get('csMulti'),payable);
    if (Object.keys(lists).length) params.set('csMulti',JSON.stringify(lists));
    else invalid=true;
  }
  if (invalid) params.set('csInvalid','1');
}
