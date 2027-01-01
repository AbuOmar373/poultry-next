// Same-day stock events are ordered by purpose before sequence in the farm
// ledger. A count uses the balance at its posting position, not month-end.
const order=['open_stock','purchase','stock_receipt','transfer','repack','disassemble','stock_issue','consume','waste','adjust','sale','return_item'];

export function voucherBalances(moves,day,purpose) {
  const limit=order.indexOf(purpose);
  const bins=new Map();
  const add=(item,location,qty)=>{
    if (!bins.has(location)) bins.set(location,new Map());
    const bin=bins.get(location);
    bin.set(item,(bin.get(item) ?? 0)+qty);
  };
  for (const m of moves) {
    const phase=m.packaging ? 'sale' : m.conversion ? 'repack' : m.type;
    if (m.date>day || m.date===day && order.indexOf(phase)>limit) continue;
    if (m.type==='transfer') {
      add(m.item,m.location,-m.qty);
      add(m.item,m.to,m.qty);
    } else add(m.item,m.location,m.qty);
  }
  return (item,location)=>bins.get(location)?.get(item) ?? 0;
}

export function voucherAt(row,end,financial) {
  const lines=row.lines.map(source=>{
    const line={...source};
    if (!financial) {
      delete line.price;
      delete line.amount;
      delete line.share;
      delete line.revaluationRate;
    }
    if (line.receivedOn>end) {
      delete line.receivedOn;
      delete line.receipt;
    }
    return line;
  });
  const transit=row.transit && row.status!=='draft' && !row.cancelled;
  return {...row,lines,...(transit && {status:lines.every(l=>l.receipt)?'received':
    lines.some(l=>l.receipt)?'partial':'transit'})};
}

// Use the selected approved revision once, like importing rows from the count
// sheet. A disassembly with several products needs explicit cost shares.
export function billLines(bill,purpose,copies) {
  if (!Number.isSafeInteger(copies) || copies<1 || copies>100000 ||
      !['repack','disassemble'].includes(purpose)) return [];
  const reverse=purpose==='disassemble';
  const make=({item,qty},output,sole)=>({
    item,qty:String(Math.round(Number(qty)*1000)*copies/1000),output,
    ...(output && {share:sole?'100':''}),
  });
  const components=bill.lines.map(line=>make(line,reverse,bill.lines.length===1));
  const product=make(bill,!reverse,true);
  return reverse?[product,...components]:[...components,product];
}
