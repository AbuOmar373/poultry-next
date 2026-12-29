import {fail} from './engine.mjs';

// Match the printed number, not the source document ID. Keep the original
// text for printing and accept non-numeric references on payment documents.
const chequeKey = value => value.normalize('NFKC').trim().toUpperCase()
  .replace(/[٠-٩۰-۹०-९]/gu,d => String(d.charCodeAt(0)-(d>='०'?0x966:d>='۰'?0x6f0:0x660)))
  .replace(/^0+(?=[0-9]+$)/,'');

// Called under the farm's writer lock for every route that issues a cheque.
// Only outgoing cheques consume our numbers. An incoming cheque belongs to
// the payer's book. Voided headers are retained for audit, unlike live legs.
export function checkChequeNumber(data,issue) {
  const active=new Map(data.events.filter(e=>!e.voided).map(e=>[e.ref,e]));
  const key=chequeKey(issue.chequeNo ?? issue.referenceNo);
  const conflicts=(account,number)=> (issue.fxAccount
    ? account.fxAccount===issue.fxAccount
    : !account.fxAccount && (account.cashAccount ?? '111')===issue.cashAccount) && chequeKey(number)===key;
  for (const payment of data.paymentEntries) {
    if (!active.has(payment.ref) || !payment.referenceNo || payment.type==='receive' ||
        active.get(payment.paymentMode)?.isCheque!==true) continue;
    if (issue.paymentRef && payment.refs.includes(issue.paymentRef))
      fail('سند الصرف غير متاح لإصدار الشيك.');
    if (conflicts(payment,payment.referenceNo)) fail('رقم الشيك مستخدم لهذا الحساب المصرفي.');
  }
  if (issue.cashAccount) for (const entry of data.journalEntries || []) {
    if (!active.has(entry.ref) || !entry.referenceNo || active.get(entry.paymentMode)?.isCheque!==true) continue;
    if (entry.lines.some(l=>l.account===issue.cashAccount && Number(l.baseCredit ?? l.credit)>0) &&
        chequeKey(entry.referenceNo)===key) fail('رقم الشيك مستخدم لهذا الحساب المصرفي.');
  }
  // Standalone cheque-to-cheque collisions are also enforced during replay.
  if (!issue.paymentRef) for (const prior of active.values()) if (prior.type==='cheque_issue') {
    const payment=active.get(prior.paymentRef);
    if (payment && conflicts(payment,prior.chequeNo)) fail('رقم الشيك مستخدم لهذا الحساب المصرفي.');
  }
}
