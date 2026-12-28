const fields=['opening','invoiced','paid','returned','closing','debit','credit'];
const amounts=()=>({opening:0,invoiced:0,paid:0,returned:0,closing:0,debit:0,credit:0,adjustments:new Map()});
const debitBalance=line=>line.debit-line.credit;
const creditBalance=line=>line.credit-line.debit;
function add(a,b) {
  const total=(a ?? 0)+b;
  if (!Number.isSafeInteger(total)) throw new RangeError();
  return total;
}
function accumulate(map,key,value) {
  map.set(key,add(map.get(key),value));
}

export function customerLedgerAccount(state,payable=false) {
  const controls=new Set(payable?['211','212','AD1']:['112','AD2']);
  const type=payable?'Payable':'Receivable';
  for (const row of state.chartOfAccounts ?? [])
    if (!row.isGroup && row.accountType===type) controls.add(row.code);
  return controls;
}

// Identify adjustments before narrowing to the requested party. Otherwise
// selecting one party of a compound write-off assigns the entire adjustment
// to them. A single income or expense account can be split by the actual legs.
function applyAdjustments(vouchers,parties) {
  function apply(key,account,value) {
    const row=parties.get(key);
    if (!row) return;
    accumulate(row.adjustments,account,value);
    row.paid=add(row.paid,-value);
  }
  for (const {reductions,offsets,other,excluded} of vouchers.values()) {
    if (!reductions.size || !offsets.size) continue;
    if (reductions.size===1 && !excluded) {
      const [key]=reductions.keys();
      for (const [account,value] of offsets) apply(key,account,value);
    } else if (offsets.size===1 && !other) {
      const [account]=offsets.keys();
      for (const [key,value] of reductions) apply(key,account,value);
    }
  }
}

// Matching and detaching an advance move the same funds between the advance
// and control accounts. Count only the net payment, including
// when the selected account or dimension contains just one of the legs.
const transfers=new Set(['allocate_advance','unlink_payment','refund_advance']);
function classify(row,line,amount,returns,writeOffReversal) {
  const {meta,ref}=line;
  row.debit=add(row.debit,line.debit);
  row.credit=add(row.credit,line.credit);
  if (returns.has(ref)) row.returned=add(row.returned,-amount);
  else if (meta.voucherCode==='asset_edit') row.invoiced=add(row.invoiced,amount);
  else if (transfers.has(meta.voucherCode) || writeOffReversal)
    row.paid=add(row.paid,-amount);
  else if (returns.has(meta.againstVoucher) ? amount<0 : amount>0)
    row.invoiced=add(row.invoiced,amount);
  else row.paid=add(row.paid,-amount);
}

