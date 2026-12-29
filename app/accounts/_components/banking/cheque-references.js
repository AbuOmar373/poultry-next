import {bankMovements,cashMovementKey} from '../../../../public/bank-fx.js';
import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {isChequeMode} from '../../../../public/cheque-mode.js';

const index=rows=>new Map((rows || []).map(row=>[row.ref,row]));

function counterpart(lines) {
  const parties=new Set(lines?.map(line=>line.party).filter(Boolean));
  return parties.size===1 ? parties.values().next().value : '';
}

// References belong to the document, but settlement and reconciliation
// belong to each posted cash line. Keep both IDs for split payments.
export function chequeReferences(state,cashLines) {
  const issued=new Set((state.banking?.cheques || []).map(c=>c.paymentRef));
  const events=index(state.events);
  const modes=index(state.setup?.filter(row=>row.type==='payment_mode'));
  const invoices=index(state.invoices);
  const payments=new Map();
  for (const p of state.paymentEntries || [])
    for (const ref of p.refs || [p.ref]) payments.set(ref,p);
  const journals=index(state.journalEntries);
  const wallets=index(state.fx?.accounts), rates=index(state.fx?.rates);
  const settlements=index(state.fx?.settlements);
  const base=baseCurrency(state), precision=currencyPrecision(state);
  const rows=[];
  function add(m,wallet) {
    const {ref,date,lineNo,clearance,allocations}=m;
    const event=events.get(ref);
    const doc=payments.get(ref) || journals.get(ref) || event;
    if (!doc?.referenceNo || doc.voided || event?.voided || issued.has(ref)) return;
    const transfer=doc.type==='transfer' || doc.transfer;
    const journal=journals.has(ref) || doc.type==='journal';
    if (!transfer && !journal && !payments.has(ref) &&
        !['pay','receive','advance','refund_advance'].includes(doc.type)) return;
    const source=transfer?'transfer':journal?'journal':'payment';
    const paymentMode=doc.paymentMode || event?.paymentMode;
    const method=modes.get(paymentMode) || events.get(paymentMode);
    const digits=wallet?.precision ?? precision;
    const amount=wallet ? m.units/10**(3-digits) : m.debit-m.credit;
    if (!Number.isSafeInteger(amount) || !amount) return;
    const paymentNet=Math.abs(amount);
    const allocatedAmount=m.allocatedAmount ?? (clearance?paymentNet:0);
    const settlement=settlements.get(ref);
    // The FX equivalent is net of withholding, unlike the invoice amount.
    // A wallet's book change also includes cost-basis and revaluation effects.
    const value=wallet ? m.equivalent ?? (settlement && settlement.value-(settlement.tax ?? 0)) : paymentNet;
    if (!Number.isSafeInteger(value) || value<=0) return;
    const line=journal && (lineNo ? doc.lines?.[lineNo-1] : doc.lines?.find(l=>l.account===m.account));
    const invoice=event?.invoice || m.invoice || (invoices.has(line?.reference)?line.reference:'');
    const payee=line?.party || doc.party || event?.party || invoices.get(invoice)?.party ||
      (journal ? counterpart(doc.lines) : '');
    const paymentRateRef=m.rateRef || settlement?.paymentRateRef || doc.paymentRateRef;
    const paymentFxRate=settlement?.paymentFxRate || rates.get(paymentRateRef)?.fxRate;
    const account=wallet ? {fxAccount:m.fxAccount,paymentRateRef,paymentFxRate} : {cashAccount:m.account};
    rows.push({
      key:cashMovementKey(wallet?'fx:'+m.fxAccount:m.account,ref,lineNo),
      ref,paymentRef:ref,headerRef:doc.ref,source,direction:amount>0?'in':'out',
      date,chequeDate:doc.referenceDate || '',chequeNo:doc.referenceNo,payee,invoice,
      ...(event?.type==='advance' && {advance:ref}),
      mode:method?.name || paymentMode || '',confirmed:isChequeMode(method),note:doc.note || event?.note || '',
      ...account,lineNo,value,paymentNet,paymentPrecision:digits,paymentCurrency:wallet?.currency || base,
      clearance,allocations,allocatedAmount,remainingAmount:paymentNet-allocatedAmount,
    });
  }
  if (!cashLines && state.chartOfAccounts && state.journal) cashLines=bankMovements(state);
  for (const line of cashLines || []) add(line);
  for (const m of state.fx?.movements || []) {
    const wallet=wallets.get(m.fxAccount);
    if (wallet && m.units) add(m,wallet);
  }
  return rows;
}
