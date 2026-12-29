import {ledgerDate} from './ledger-filters.js';

export const bankViews=['transactions','match','statement','clearances','invalid','history','imports'];
const choices={
  bfView:bankViews,bfKind:['receipt','payment'],bfState:['open','partial','cleared','pending'],
  bfOrder:['asc','desc','large','small'],bfSource:['local','sync'],bfExact:['1'],
  bfType:['payment','journal','cheque','transfer','other'],bfSort:['rank','date','amount'],
};

export const reconciliationViews=['match','transactions','dates','reconciliation','summary','invalid','history','imports','manual'];
export const clearancePath=path=>path?.split('?')[0]==='/accounts/bank-clearance-summary';

export function clearanceParams(input,params) {
  // Use the same account and date keys as the feed, but leave selection,
  // reconciliation and import controls out of this read-only report.
  const allowed=new URLSearchParams();
  for (const name of ['account','fxAccount','bfFrom','bfTo','bfKind','bfState','bfOrder','bfTerm','bfMin','bfMax','bfInvalid'])
    if (input.has(name)) allowed.set(name,input.get(name));
  bankParams(allowed,params);
  for (const [name,values] of Object.entries({bcView:['entries','month'],
    bcType:['payment','journal','sales','purchase','other']})) {
    const value=input.get(name);
    if (values.includes(value)) params.set(name,value);
    else if (value) params.set('bfInvalid','1');
  }
  if (params.has('bfFrom') && params.has('bfTo') && params.get('bfFrom')>params.get('bfTo') ||
      params.has('bfMin') && params.has('bfMax') && Number(params.get('bfMin'))>Number(params.get('bfMax')))
    params.set('bfInvalid','1');
}
export function bankParams(input,params,reconciliation=false) {
  let invalid=input.has('bfInvalid') || input.has('account') && input.has('fxAccount') ||
    ['account','fxAccount'].some(k=>input.has(k) && !params.has(k) &&
      !(reconciliation && k==='account' && input.get(k).startsWith('fx:')));
  for (const [key,values] of Object.entries(choices)) {
    const value=input.get(key);
    const options=reconciliation && key==='bfView'?reconciliationViews:
      reconciliation && key==='bfType'?[...values,'sale','purchase']:values;
    if (value && options.includes(value)) params.set(key,value);
    else if (value) invalid=true;
  }
  for (const key of ['bfFrom','bfTo']) if (input.has(key)) {
    if (ledgerDate(input.get(key))) params.set(key,input.get(key));
    else invalid=true;
  }
  for (const key of ['bfMin','bfMax']) if (input.get(key)) {
    if (/^\d{1,14}(?:\.\d{1,3})?$/.test(input.get(key))) params.set(key,input.get(key));
    else invalid=true;
  }
  for (const key of ['bfRow','bfTerm','bfBatch','bfVoucher']) {
    const value=input.get(key)?.trim();
    if (!value) continue;
    if (value.length<=160 && !/[\u0000-\u001f]/.test(value)) params.set(key,value);
    else invalid=true;
  }
  if (reconciliation) {
    for (const key of ['brInvoices','brCleared','brParty']) {
      if (input.get(key)==='1') params.set(key,'1');
      else if (input.get(key)) invalid=true;
    }
    if (input.get('brBasis')==='reference') params.set('brBasis','reference');
    else if (input.get('brBasis')) invalid=true;
    const book=input.get('brBook');
    if (book && book.length<=80 && !/[\p{Cc}\p{Cf}]/u.test(book)) params.set('brBook',book);
    else if (book) invalid=true;
    for (const key of ['brFrom','brTo']) if (input.get(key)) {
      if (ledgerDate(input.get(key))) params.set(key,input.get(key));
      else invalid=true;
    }
    if (params.has('brFrom')!==params.has('brTo') || params.get('brFrom')>params.get('brTo')) invalid=true;
  }
  if (invalid) params.set('bfInvalid','1');
}

export function referencePeriod(params) {
  if (params?.get('brBasis')!=='reference') return;
  const referenceFrom=params.get('brFrom') || params.get('bfFrom');
  const referenceTo=params.get('brTo') || params.get('bfTo');
  if (referenceFrom && referenceTo) return {referenceFrom,referenceTo};
}

export function bankStart(path) {
  const [page,query]=path?.split('?') || [];
  if (page==='/accounts/bank-reconciliation') return 'all';
  if (page!=='/accounts/bank-feed') return;
  return new URLSearchParams(query).get('bfFrom') || undefined;
}
