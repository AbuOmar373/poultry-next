import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {voucherTypes} from '../journals/types.js';
import {netSource} from '../journals/withholding.js';
import {partyDirectory} from '../parties/statements.js';
import {payableAdvanceSources} from '../parties/receivable-ledger.js';
import {paymentVoucherIndex} from '../ledger/payment-terms.js';

const index = rows=>new Map(rows?.filter(row=>row.ref).map(row=>[row.ref,row]));
const partyAccounts = new Set(['112','211','212','AD1','AD2','BG1']);
const sideType = {ar:'customer',ap:'supplier'};

// Each wallet defines its unit precision. A market quote is available only
// from its posting date; buy/sell quotes are specific to individual trades.
export function ledgerCurrency(state) {
  const base=baseCurrency(state);
  const digits=new Map([[base,currencyPrecision(state)]]);
  const rates=new Map();
  for (const wallet of state.fx?.accounts ?? []) digits.set(wallet.currency,Number(wallet.precision));
  for (const row of state.fx?.rates ?? []) {
    if (row.purpose!=='market') continue;
    if (!rates.has(row.currency)) rates.set(row.currency,[]);
    rates.get(row.currency).push(row);
  }
  for (const list of rates.values()) list.sort((a,b)=>b.date.localeCompare(a.date));
  const precision=currency=>digits.get(currency) ?? currencyPrecision(currency);
  function quote(currency,day) {
    if (currency===base) return 1;
    const row=rates.get(currency)?.find(r=>r.date<=day);
    return row ? Number(row.fxRate) : null;
  }
  function convert(amount,currency,day) {
    if (!Number.isSafeInteger(amount)) return null;
    if (!amount || currency===base) return amount;
    const price=minorUnits(quote(currency,day),6);
    if (!price) return null;
    const divisor=BigInt(price);
    const scaled=BigInt(Math.abs(amount))*10n**BigInt(precision(currency)+6-precision(base));
    const result=(scaled+divisor/2n)/divisor;
    return result<=BigInt(Number.MAX_SAFE_INTEGER) ? Math.sign(amount)*Number(result) : null;
  }
  return {base,precision,currencies:[...digits.keys()],quote,convert};
}

// The ledger contains one posting per invoice line, with an additional
// cost-of-goods posting for each sale of materials. Match original entries
// before filtering or splitting centers so identical products stay distinct.
function invoiceLines(state,bills) {
  const lines=new WeakMap();
  for (const entries of [state.journal,state.cancelledLedger]) {
    const cursor=new Map();
    for (const entry of entries ?? []) {
      const bill=entry.invoice ?? bills.get(entry.ref);
      if (!bill?.lines || bill.ref!==entry.ref || !entry.lines.some(l=>l.account===bill.account)) continue;
      const i=cursor.get(bill.ref) ?? 0;
      lines.set(entry,bill.lines[i]);
      cursor.set(bill.ref,i+1);
    }
  }
  return lines;
}

function invoiceUnits(e,entry,line,bill,source,change,original) {
  const f=change?.foreign ?? source?.foreign ?? bill?.foreign;
  if (!f || !bill) return;
  const account=line.account;
  let amount;
  // The credit restores both the cash actually refunded and any discount
  // reversed. Only the unpaid remainder clears the party account.
  if (account===bill.account) amount=f.total-(f.refund || 0)-(f.discountReversal || 0);
  else if (account==='113' || account==='213') amount=f.tax;
  else if (e.type==='return_item') {
    if (account===e.cashAccount) amount=f.refund;
    else if (bill.side==='ar' && account===(original?.postedCompanyAccounts?.defaultIncomeAccount || '405')) amount=f.net;
    // A supplier return removes stock at moving average cost, not the
    // original purchase price. Leave its stock and variance in book units.
  } else if (entry.lines.some(l=>l.account===bill.account)) amount=f.net;
  return {currency:f.currency,precision:f.precision,fxRate:f.fxRate ?? bill.foreign?.fxRate,amount};
}

