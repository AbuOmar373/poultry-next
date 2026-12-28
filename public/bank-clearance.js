import {bankMovements,cashMovementKey} from './bank-fx.js';

// Shared by the workbench and the write transaction. Keys identify posted
// lines, independently of filtered table positions or payment header labels.
export const clearanceKey=row=>cashMovementKey('',row.transactionRef,row.lineNo);

export function clearanceRows(state,{cashAccount,fxAccount,precision,from,to,basis,includeCleared,includeInvoices}) {
  const events=new Map(state.events.map(e=>[e.ref,e]));
  const documents=new Map((state.journalEntries || []).map(e=>[e.ref,e]));
  for (const entry of state.paymentEntries || [])
    for (const ref of entry.refs || [entry.ref]) documents.set(ref,entry);
  const cheques=new Map(state.banking.cheques.map(c=>[c.paymentRef,c]));
  const invoices=new Map(state.invoices.map(i=>[i.ref,i]));
  const linked=new Set((state.bankFeed?.rows || []).map(r=>r.clearanceRef).filter(Boolean));
  const movements=fxAccount?state.fx.movements.filter(m=>m.fxAccount===fxAccount && m.units):
    bankMovements(state).filter(m=>m.account===cashAccount);
  const rows=[];
  for (const m of movements) {
    const event=events.get(m.ref);
    if (!event || event.voided || !includeCleared && m.clearance || !includeInvoices && event.type==='sale') continue;
    const header=documents.get(m.ref) || event;
    const bill=events.get(event.invoice);
    if (!includeInvoices && event.type==='receive' && bill?.type==='sale' && bill.date===m.date &&
        events.get(header.paymentMode || event.paymentMode)?.modeType==='cash') continue;
    const cheque=cheques.get(m.ref);
    const referenceDate=cheque?.chequeDate || header.referenceDate || '';
    const day=basis==='reference'?referenceDate:m.date;
    if (!day || day<from || day>to) continue;
    const clearanceRef=m.clearance?.ref ?? null;
    const previousDate=m.clearance?.date ?? null;
    const amount=fxAccount?m.units/10**(3-precision):m.debit-m.credit;
    const earliest=[m.date,cheque?.date,cheque?.chequeDate,header.referenceDate].filter(Boolean).sort().at(-1);
    const allocated=!!m.allocations?.length || linked.has(clearanceRef) || !!events.get(clearanceRef)?.postedBankRow;
    rows.push({transactionRef:m.ref,lineNo:m.lineNo,postingDate:m.date,amount,clearanceRef,previousDate,
      chequeRef:cheque?.ref ?? null,referenceDate,earliest,allocated,
      type:event.type,header:header.ref,number:cheque?.chequeNo || header.referenceNo || event.supplierBill || '',
      party:cheque?.payee || header.party || invoices.get(event.invoice)?.party || event.party || m.desc || ''});
  }
  return rows.sort((a,b)=>a.postingDate.localeCompare(b.postingDate) || a.transactionRef.localeCompare(b.transactionRef) ||
    (a.lineNo || 0)-(b.lineNo || 0));
}

export function clearanceSnapshot(row) {
  const {transactionRef,lineNo,postingDate,amount,clearanceRef,previousDate,chequeRef,referenceDate}=row;
  return {transactionRef,lineNo,postingDate,amount,clearanceRef,previousDate,chequeRef,referenceDate};
}
