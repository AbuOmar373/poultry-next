import { dimensionPrefix, validDimensionCode, validDimensionValue } from './accounting-dimensions.js';

export const ledgerGroups = ['consolidated','none','voucher','account','party'];
export const ledgerFlags = ['noDimensions','noOpening','showOpening','defaultBook','allBooks','cancelled','net','company',
  'closingRate','transaction','remarks','ignoreFx','ignoreNotes','compact',
  'trialBasis','noPriorClosing','noCurrentClosing','unclosed','commonBook','skipOpening'];
export const ledgerDate = value => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(value) &&
  new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
const safe = value => typeof value==='string' && value.length<=160 && !/[\u0000-\u001f]/.test(value);
const account = value => /^(?:\d{1,12}|[A-Z]{2}\d{1,3}|GRNI|SDNB|asset|liability|equity|income|expense)$/.test(value);

// JSON preserves names containing separators. An empty dimension value means
// "not assigned", distinct from an absent filter which includes all values.
export function ledgerSelections(value) {
  if (!value || value.length>6000) return {};
  try {
    const lists=JSON.parse(value);
    if (!lists || typeof lists!=='object' || Array.isArray(lists)) return {};
    for (const [key,items] of Object.entries(lists)) {
      const dimension=key.startsWith(dimensionPrefix) && validDimensionCode(key.slice(dimensionPrefix.length));
      if (!dimension && !['account','party','center','project'].includes(key)) return {};
      if (!Array.isArray(items) || !items.length || items.length>100 || items.some(item=>!safe(item) ||
        key==='account' && !account(item) || key==='party' && !item || dimension && item && !validDimensionValue(item))) return {};
    }
    return lists;
  } catch { return {}; }
}

// A drill-down may cover just one column of a converted statement. Keep
// only the original time and dimension scope needed to reproduce rounding.
export function conversionBasis(value) {
  if (!value || value.length>6600) return;
  try {
    const {first,key,primary,values}=JSON.parse(value);
    if (!ledgerDate(first)) return;
    if (!key) return {first};
    if (typeof key!=='string' || key==='account' || key==='party' || !safe(primary)) return;
    const checked=ledgerSelections(JSON.stringify({[key]:values?.length?values:['']}));
    if (Object.hasOwn(checked,key)) return {first,key,primary,values:values?.length?checked[key]:[]};
  } catch { return; }
}

export function ledgerParams(input,params) {
  const basis=conversionBasis(input.get('glBasis'));
  if (basis) params.set('glBasis',JSON.stringify(basis));
  for (const key of ['glFrom','glTo','glRateDate']) if (ledgerDate(input.get(key))) params.set(key,input.get(key));
  if (ledgerGroups.includes(input.get('groupBy'))) params.set('groupBy',input.get('groupBy'));
  if (['customer','supplier','other'].includes(input.get('partyType'))) params.set('partyType',input.get('partyType'));
  if (params.has('partyType') && input.get('glPartyKey') && safe(input.get('glPartyKey')))
    params.set('glPartyKey',input.get('glPartyKey'));
  if (/^[A-Z]{3}$/.test(input.get('glCurrency'))) params.set('glCurrency',input.get('glCurrency'));
  const against=input.get('against');
  if (against && safe(against) && against.length<=80) params.set('against',against);
  const flags=new Set(input.get('glFlags')?.split(','));
  const selected=ledgerFlags.filter(key=>flags.has(key));
  if (selected.length) params.set('glFlags',selected.join(','));
  const multi=ledgerSelections(input.get('glMulti'));
  if (Object.keys(multi).length) params.set('glMulti',JSON.stringify(multi));
}
