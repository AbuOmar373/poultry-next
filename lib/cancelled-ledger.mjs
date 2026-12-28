import {moneyFor,TYPES} from './engine.mjs';
import {withholdingRows} from '../public/journal-withholding.js';

// A voucher can produce several independent, balanced entries (for example
// a sale and its cost). Keep their original order and GL line numbering.
// The archive is attached only to voided events, never replayed as a posting.
export function captureLedger(ledger,targets) {
  const {baseCurrency,basePrecision,collections,fx}=ledger;
  const sources=new Map(targets.map(e=>[e.ref,e]));
  const captured=new Map();
  const invoices=new Map(ledger.invoices.map(i=>[i.ref,i]));
  for (const entry of ledger.journal) {
    const event=sources.get(entry.ref);
    if (event?.date!==entry.date) continue;
    if (!captured.has(event.ref)) {
      const invoice=invoices.get(event.invoice || event.ref);
      captured.set(event.ref,{baseCurrency,basePrecision,invoice,entries:[]});
    }
    const accountNames=Object.fromEntries(entry.lines.map(({account})=>[account,ledger.accounts[account][0]]));
    captured.get(event.ref).entries.push({...entry,accountNames});
  }
  for (const [key,rows] of [
    ['settlement',fx.settlements],['movement',fx.movements],['noteAmounts',ledger.notes],
    ['noteAmounts',ledger.returns],['allocation',collections.allocations],['allocation',collections.unlinks],
    ['advance',collections.advances],['remittance',collections.remittances],['withheld',collections.withheld],
  ]) for (const row of rows) {
    const snapshot=captured.get(row.ref);
    if (snapshot) snapshot[key]=row;
  }
  return captured;
}

// Prior versions kept a manual journal's normalized, balanced lines in
// company currency and froze its currency on the header. Do not reprice
// historical sales, stock, payments or any document with unknown currency.
function legacyJournal(data,event,header) {
  if (event.type!=='journal' || header?.baseCurrency!==data.baseCurrency ||
      header.basePrecision!==data.basePrecision || !event.lines?.length) return;
  const {baseCurrency,basePrecision}=data;
  const {date,ref,book,center,dimensions,centerAllocation}=event;
  const money=moneyFor(baseCurrency);
  const gross=event.lines.map(({debit,credit,...line})=>({...line,debit:money(debit),credit:money(credit)}));
  const lines=withholdingRows(gross,event.postedWithholding);
  if (event.postedWithholding?.tax) {
    const {account,debit,credit,...scope}=gross[event.postedWithholding.line-1];
    Object.assign(lines.at(-1),scope);
  }
  const cash=new Set(['111',...data.customAccounts.filter(a=>a.cash).map(a=>a.code)]);
  const counts=new Map();
  for (const line of lines) if (cash.has(line.account)) counts.set(line.account,(counts.get(line.account) || 0)+1);
  lines.forEach((line,i)=>{if (counts.get(line.account)>1) line.lineNo=i+1;});
  const desc=TYPES.journal+' · '+event.note;
  return {baseCurrency,basePrecision,entries:[{date,ref,book,center,dimensions,centerAllocation,desc,flock:'',lines}]};
}

export function readCancelledLedger(data,records,partyKey) {
  if (!records.length) return [];
  const journals=new Map(data.journalEntries.map(e=>[e.ref,e]));
  const rows=[];
  for (const record of records) {
    const {cancelledLedger,...raw}=JSON.parse(record.payload);
    const header=journals.get(raw.ref);
    const snapshot=cancelledLedger ?? legacyJournal(data,raw,header);
    // Clearing all activity can allow a company to change its base currency.
    // Never combine archived minor units from two different ledgers.
    if (!snapshot || snapshot.baseCurrency!==data.baseCurrency || snapshot.basePrecision!==data.basePrecision) continue;
    const {entries,...metadata}=snapshot;
    const {signature,...doc}=header ?? {};
    const party=doc.party || raw.party || metadata.invoice?.party;
    const event={...raw,...doc,seq:record.seq,voided:true,author:record.author,created:record.created,
      ...(party && {party,partyKey:partyKey(party)})};
    for (const entry of entries) rows.push({...entry,...metadata,cancelled:true,event,voidReason:record.void_reason});
  }
  return rows.sort((a,b)=>a.date.localeCompare(b.date));
}
