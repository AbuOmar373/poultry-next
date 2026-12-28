import { randomUUID } from 'node:crypto';
import { bankCandidateIndex } from '../public/bank-fx.js';
import { date as validDate, fail, scale, txt } from './engine.mjs';

const changed=()=>fail('تغيّرت حركة بنكية محفوظة. راجع كشف البنك قبل المتابعة.');
const invalid=()=>fail('راجع نوع السند وبياناته والفواتير المحددة.');
const invalidJournal=()=>fail('راجع نوع القيد وبياناته وبنود الحسابات.');
const decimal=(n,precision)=>{
  const value=String(n).padStart(precision+1,'0');
  return precision ? value.slice(0,-precision)+'.'+value.slice(-precision) : value;
};
const remaining=row=>row.remainingAmount ?? Math.abs(row.amount);

// The caller supplies an optimistic snapshot, never a new bank amount.
// The earliest clearing date bounds the voucher, not the individual allocations.
function snapshot(body,rows) {
  const expected=new Map(body.rows.map(r=>[r.id,r]));
  let amount=0;
  for (const row of rows) {
    const old=expected.get(row.id);
    if (!old || old.date!==row.date || old.amount!==row.amount || row.clearanceRef ||
        !Number.isSafeInteger(row.amount) || !remaining(row) || old.remainingAmount!==remaining(row) ||
        Math.sign(row.amount)!==Math.sign(rows[0].amount)) changed();
    amount+=remaining(row);
    if (!Number.isSafeInteger(amount)) changed();
  }
  return amount;
}

function createVoucher(body,row,total,state,post) {
  const {kind,precision,account,feeAccount,paymentRateRef,settlementRateRef}=body;
  const {date,cashAccount,fxAccount}=row;
  const incoming=row.amount>0;
  const ref=txt(body.ref,'رقم المستند',80);
  const header={ref,date,center:body.center,book:body.book,dimensions:body.dimensions,note:body.note};
  const defaults={...header,paymentMode:body.paymentMode,referenceDate:body.referenceDate ?? date,
    referenceNo:body.referenceNo || row.description?.slice(0,140) || row.id};
  const amount=decimal(total,precision);
  const accounts=new Map(state.chartOfAccounts.filter(a=>!a.isGroup && !a.disabled && !a.frozen).map(a=>[a.code,a]));
  if (kind==='journal') {
    if (!cashAccount || !Array.isArray(body.lines) || !body.lines.length || body.lines.length>99) invalidJournal();
    const lines=body.lines.map(line=>{
      const other=accounts.get(line?.account);
      if (!other?.manual || other.cash) invalidJournal();
      const {account,debit,credit,center,remark}=line;
      return {account,debit,credit,center,remark};
    });
    lines.unshift({account:cashAccount,[incoming?'debit':'credit']:amount});
    return post.journal({...defaults,type:'journal',voucherType:'bank',lines});
  }
  if (kind==='transfer') {
    if (!accounts.get(account)?.cash || account===cashAccount)
      fail('اختر حسابين نقديين مختلفين للتحويل الداخلي.');
    const fee=scale(body.fee || '0',precision,'المبلغ',true,Number.MAX_SAFE_INTEGER);
    if (body.peer && (fee || feeAccount)) invalid();
    if (fxAccount) {
      // Only the established currency trade updates both wallet units and
      // its carrying value. A free-form journal would skip that subledger.
      if (fee || feeAccount || body.referenceDate!==undefined) invalid();
      return post.exchange({...header,type:incoming?'fx_buy':'fx_sell',fxAccount,
        cashAccount:account,rateRef:paymentRateRef,units:amount});
    }
    const gross=total+(incoming?fee:0);
    if (!Number.isSafeInteger(gross) || fee>=gross || (fee && accounts.get(feeAccount)?.group!=='expense')) invalid();
    return post.payment({...defaults,type:'transfer',amount:decimal(gross,precision),
      receivedAmount:decimal(gross-fee,precision),feeAccount:fee?feeAccount:undefined,
      cashAccount:incoming?account:cashAccount,toAccount:incoming?cashAccount:account});
  }
  if (!Array.isArray(body.entries) || !Number.isSafeInteger(body.advanceAmount) ||
      body.advanceAmount<0 || body.advanceAmount>total) invalid();
  const {party,partyRef,entries}=body;
  if (!incoming) {
    const wages=new Set(state.invoices.filter(b=>b.account==='212').map(b=>b.ref));
    for (const a of state.collections.advances) if (a.employee) wages.add(a.ref);
    for (const link of [...state.collections.allocations,...state.collections.unlinks])
      if (link.date<=date && wages.has(link.invoice)) wages.add(link.advance || link.source);
    const employee=wages.has(partyRef || entries[0]?.invoice);
    if ((employee && body.advanceAmount) || entries.some(e=>wages.has(e?.invoice)!==employee)) invalid();
  }
  return post.payment({...defaults,type:incoming?'receive':'pay',amount,cashAccount,fxAccount,
    party,partyRef,paymentRateRef,settlementRateRef,entries});
}

