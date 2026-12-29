import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {bankMovements,cashMovementKey} from '../../../../public/bank-fx.js';
import {matchesSearch} from '../../../../public/search-text.js';
import {chequeReferences} from './cheque-references.js';
import {sourceKey} from './review.js';

const byRef=rows=>new Map((rows || []).map(row=>[row.ref,row]));
const distinct=values=>[...new Set(values.filter(Boolean))];
const sum=(a,b)=>{
  if (!Number.isSafeInteger(a+b)) throw RangeError();
  return a+b;
};
export function chequeAccount(state,row) {
  const wallet=row.fxAccount && state.fx?.accounts.find(a=>a.ref===row.fxAccount);
  const code=sourceKey(row);
  const name=wallet?wallet.fxName:state.accounts?.[code]?.[0];
  const profile=state.banking.profiles.find(p=>sourceKey(p)===code);
  const bank=state.bankDirectory?.accounts.find(a=>a.isCompanyAccount && sourceKey(a)===code);
  const currency=wallet?.currency || baseCurrency(state);
  return {code,bank,profile,currency,precision:wallet?.precision ?? currencyPrecision(state),
    ...(row.fxAccount?{fxAccount:row.fxAccount}:{cashAccount:row.cashAccount}),
    label:distinct([profile?.name || bank?.bank,name,currency,wallet?.ref || code]).join(' · ')};
}

// A payment can cover several invoices and an advance. It has one printed
// face amount, while each posting keeps its own bank match and open amount.
export function chequeData(state) {
  const movements=new Map(bankMovements(state).map(m=>[cashMovementKey(m.account,m.ref,m.lineNo),m]));
  const events=byRef(state.events || state.records);
  const invoices=byRef(state.invoices);
  const unlinks=new Map((state.collections?.unlinks || []).map(u=>[u.source,u.advance]));
  const accounts=new Map();
  const account=row=>{
    const key=sourceKey(row);
    if (!accounts.has(key)) accounts.set(key,chequeAccount(state,row));
    return accounts.get(key);
  };
  for (const profile of state.banking.profiles) account(profile);
  const references=chequeReferences(state,movements.values());
  const direct=new Set(references.filter(r=>r.confirmed).map(r=>r.paymentRef));
  const eligible=state.banking.eligible.filter(p=>!direct.has(p.ref)).map(p=>{
    const doc=events.get(p.ref);
    return {...p,account:account(p),date:doc?.date || '',net:p.paymentNet ?? p.value};
  });
  const issues=state.banking.cheques.map(c=>{
    const movement=c.fxAccount?c:movements.get(cashMovementKey(c.cashAccount,c.paymentRef)) || {};
    return {...c,headerRef:c.paymentRef,source:'issue',direction:'out',confirmed:true,
      note:events.get(c.ref)?.note,party:invoices.get(c.invoice)?.party,
      postingDate:events.get(c.paymentRef)?.date,clearance:movement.clearance,
      allocations:movement.allocations,allocatedAmount:movement.allocatedAmount};
  });
  const groups=new Map();
  for (const row of [...issues,...references]) {
    const a=account(row);
    const key=JSON.stringify([row.source,row.headerRef,a.code,row.direction]);
    const net=row.paymentNet ?? row.value;
    const parts=row.allocations?.length?row.allocations:row.clearance?[row.clearance]:[];
    const matched=row.allocatedAmount ?? (row.clearance?net:0);
    if (!groups.has(key)) groups.set(key,{...row,key,account:a,legs:[],matches:[],net:0,matched:0,value:0});
    const group=groups.get(key);
    group.legs.push({...row,net,matched,parts,unlinked:unlinks.has(row.paymentRef),advance:unlinks.get(row.paymentRef) || row.advance});
    group.matches.push(...parts);
    group.value=sum(group.value,row.value);
    group.net=sum(group.net,net);
    group.matched=sum(group.matched,matched);
  }
  const rows=Array.from(groups.values());
  for (const r of rows) {
    r.left=r.net-r.matched;
    r.status=!r.left?'cleared':r.matched?'partial':'pending';
    r.invalid=r.matches.some(p=>p.date<r.date || p.date<r.chequeDate);
    r.clearedOn=!r.left?r.matches.map(p=>p.date).sort().at(-1):'';
    r.invoices=distinct(r.legs.map(l=>l.invoice));
    r.parties=distinct(r.legs.flatMap(l=>[l.payee,l.party]));
    if (r.source!=='issue') r.payee=r.parties.length===1?r.parties[0]:'';
    r.advances=distinct(r.legs.map(l=>l.advance));
  }
  return {rows,eligible,accounts};
}
export function chequeReport(state,params=new URLSearchParams(),day) {
  const data=chequeData(state);
  const view=params.get('chView') || 'all',order=params.get('chOrder');
  const key=params.has('fxAccount')?'fx:'+params.get('fxAccount'):params.get('account');
  const from=params.get('chFrom'),to=params.get('chTo'),basis=params.get('chBasis');
  const currency=params.get('chCurrency'),source=params.get('chSource'),template=params.get('chTemplate');
  const status=params.get('chState'),term=params.get('chTerm');
  const within=date=>!(from || to) || date && (!from || date>=from) && (!to || date<=to);
  const keep=r=>(!key || key===r.account.code) && (!currency || currency===r.account.currency);
  const eligible=data.eligible.filter(r=>keep(r) && within(r.date) &&
    matchesSearch(term,r.party,r.ref,r.invoice,r.account.label));
  const sort=(a,b)=>{
    if (order==='old') return a.date.localeCompare(b.date);
    if (order==='due') return a.chequeDate.localeCompare(b.chequeDate);
    if (order==='number') return a.chequeNo.localeCompare(b.chequeNo,'en',{numeric:true});
    if (order==='amount') return b.value-a.value;
    return b.date.localeCompare(a.date) || b.chequeDate.localeCompare(a.chequeDate);
  };
  const rows=data.rows.filter(r=>{
    if (view==='references'?r.confirmed:!r.confirmed || view!=='all' && r.direction!==view) return false;
    if (!keep(r) || source && source!==r.source || template && r.templateRef!==template) return false;
    if (status==='future'?!(r.left && r.chequeDate>day):
        status==='due'?!(r.left && r.chequeDate && r.chequeDate<=day):
        status==='invalid'?!r.invalid:status==='pending'?!r.left:status && status!==r.status) return false;
    if (basis==='clearance'?(from || to) && !r.matches.some(p=>within(p.date)):
        !within(basis==='posting'?r.postingDate || r.date:r.chequeDate)) return false;
    return matchesSearch(term,r.chequeNo,r.ref,r.headerRef,r.parties,r.invoices,r.advances,r.note,r.mode,
      r.account.label,r.legs.map(l=>l.paymentRef),r.matches.map(m=>m.ref));
  }).sort(sort);
  const totals=new Map();
  for (const r of rows) {
    const {currency,precision}=r.account;
    const id=currency+':'+precision;
    if (!totals.has(id)) totals.set(id,{currency,precision,in:0,out:0,matched:0,left:0});
    const item=totals.get(id);
    item[r.direction]=sum(item[r.direction],r.net);
    item.matched=sum(item.matched,r.matched);
    item.left=sum(item.left,r.left);
  }
  return {accounts:data.accounts,eligible,rows,totals:[...totals.values()],view,key,day};
}
