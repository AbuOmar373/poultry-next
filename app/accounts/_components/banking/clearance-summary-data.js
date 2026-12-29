import {bankMovements} from '../../../../public/bank-fx.js';

const byRef=rows=>new Map((rows ?? []).map(row=>[row.ref,row]));
const distinct=values=>[...new Set(values.filter(Boolean))];
const order={journal:0,payment:1,purchase:2,sales:3,other:4};
const checked=n=>{
  if (!Number.isSafeInteger(n)) throw RangeError();
  return n;
};

// Older invoice submissions posted a companion event with a server-generated
// UUID. Never infer an invoice payment from a matching date or party alone.
function immediatePayment(event,invoice) {
  if (!invoice || event.date!==invoice.date ||
      !(event.type==='pay' && invoice.type==='purchase' || event.type==='receive' && invoice.type==='sale')) return false;
  if (event.postedInvoicePayment!==undefined) return event.postedInvoicePayment===true;
  return event.ref.startsWith(event.type.toUpperCase()+'-') &&
    /^(?:PAY|RECEIVE)-[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(event.ref);
}

function documentKind(type) {
  if (type==='journal' || type==='reverse_journal') return 'journal';
  if (['pay','receive','advance','refund_advance','transfer'].includes(type)) return 'payment';
  if (type==='purchase') return 'purchase';
  if (type==='sale') return 'sales';
  return 'other';
}

function counterparties(state,refs) {
  const sides=new Map();
  for (const entry of state.journal ?? []) {
    if (!refs.has(entry.ref)) continue;
    const debit=new Set(),credit=new Set();
    for (const line of entry.lines) {
      if (line.debit) debit.add(line.account);
      if (line.credit) credit.add(line.account);
    }
    sides.set(entry.ref,{debit,credit});
  }
  return (ref,amount)=>Array.from(sides.get(ref)?.[amount>0?'credit':'debit'] ?? []);
}

// The report filters by posting date only. The clearance may belong to a
// later day or month, and a single leg can have several partial allocations.
function postedLeg(m,amount,match) {
  const total=Math.abs(amount);
  const allocations=match.allocations?.length ? match.allocations : match.clearance ? [match.clearance] : [];
  const parts=allocations.map(({ref,date,allocatedAmount=total})=>({ref,date,allocatedAmount}));
  const matched=parts.length ? parts.reduce((sum,p)=>checked(sum+p.allocatedAmount),0) : match.allocatedAmount ?? 0;
  if (!Number.isSafeInteger(matched) || matched<0 || matched>total) throw RangeError();
  return {ref:m.ref,lineNo:m.lineNo,amount,matched,parts};
}

export function clearanceEntries(state,key,from,to) {
  if (!key || !from || !to || from>to) return [];
  const foreign=key.startsWith('fx:');
  const wallet=foreign && state.fx?.accounts?.find(a=>a.ref===key.slice(3));
  if (foreign ? !wallet : !state.chartOfAccounts?.some(a=>a.code===key && a.cash && !a.isGroup)) return [];
  const source=wallet ? state.fx.movements : bankMovements(state);
  const entries=source.filter(m=>(wallet ? m.fxAccount===wallet.ref && m.units : m.account===key) &&
    m.date>=from && m.date<=to);
  if (!entries.length) return [];
  const events=byRef(state.events ?? state.records),invoices=byRef(state.invoices);
  const journals=byRef(state.journalEntries),advances=byRef(state.collections?.advances);
  const payments=new Map(),groups=new Map(),rows=[];
  for (const p of state.paymentEntries ?? []) for (const ref of p.refs ?? [p.ref]) payments.set(ref,p);
  const cheques=new Map((state.banking?.cheques ?? []).map(c=>[c.paymentRef,c]));
  const opposite=counterparties(state,new Set(entries.map(m=>m.ref)));
  const accountLabel=code=>[code,state.accounts?.[code]?.[0]].filter(Boolean).join(' · ');
  for (const m of entries) {
    const event=events.get(m.ref) ?? m;
    const payment=payments.get(m.ref);
    const invoice=events.get(event.invoice);
    const immediate=!payment && immediatePayment(event,invoice);
    const doc=immediate ? invoice : payment || journals.get(m.ref) || event;
    if (event.voided || doc.voided || event.opening || doc.opening || doc.voucherType==='opening' ||
        event.type==='open_cash') continue;
    // FX movements store thousandths of a wallet unit. Bank allocations
    // already use that wallet's minor units, independently of the invoice.
    const amount=checked(wallet ? m.units/10**(3-wallet.precision) : m.debit-m.credit);
    if (!amount) continue;
    const cheque=cheques.get(m.ref);
    const leg=postedLeg(m,amount,wallet && (cheque?.clearance || cheque?.allocations?.length) ? cheque : m);
    const type=doc.transfer ? 'transfer' : doc.type || event.type;
    const kind=documentKind(type);
    const bill=invoices.get(event.invoice || doc.partyRef || doc.ref) || advances.get(event.transactionRef || event.ref);
    const party=doc.party || bill?.party || event.party || invoice?.party || cheque?.payee || '';
    const partySide=bill?.side || event.direction || (type==='pay' || type==='purchase'?'ap':
      type==='receive' || type==='sale'?'ar':'');
    const partyKind=!party?'':bill?.account==='212' || bill?.employee?'employee':
      partySide==='ap'?'supplier':partySide==='ar'?'customer':'';
    const reference=cheque?.chequeNo || doc.referenceNo || event.referenceNo || doc.supplierBill || '';
    const referenceDate=cheque?.chequeDate || doc.referenceDate || event.referenceDate || '';
    const againstAccounts=kind==='journal' || !party ? opposite(m.ref,amount) : [];
    // A payment covering several invoices and an advance has one signed
    // amount. Journal lines retain separate clearance identities.
    const group=payment && JSON.stringify([doc.ref,m.date,Math.sign(amount)]);
    let row=groups.get(group);
    if (!row) {
      row={kind,type,ref:doc.ref,date:m.date,lineNo:m.lineNo,againstAccounts,
        against:againstAccounts.map(accountLabel).join('، ') || party,party,partyKind,
        partyKey:bill?.partyKey || bill?.key || doc.partyKey || party,partyRef:bill?.ref || doc.partyRef || '',
        legs:[],amount:0,matched:0};
      if (group) groups.set(group,row);
      rows.push(row);
    }
    row.legs.push({...leg,reference,referenceDate});
    row.amount=checked(row.amount+amount);
    row.matched=checked(row.matched+leg.matched);
  }
  for (const row of rows) {
    row.reference=distinct(row.legs.map(l=>l.reference)).join('، ');
    row.referenceDate=distinct(row.legs.map(l=>l.referenceDate)).join('، ');
    row.left=Math.abs(row.amount)-row.matched;
    row.status=row.left===0?'cleared':row.matched?'partial':'pending';
    row.clearanceDate=row.left?'':row.legs.flatMap(l=>l.parts.map(p=>p.date)).sort().at(-1) || '';
  }
  return rows.sort((a,b)=>a.date.localeCompare(b.date) || order[a.kind]-order[b.kind] ||
    b.ref.localeCompare(a.ref) || (a.lineNo || 0)-(b.lineNo || 0));
}
