// Supplier charges are magnitudes, so even offsetting charges (net tax = 0)
// and deductions can be credited without dividing by a signed tax total.
// A value note leaves valuation-only rows and physical stock untouched.
export function purchaseAdjustment(template, line, net, credit, share) {
  if (!template || !line.charges) return;
  const available = line.chargeBalances ?? line.charges;
  const remainingNet = line.net + (line.adjusted ?? 0) - (line.adjustedTax ?? 0)
    - (line.returned ?? 0) + (line.returnedTax ?? 0);
  const basis = credit ? remainingNet : line.net;
  let tax=0, valuation=0;
  const balances=[];
  const charges=template.rows.map((row,i)=>{
    const stockOnly=row.category==='Valuation';
    // Round returns cumulatively by quantity. After a price adjustment use
    // the outstanding amount so the last credit clears the exact balance.
    let amount=0;
    if (share && (stockOnly || !line.adjusted && !line.adjustedTax)) amount=share(line.charges[i]);
    else if (!stockOnly && basis>0) {
      const weight=credit ? available[i] : line.charges[i];
      amount=Number((BigInt(weight)*BigInt(net)+BigInt(basis)/2n)/BigInt(basis));
    }
    balances.push(available[i]+(credit?-amount:amount));
    const value=row.addDeductTax==='Deduct'?-amount:amount;
    if (!stockOnly) tax+=value;
    if (share && row.category!=='Total') valuation+=value;
    return amount;
  });
  const valid=[tax,valuation,...balances,...charges].every(Number.isSafeInteger) && balances.every(n=>n>=0);
  return {charges,balances,valuation,tax,valid};
}
