// Amounts are integer minor units, quantities thousandths of a stock unit.
// Allocate a rounded total across all bins in warehouse order, so fractional
// units never multiply rounding differences by the number of warehouses.
export function compareStandardCost(bins,rate) {
  let cumulative=0n,allocated=0n;
  return bins.filter(b=>b.qty || b.value).map(({location,qty,value})=>{
    cumulative+=BigInt(qty)*BigInt(rate);
    const total=(cumulative+(cumulative<0n?-500n:500n))/1000n;
    const expected=Number(total-allocated);
    allocated=total;
    return {location,qty,value,expected,difference:expected-value};
  });
}

export function standardCostsAt(records,through) {
  const result=new Map();
  for (const row of records) {
    if (row.kind!=='stock-standard-cost' || row.cancelled || row.date>through) continue;
    const current=result.get(row.item);
    if (!current || current.date<row.date) result.set(row.item,row);
  }
  return result;
}
