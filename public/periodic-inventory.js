// Materials have independent quantity and cost records. Eggs are valued by
// the flock ledger at month end and must stay out of this adjustment.
export const STOCK = {feed:'121',medicine:'122',packing:'123',other:'125'};
export const materialAccounts = Object.values(STOCK);
export const periodicExpense = '519';

export function stockDifferences(stock,balances,scope='all') {
  return materialAccounts.filter(code=>scope==='all' || scope===code).map(account=>{
    const value = stock[account] || 0, ledger = balances[account] || 0;
    return {account,value,ledger,difference:value-ledger};
  });
}

// Use dated stock movements instead of the current month-end inventory
// snapshot so the editor can preview an earlier posting date accurately.
export function stockAtDate(state,date,scope) {
  const codes = new Map(state.inventory.map(item=>[item.code,STOCK[item.group]]));
  const stock = {}, ledger = {};
  for (const move of state.materialMoves) if (move.date<=date) {
    const code = codes.get(move.item);
    stock[code] = (stock[code] || 0)+move.value;
  }
  for (const doc of state.journal) if (doc.date<=date) {
    for (const {account,debit,credit} of doc.lines) if (materialAccounts.includes(account))
      ledger[account] = (ledger[account] || 0)+debit-credit;
  }
  return stockDifferences(stock,ledger,scope);
}

// Opposing discrepancies must not cancel each other across stock accounts.
export function periodicEntries(rows,offset) {
  const lines = [];
  for (const {account,difference} of rows) if (difference) {
    const dr = Math.max(difference,0), cr = Math.max(-difference,0);
    lines.push([account,dr,cr],[offset,cr,dr]);
  }
  return lines;
}