// Reconcile only the document's actual cash legs, including any advance.
// A new voucher and every share must succeed in the same write transaction.
export async function postBankEntry(body,rows,post) {
  const total=snapshot(body,rows);
  const state=await post.ledger();
  if (rows[0].date<=state.closedThrough) changed();
  const {peer}=post;
  if (peer && (peer.date<=state.closedThrough || snapshot({rows:[body.peer]},[peer])!==total)) changed();
  const first=peer && peer.date<rows[0].date ? peer.date : rows[0].date;
  const day=value=>{
    const date=validDate(value);
    if (date>first || date<state.start || date<=state.closedThrough)
      fail('اختر تاريخ الترحيل والمرجع ضمن الفترة المفتوحة وحتى أقدم حركة بنكية محددة.');
    return date;
  };
  const postingDate=day(body.postingDate===undefined?first:body.postingDate);
  const referenceDate=body.referenceDate===undefined?undefined:day(body.referenceDate);
  const saved=await createVoucher({...body,referenceDate},{...rows[0],date:postingDate},total,state,post);
  if (!saved || saved.alreadySaved) fail('رقم المستند مستخدم مسبقًا: {ref}',{ref:body.ref});
  const updated=await post.ledger();
  const refs=saved.refs ?? [saved.ref];
  const candidates=new Map(bankCandidateIndex(updated)(rows[0]).map(m=>[m.ref,m]));
  const legs=refs.map(ref=>candidates.get(ref));
  if (legs.some(m=>!m || m.allocatedAmount)) changed();
  if (body.kind==='payment') {
    const advance=legs[body.entries.length]?.remainingAmount ?? 0;
    if (advance!==body.advanceAmount) fail('راجع توزيع مبلغ السند على الفواتير وأي استقطاع.');
  }
  const requests=[];
  let index=0,used=0;
  for (const row of rows) {
    let left=remaining(row);
    while (left>0) {
      const leg=legs[index];
      if (!leg) changed();
      const allocatedAmount=Math.min(leg.remainingAmount-used,left);
      requests.push({row,entry:{transactionRef:leg.ref,lineNo:leg.lineNo,allocatedAmount,
        ref:'BANK-MATCH-'+randomUUID()}});
      left-=allocatedAmount;
      used+=allocatedAmount;
      if (used===leg.remainingAmount) {index++;used=0;}
    }
  }
  if (index!==legs.length) changed();
  await post.allocate(updated,requests);
  if (peer) {
    const refreshed=await post.ledger();
    const opposite=bankCandidateIndex(refreshed)(peer).find(m=>m.ref===saved.ref);
    if (!opposite || opposite.allocatedAmount || opposite.remainingAmount!==total) changed();
    await post.allocatePeer(refreshed,[{row:peer,entry:{transactionRef:saved.ref,lineNo:opposite.lineNo,
      allocatedAmount:total,ref:'BANK-MATCH-'+randomUUID()}}]);
  }
  return {ref:saved.ref,refs,count:rows.length+(peer?1:0)};
}