// Use the same scoped, chronologically ordered legs as the general ledger.
// All calculations stay in integer minor units of the ledger's currency.
export function customerLedger(state,postings,{from=state.start,to='9999-12-31',ignoreNotes,keys,showOpening,account,payable=false,partyType}={}) {
  const side=payable?'ap':'ar';
  const net=payable?creditBalance:debitBalance;
  const offsetType=payable?'Income Account':'Expense Account';
  const offsetGroup=payable?'income':'expense';
  const controls=customerLedgerAccount(state,payable);
  const partyLine=({account,meta})=>controls.has(account) && (payable?
    meta.partyType==='supplier' || meta.partyType==='other':meta.partyType==='customer');
  const chart=new Map((state.chartOfAccounts ?? []).map(a=>[a.code,a]));
  const invoices=new Map((state.invoices ?? []).filter(b=>b.side===side).map(b=>[b.ref,b]));
  const refunds=new Map((state.returns ?? []).filter(r=>r.side===side && r.refund).map(r=>[r.ref,r]));
  const writeOffs=new Set((state.events ?? []).filter(e=>e.postedWriteOff?.side===side).map(e=>e.ref));
  const reversals=new Set((state.events ?? []).filter(e=>e.type==='reverse_journal' &&
    writeOffs.has(e.journalRef)).map(e=>e.ref));
  // A refund can refer to a return issued before the period or posted in
  // another cost center. The reference classifies the payment only.
  const returns=new Set(),adjustable=new Set();
  for (const r of state.returns ?? []) if (r.side===side && r.date<=to) returns.add(r.ref);
  // Stored note types use the seller's perspective for both purchases and
  // sales. A supplier credit reduces the payable on the debit side of AP.
  for (const r of state.notes ?? []) if (r.side===side && r.type==='credit_note' && r.date<=to) returns.add(r.ref);
  for (const line of postings) {
    if (line.cancelled || line.date>to || !partyLine(line)) continue;
    const {voucherCode}=line.meta;
    if (voucherCode==='return_item') returns.add(line.ref);
    else if (voucherCode==='credit_note' || voucherCode==='debit_note') {
      if (net(line)<0) returns.add(line.ref);
    }
    // Inventory costs share a document number with the sale or return.
    // They cannot be attributed to a party as discounts or write-offs.
    else if (voucherCode!=='sale' && voucherCode!=='purchase' && line.date>=from)
      adjustable.add(line.ref);
  }
  const parties=new Map(),vouchers=new Map();
  function ensure(key,party) {
    if (!parties.has(key)) parties.set(key,{key,party,...amounts(),openingEntries:[],entries:[]});
    return parties.get(key);
  }
  for (const line of postings) {
    const {date,ref,meta,account:code}=line;
    if (line.cancelled || date>to || ignoreNotes && date>=from && meta.systemNote) continue;
    const opening=date<from || line.opening && !showOpening;
    const key=partyLine(line) && (meta.partyKey || meta.party);
    const included=(!account || code===account) && (!partyType || meta.partyType===partyType);
    if (key && included && (!keys || keys.has(key))) {
      const row=ensure(key,meta.party);
      if (opening) {
        row.opening=add(row.opening,net(line));
        row.openingEntries.push({...line,opening:true,balance:row.opening});
      } else {
        classify(row,line,net(line),returns,reversals.has(ref));
        row.entries.push({...line,opening:false});
      }
    }
    if (opening) continue;
    // Immediate cash refunds are netted out of the control account by
    // the engine. Restore gross return and negative payment in the summary
    // from the scoped cash leg only, without inventing a control entry.
    const refund=refunds.get(ref);
    if (refund?.cashAccount===code) {
      const invoice=invoices.get(refund.invoice);
      const owner=invoice?.partyKey || invoice?.party;
      if (owner && (!keys || keys.has(owner)) && (!account || invoice.account===account) && partyType!=='other') {
        const row=ensure(owner,invoice.party);
        const value=payable?line.debit:line.credit;
        row.returned=add(row.returned,value);
        row.paid=add(row.paid,-value);
      }
    }
    if (!adjustable.has(ref)) continue;
    if (!vouchers.has(ref)) vouchers.set(ref,{reductions:new Map(),offsets:new Map()});
    const voucher=vouchers.get(ref);
    const node=chart.get(code);
    if (key) {
      if (included) accumulate(voucher.reductions,key,-net(line));
      else voucher.excluded=true;
    } else if (!meta.party && (node?.accountType===offsetType ||
        !node?.accountType && (node?.group || state.accounts?.[code]?.[1])===offsetGroup))
      accumulate(voucher.offsets,code,net(line));
    else if (node?.accountType!=='Round Off') voucher.other=true;
  }
  applyAdjustments(vouchers,parties);
  const totals=amounts(),rows=[];
  for (const row of parties.values()) {
    if (!row.opening && !row.entries.length && !row.returned) continue;
    row.closing=row.opening;
    for (const entry of row.entries) entry.balance=row.closing=add(row.closing,net(entry));
    for (const field of fields) totals[field]=add(totals[field],row[field]);
    for (const [code,value] of row.adjustments) accumulate(totals.adjustments,code,value);
    rows.push(row);
  }
  const accounts=[...totals.adjustments.keys()].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  return {rows,accounts,totals};
}
