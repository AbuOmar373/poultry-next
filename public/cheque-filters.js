import {ledgerDate} from './ledger-filters.js';

const choices={
  chView:['all','in','out','references','available'],
  chState:['pending','partial','cleared','due','future','invalid'],
  chBasis:['due','posting','clearance'],
  chOrder:['new','old','due','number','amount'],
  chSource:['issue','payment','journal','transfer'],
};
export function chequeParams(input,params) {
  let invalid=input.has('chInvalid') || input.has('account') && input.has('fxAccount') ||
    ['account','fxAccount'].some(key=>input.has(key) && !params.has(key));
  for (const [key,options] of Object.entries(choices)) {
    const value=input.get(key);
    if (!value) continue;
    if (options.includes(value)) params.set(key,value);
    else invalid=true;
  }
  for (const key of ['chFrom','chTo']) if (input.get(key)) {
    if (ledgerDate(input.get(key))) params.set(key,input.get(key));
    else invalid=true;
  }
  if (params.has('chFrom') && params.has('chTo') && params.get('chFrom')>params.get('chTo')) invalid=true;
  for (const key of ['chTerm','chCurrency','chTemplate']) {
    const value=input.get(key)?.trim();
    if (!value) continue;
    if (key==='chCurrency'?/^[A-Z]{3}$/.test(value):
      value.length<=(key==='chTerm'?160:80) && !/[\p{Cc}\p{Cf}]/u.test(value)) params.set(key,value);
    else invalid=true;
  }
  if (invalid) params.set('chInvalid','1');
}
