import {advanceControls} from '../../../../public/company-accounts.js';
import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {ledgerDate} from '../../../../public/ledger-filters.js';

const index=rows=>new Map((rows ?? []).map(row=>[row.ref,row]));
function safe(amount) {
  if (!Number.isSafeInteger(amount)) throw new RangeError('Receivable amount out of range');
  return amount;
}

// Future settlements are displayed separately. An unlinked receipt or a
// reversed journal can only unwind its own application, never another payment.
function allocateFuture(row,items) {
  const sorted=[...items.values()].filter(item=>item.amount>0).sort((a,b)=>
    a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  row.remaining=row.outstanding;
  for (const item of sorted) {
    if (row.remaining<=0) break;
    const amount=Math.min(row.remaining,item.amount);
    row.futurePayments.push({...item,amount});
    row.futureRefs.push(item.ref);
    row.future+=amount;
    row.remaining-=amount;
  }
}

function setSource(row,line,primary) {
  if (row.hasSource && !primary) return;
  if (!row.meta || primary && !row.hasSource) {
    row.meta=line.meta;
    row.hasSource=primary;
    row.centers=new Set();
    row.projects=new Set();
    row.books=new Set();
    row.notes=new Set();
  }
  if (line.center) row.centers.add(line.center);
  if (line.project) row.projects.add(line.project);
  if (line.book) row.books.add(line.book);
  if (line.meta.remarks) row.notes.add(line.meta.remarks);
}

// Advances in the farm ledger are independent vouchers (AD1/AD2). A
// detached payment creates a new one, but detaching a matched advance
// restores the original voucher. Only explicit links to wages establish
// employee identity, never a similar supplier name or a future allocation.
function advanceSources(state,reportDate,payable) {
  const accounts=advanceControls(state,payable);
  const advances=index(state.collections?.advances);
  const sources=new Map();
  const wages=payable && new Set((state.invoices ?? []).filter(i=>i.account==='212').map(i=>i.ref));
  for (const items of [state.collections?.allocations,state.collections?.unlinks]) {
    for (const link of items ?? []) {
      const id=link.advance || link.source;
      sources.set(link.ref,id);
      if (reportDate && link.date>reportDate) continue;
      if (wages && wages.has(link.invoice) && advances.has(id)) {
        advances.set(id,{...advances.get(id),employee:true});
      }
    }
  }
  return line=>accounts.has(line.account)?advances.get(sources.get(line.ref) || line.ref):undefined;
}

export const payableAdvanceSources=(state,reportDate)=>advanceSources(state,reportDate,true);

// Read only the caller's scoped ledger legs, never invoice.balance, which
// includes later receipts, adjustments and allocations from other dimensions.
export function receivableVouchers(state,postings,future=[],options={}) {
  const base=options.base ?? baseCurrency(state);
  const precision=options.precision ?? currencyPrecision(base);
  const payable=!!options.payable;
  const side=payable?'ap':'ar';
  const sign=payable?-1:1;
  const advanceAccounts=advanceControls(state,payable);
  const settlement=payable?'pay':'receive';
  const events=index(state.events),headers=index(state.journalEntries);
  const bills=index((state.invoices ?? []).filter(b=>b.side===side));
  const assets=new Map();
  if (payable) for (const bill of bills.values()) {
    const event=events.get(bill.ref);
    if (event?.type==='asset') assets.set(event.code,bill);
  }
  const employees=payable && options.employeeAdvances;
  const advanceFor=(options.includeAdvances || employees) && advanceSources(state,options.reportDate,payable);
  const refunds=index((state.returns ?? []).filter(r=>r.side===side && r.refund));
  const payments=index(state.paymentEntries);
  const cheques=new Map((payable && future.length?state.banking?.cheques ?? []:[]).map(c=>[c.paymentRef,c]));
  const accounts=new Set(payable?['211','212']:['112']);
  for (const a of state.chartOfAccounts ?? [])
    if (!a.isGroup && a.accountType===(payable?'Payable':'Receivable')) accounts.add(a.code);
  for (const id of advanceAccounts) accounts.delete(id);
  const rows=new Map(),writeOffLines=new Map();
  const key=(account,ref,party,currency,digits,kind)=>
    JSON.stringify([options.groupVoucher?'':account,ref,party,currency,digits,kind]);
  const active=line=>!line.cancelled && (accounts.has(line.account) ||
    advanceAccounts.has(line.account) && (options.includeAdvances || employees && advanceFor(line)?.employee));

  function apply(line,later) {
    const {account,ref,meta}=line;
    const event=events.get(ref);
    const reversal=event?.type==='reverse_journal';
    const origin=reversal?event.journalRef:ref;
    const source=events.get(origin);
    const advance=advanceAccounts.has(account) && advanceFor?advanceFor(line):null;
    // API journal headers preserve each line's reference and exact original
    // units. Older replay data has the same information in postedWriteOff.
    const writeOff=source?.postedWriteOff;
    let target=event?.invoice || meta.againstVoucher;
    let snapshot;
    if (writeOff?.side===side && !headers.has(origin)) {
      const n=writeOffLines.get(ref) || 0;
      writeOffLines.set(ref,n+1);
      const i=writeOff.refs.includes(target)?writeOff.refs.indexOf(target):n;
      target=writeOff.refs[i];
      snapshot=writeOff.foreign?.[i];
    }
    const correction=payable && event?.type==='asset_edit' && assets.get(event.asset);
    const candidate=correction || bills.get(target) || bills.get(origin);
    const invoice=!advanceAccounts.has(account) && candidate && (candidate.account===account || options.groupVoucher) &&
      (!options.reportDate || candidate.date<=options.reportDate)?candidate:null;
    const partyType=payable && advance?(advance.employee?'other':'supplier'):payable && account==='212'?'other':
      meta.partyType || (payable?'supplier':'customer');
    const party=meta.party || advance?.party || invoice?.party || '';
    const partyKey=advance?.key || invoice?.partyKey || meta.partyKey || party;
    const unit=snapshot?.currency || meta.transactionCurrency || base;
    const places=snapshot?.precision ?? meta.transactionPrecision ?? precision;
    const currency=options.partyCurrency?unit:base;
    const digits=options.partyCurrency?places:precision;
    const book=safe(sign*(line.debit-line.credit));
    const original=safe(snapshot?(reversal?1:-1)*snapshot.amount:
      meta.transactionCurrency?sign*(meta.transactionDebit-meta.transactionCredit):book);
    const amount=options.partyCurrency?original:book;

    // A journal can reference a previous manual voucher. Do not bind to
    // an unrelated voucher with the same number on a different party/account.
    const linked=target && target!==origin && rows.has(key(account,target,partyKey,currency,digits,partyType));
    const id=advance?.ref || invoice?.ref || (linked?target:origin);
    const group=key(account,id,partyKey,currency,digits,partyType);
    const type=event?.type || meta.voucherCode;
    const note=type==='credit_note' || type==='return_item';
    let row=rows.get(group);
    if (later) {
      if (!row || ![settlement,'journal','allocate_advance','unlink_payment','reverse_journal'].includes(type)) return;
      const paymentRef=type==='unlink_payment'?event.transactionRef:origin;
      const entry=row.pending.get(paymentRef);
      if (entry) entry.amount=safe(entry.amount-amount);
      // A manual journal can contain both a debit and a credit against
      // one invoice. Net the entire reference regardless of line order.
      else if (amount<0 || type==='journal') {
        const voucher=meta.voucherRef || ref;
        const doc=payments.get(voucher) || headers.get(ref) || event;
        const cheque=cheques.get(ref);
        row.pending.set(paymentRef,{ref:voucher,date:line.date,amount:-amount,
          referenceNo:doc?.referenceNo || cheque?.chequeNo || '',referenceDate:doc?.referenceDate || cheque?.chequeDate || ''});
      }
      return;
    }
    if (!row) {
      const doc=events.get(id);
      const due=invoice?.dueDate || headers.get(id)?.dueDate || doc?.dueDate;
      row={ref:id,party,partyKey,partyType,account,accounts:[],
        date:invoice?.date || advance?.date || doc?.date || line.date,due:ledgerDate(due)?due:'',
        invoice,event:doc,type:doc?.type || meta.voucherCode,advance,currency,precision:digits,
        invoiced:0,paid:0,credit:0,outstanding:0,baseOutstanding:0,byCurrency:new Map(),
        future:0,futureRefs:[],futurePayments:[],pending:new Map()};
      if (payable) {
        const header=headers.get(id) || doc;
        row.billNo=header?.supplierBill || header?.billNo || (!advance && meta.billNo) || '';
        row.billDate=ledgerDate(header?.billDate)?header.billDate:'';
        row.employeeAdvance=!!advance?.employee;
      }
      rows.set(group,row);
    }
    setSource(row,line,id===ref);
    row.baseOutstanding=safe(row.baseOutstanding+book);
    const denomination=unit+':'+places;
    row.byCurrency.set(denomination,safe((row.byCurrency.get(denomination) || 0)+original));
    if (!row.accounts.includes(account)) row.accounts.push(account);
    if (note) row.credit=safe(row.credit-amount);
    else if (type==='debit_note' || correction) row.invoiced=safe(row.invoiced+amount);
    else if (advance || id!==ref || amount<0) row.paid=safe(row.paid-amount);
    else row.invoiced=safe(row.invoiced+amount);
  }

  for (const line of postings) if (active(line)) apply(line,false);
  // The ledger nets refunds out of the control account. Restore gross
  // returns and payment components only for the visible cash legs.
  if (refunds.size) for (const line of postings) {
    const change=refunds.get(line.ref);
    if (!change || line.cancelled || line.account!==change.cashAccount) continue;
    const bill=bills.get(change.invoice);
    if (!bill) continue;
    const f=options.partyCurrency && change.foreign;
    const row=rows.get(key(bill.account,bill.ref,bill.partyKey || bill.party,f?.currency || base,f?.precision ?? precision,
      payable?'supplier':'customer'));
    if (!row) continue;
    const value=payable?(f?line.meta.transactionDebit:line.debit):(f?line.meta.transactionCredit:line.credit);
    row.credit=safe(row.credit+value);
    row.paid=safe(row.paid-value);
  }
  for (const line of future) if (active(line)) apply(line,true);

  const result=[];
  for (const row of rows.values()) {
    row.outstanding=safe(safe(row.invoiced-row.paid)-row.credit);
    // A rounded account balance may be nil in only one denomination.
    // Never add dissimilar party currencies just to test for a remainder.
    const originals=[...row.byCurrency.values()];
    delete row.byCurrency;
    row.partyOutstanding=originals.length===1?originals[0]:null;
    row.revaluation=!!row.baseOutstanding!==originals.some(Boolean);
    if (row.revaluation?!options.revalue:!row.outstanding) continue;
    allocateFuture(row,row.pending);
    delete row.pending;
    delete row.hasSource;
    for (const field of ['center','project','book']) {
      const list=field+'s';
      row[list]=[...row[list]];
      row[field]=row[list].join('، ');
    }
    row.remarks=[...row.notes].join(' · ') || row.event?.note || '';
    delete row.notes;
    result.push(row);
  }
  return result;
}