function partyKind(account,side,withholding) {
  if (account==='212' || account==='BG1') return 'other';
  return withholding?.side || sideType[side] ||
    (['112','AD2'].includes(account)?'customer':['211','AD1'].includes(account)?'supplier':'other');
}

function labels(tr,TYPE) {
  return {...TYPE,sale:tr('فاتورة بيع'),purchase:tr('فاتورة شراء'),journal:tr('قيد يومية'),
    reverse_journal:tr('قيد عكسي'),pay:tr('سداد مستحق'),receive:tr('قبض فاتورة'),
    credit_note:tr('إشعار دائن'),debit_note:tr('إشعار مدين'),return_item:tr('مرتجع صنف'),
    fx_revalue:tr('إعادة تقييم العملات'),depreciation:tr('قيد إهلاك'),automatic:tr('قيد آلي')};
}

// Two independent parties can be translated to an identical name. Resolve
// collisions within each party type, as on the receivable/payable statements.
function partyLabels(state) {
  const rows=[...(state.invoices ?? []),...(state.collections?.advances ?? [])];
  return new Map(['ar','ap'].map(side=>[side,new Map(
    partyDirectory(rows.filter(r=>r.side===side)).map(r=>[r.key,r.name])
  )]));
}

// Return source-document data alongside the posted amounts. Never reprice a
// historical transaction from a current quote, especially a partial write-off.
export function ledgerSource(state,tr=String,TYPE={},through) {
  const events=index(state.events);
  const cancelled=index([...(state.cancelledPurchases ?? []),...(state.cancelledSales ?? [])]);
  const names=partyLabels(state);
  const headers=index([...(state.cancelledJournals ?? []),...(state.journalEntries ?? [])]);
  const journalKeys=index(state.journalPartyKeys);
  const sides=new Map();
  for (const {accountType,code} of state.chartOfAccounts ?? []) {
    if (accountType==='Receivable') sides.set(code,'ar');
    if (accountType==='Payable') sides.set(code,'ap');
  }
  const advanceAccounts=new Set(['AD1','AD2']);
  for (const row of state.collections?.advances ?? []) if (row.advanceAccount) advanceAccounts.add(row.advanceAccount);
  const isPartyAccount=id=>partyAccounts.has(id) || sides.has(id);
  const specificParty=new WeakMap();
  function headerParty(doc) {
    if (!doc?.party) return false;
    if (!specificParty.has(doc))
      specificParty.set(doc,doc.lines?.some(l=>l.party || isPartyAccount(l.account)));
    return !specificParty.get(doc);
  }
  const payments=paymentVoucherIndex([...(state.cancelledPayments ?? []),...(state.paymentEntries ?? [])]);
  const bills=index(state.invoices);
  const assetBills=new Map((state.events ?? []).filter(e=>e.type==='asset' && bills.has(e.ref)).map(e=>[e.code,e.ref]));
  const payableAdvance=payableAdvanceSources(state,through);
  const cheques=new Map((state.banking?.cheques ?? []).map(row=>[row.paymentRef,row]));
  const sources=invoiceLines(state,bills);
  const changes=index([...(state.notes ?? []),...(state.returns ?? [])]);
  const {fx={},collections={}}=state;
  const wallets=index(fx.accounts), rates=index(fx.rates);
  const movements=index(fx.movements),settlements=index(fx.settlements);
  const allocations=index([...(collections.allocations ?? []),...(collections.unlinks ?? [])]);
  const advances=index(collections.advances),remittances=index(collections.remittances);
  const withheld=index([...(collections.withheld ?? []),...(collections.reversedWithholding ?? [])]);
  const base=baseCurrency(state),digits=currencyPrecision(state);
  const types=labels(tr,TYPE),subtypes=voucherTypes(tr);
  return (entry,line,i)=>{
    const {ref,date}=entry;
    const event=events.get(ref);
    const e=entry.event ?? (event?.date && event.date!==date ? undefined : event);
    const code=e?.type || (ref.startsWith('DEP-')?'depreciation':'automatic');
    const reversed=code==='reverse_journal';
    const origin=reversed?e.journalRef:ref;
    const manual=code==='journal' || reversed;
    const doc=manual ? (!reversed && entry.event?.lines ? entry.event : headers.get(origin) ?? events.get(origin)) : e;
    const w=manual && doc?.postedWithholding;
    const source=manual ? doc?.lines?.[i] : sources.get(entry);
    const payment=payments.get(ref);
    const allocation=entry.allocation ?? allocations.get(ref);
    const settlement=entry.settlement ?? settlements.get(ref);
    const remittance=entry.remittance ?? remittances.get(ref);
    const advance=entry.advance ?? (advanceAccounts.has(line.account)?payableAdvance({account:line.account,ref}):null) ??
      advances.get(allocation?.advance ?? allocation?.source ?? e?.transactionRef ?? ref);
    const movement=entry.movement ?? movements.get(ref);
    const change=entry.noteAmounts ?? changes.get(ref);
    const invoice=source?.reference || doc?.postedWriteOff?.refs?.[i] || e?.invoice || remittance?.invoice ||
      allocation?.invoice || (code==='asset_edit'?assetBills.get(e.asset):undefined);
    const bill=entry.invoice ?? bills.get(invoice || ref);
    const related=invoice && (events.get(invoice) ?? cancelled.get(invoice));
    const {account}=line;
    const isAdvance=advanceAccounts.has(account);
    const partyAccount=isPartyAccount(account);
    const side=bill?.side ?? advance?.side ?? e?.direction ?? sides.get(account);
    const voucherParty=source?.party || w?.party || doc?.party || bill?.party || advance?.party ||
      allocation?.party || payment?.party || related?.party || events.get(e?.transactionRef)?.party || '';
    const voucherPartyType=!voucherParty?'':isAdvance && advance?.employee?'other':partyKind(account,side,w);
    const hasParty=partyAccount || manual && (source?.party || w?.line===i+1 || !w && headerParty(doc));
    const partyType=hasParty?voucherPartyType:'';
    const partyKey=partyType ? (isAdvance && advance?.key) || bill?.partyKey || advance?.key ||
      (manual && journalKeys.get(origin)?.keys[i]) || e?.partyKey || payment?.partyKey || voucherParty : '';
    const party=partyType ? names.get(side)?.get(partyKey) ?? voucherParty : '';
    const partyRef=party ? bill?.ref || advance?.ref || ref : '';
    // Match the invoice's own control-account leg and the legs clearing it.
    // Including the opposite revenue or cash legs would always net to zero.
    const againstVoucher=source?.reference || (isAdvance && (allocation?.source || payment?.ref || ref)) ||
      (partyAccount && (invoice || bill?.ref)) || e?.transactionRef || e?.paymentRef || e?.journalRef || '';
    const billNo=doc?.billNo || e?.supplierBill || related?.supplierBill || '';
    const billDate=doc?.billDate || e?.billDate || related?.billDate || '';
    const cheque=cheques.get(ref);
    const referenceNo=payment?.referenceNo || doc?.referenceNo || e?.referenceNo || cheque?.chequeNo || '';
    const referenceDate=payment?.referenceDate || doc?.referenceDate || e?.referenceDate || cheque?.chequeDate || '';
    const remarks=[e?.note,source?.remark].filter(Boolean).join(' · ');
    const subtype=manual && (doc?.voucherType || (e.transfer?'contra':e.opening?'opening':'journal'));
    const voucherType=types[code] || entry.desc?.split(' · ')[0] || types.automatic;
    const meta={voucherCode:code,voucherType,voucherRef:payment?.ref || ref,
      ...(e?.installmentNo && {installmentNo:e.installmentNo}),
      ...(line.fxControl && {fxControl:line.fxControl}),
      subtypeCode:subtype || '',voucherSubtype:subtype && subtypes[subtype] || '',
      systemNote:code==='credit_note' || code==='debit_note',
      partyType,party,partyKey,partyRef,voucherParty,voucherPartyType,
      againstVoucher,againstVoucherType:types[(events.get(againstVoucher) ?? cancelled.get(againstVoucher))?.type] || '',
      billNo,billDate,referenceNo,referenceDate,remarks};

    // A dimension offset is a base-currency GL line, never a second
    // receivable, payment, or transaction with the voucher's counterparty.
    if (line.offsetDimension) return {...meta,partyType:'',party:'',partyKey:'',partyRef:'',
      voucherParty:'',voucherPartyType:'',againstVoucher:'',againstVoucherType:'',
      remarks:tr('تسوية البعد المحاسبي')+' · '+line.offsetDimension,
      transactionCurrency:base,transactionPrecision:digits,transactionDebit:line.debit,
      transactionCredit:line.credit,rate:1};

    let units;
    if (manual && source) {
      const rate=rates.get(source.rateRef);
      const currency=source.currency || rate?.currency;
      const fxRate=source.fxRate ?? rate?.fxRate;
      const precision=source.precision ?? currencyPrecision(currency);
      const net=netSource(source,w,i,digits,precision,fxRate);
      if (currency && currency!==base) units={currency,precision,fxRate,
        amount:minorUnits(net.invoiceAmount || (Number(net.debit)?net.debit:net.credit),precision)};
    } else if (code==='sale' || code==='purchase' || change) {
      units=invoiceUnits(e,entry,line,bill,source,change,events.get(e.invoice));
    } else if (account==='FX1' && movement?.units) {
      const wallet=wallets.get(movement.fxAccount),rate=rates.get(movement.rateRef);
      const paymentFx=settlement ?? remittance ?? payment;
      const currency=wallet?.currency ?? paymentFx?.paymentCurrency;
      const precision=wallet?.precision ?? paymentFx?.paymentPrecision;
      if (currency) units={currency,precision,fxRate:rate?.fxRate ?? paymentFx?.paymentFxRate,
        amount:Math.abs(movement.units)/10**(3-precision)};
    } else if (account==='WH1' || account && account===withheld.get(ref)?.account) {
      const tax=entry.withheld ?? withheld.get(ref);
      if (remittance) units={currency:remittance.originalCurrency,precision:remittance.originalPrecision,
        amount:remittance.originalAmount,fxRate:remittance.paymentFxRate};
      else if (tax) units={currency:tax.paymentCurrency,precision:tax.paymentPrecision,
        amount:tax.paymentTax,fxRate:tax.paymentFxRate};
    } else if (isAdvance) {
      const f=advance?.foreign;
      // Unlinking a payment creates an advance for its cash portion. Its
      // invoice leg still reverses the gross amount, including the discount.
      if (f) units={...f,amount:allocation && advance.ref!==ref ?
        allocation.advanceAmount ?? allocation.foreign?.amount : f.total};
    } else if (partyAccount && settlement) units=settlement;
    else if (partyAccount && allocation?.foreign) units={...allocation.foreign,fxRate:bill?.foreign?.fxRate};
    if (units?.currency && Number.isSafeInteger(units.amount) && units.amount>=0)
      return {...meta,transactionCurrency:units.currency,transactionPrecision:units.precision,
        transactionDebit:line.debit?units.amount:0,transactionCredit:line.credit?units.amount:0,
        rate:Number(units.fxRate) || (units.currency===base?1:null)};
    return {...meta,transactionCurrency:base,transactionPrecision:digits,
      transactionDebit:line.debit,transactionCredit:line.credit,rate:1};
  };
}
