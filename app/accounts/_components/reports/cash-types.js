import {materialAccounts} from '../../../../public/periodic-inventory.js';

// Legacy ledgers have stable posting codes but no account type. Construction
// and the productive flock stay in investing when transferred into service.
const defaults=new Map([
  ['112','Receivable'],['211','Payable'],['212','Payable'],['516','Depreciation'],
  ...[...materialAccounts,'124'].map(code=>[code,'Stock']),
  ...['130','131','132','133','134','135','141','142'].map(code=>[code,'Fixed Asset']),
]);
const mapped=new Map([
  ['Cash','cash'],['Bank','cash'],['Receivable','receivable'],['Payable','payable'],
  ['Stock','stock'],['Fixed Asset','fixed'],['Equity','equity'],
]);

function classify(code,group,account) {
  const type=account?.accountType || defaults.get(code);
  if (group==='income') return 'income';
  if (group==='expense') return type==='Depreciation'?'depreciation':'expense';
  // FX1 already holds the book value of every wallet. Its subledger must
  // never be added a second time, or in the wallet's original units.
  if (account?.cash || code==='111' || code==='FX1') return 'cash';
  if (!type && group==='equity') return 'equity';
  return mapped.get(type) || 'other';
}

export function cashTypes(state) {
  const chart=new Map((state.chartOfAccounts ?? []).map(row=>[row.code,row]));
  const types=new Map();
  for (const {account,group} of state.trial) {
    const row=chart.get(account);
    if (!row?.isGroup) types.set(account,classify(account,group,row));
  }
  return types;
}
