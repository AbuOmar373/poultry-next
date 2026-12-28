import {compileRule,rulePreferences,splitBankRule,validTargets} from '../../../../public/bank-rules.js';
import {normalizeSearch} from '../../../../public/search-text.js';
import {bankRemaining} from './distribution.js';

const direction=bill=>bill.side==='ar'?'customer':bill.account==='212'?'other':'supplier';
const partyKey=bill=>bill.partyKey || bill.party;
const id=bill=>JSON.stringify([direction(bill),partyKey(bill)]);
const date=day=>Date.parse(day)/86400000;
const words=value=>normalizeSearch(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const match=(phrase,subject)=>(' '+subject+' ').includes(' '+phrase+' ');

export function ruleParties(state) {
  const choices=new Map();
  for (const bill of state.invoices ?? []) if (bill.party && ['ap','ar'].includes(bill.side)) {
    if (!choices.has(id(bill)) || !choices.get(id(bill)).balance && bill.balance) choices.set(id(bill),bill);
  }
  return [...choices.values()].sort((a,b)=>a.party.localeCompare(b.party));
}

function payment(bill) {
  return {kind:'payment',party:bill.party,partyRef:bill.ref,partyKey:partyKey(bill),
    partyType:direction(bill),account:bill.account};
}

function transferIndex(state) {
  const amounts=new Map();
  for (const row of state.bankFeed?.rows ?? []) {
    if (row.fxAccount || row.date<=state.closedThrough || !bankRemaining(row)) continue;
    const value=Math.sign(row.amount)*bankRemaining(row);
    if (!amounts.has(value)) amounts.set(value,[]);
    amounts.get(value).push(row);
  }
  return (row,days)=>{
    if (row.fxAccount) return;
    const candidates=amounts.get(-Math.sign(row.amount)*bankRemaining(row)) ?? [];
    const other=candidates.filter(peer=>peer.cashAccount!==row.cashAccount && Math.abs(date(peer.date)-date(row.date))<=days);
    return other.length===1?other[0]:null;
  };
}

function automaticParties(state) {
  const refs=(state.invoices ?? []).filter(i=>i.party).map(bill=>({bill,
    refs:[bill.ref,bill.supplierBill].filter(Boolean).map(value=>words(value).join(' ')).filter(s=>s.length>=3),
  }));
  const parties=ruleParties(state).map(bill=>({bill,tokens:words(bill.party)}));
  return (row,fuzzy)=>{
    const text=words([row.description,row.memo].filter(Boolean).join(' ')).join(' ');
    if (!text) return;
    const type=row.amount>0?'ar':'ap';
    const found=refs.filter(({bill,refs})=>bill.side===type && refs.some(s=>match(s,text)));
    if (found.length) return new Set(found.map(({bill})=>id(bill))).size===1?found[0].bill:null;
    const names=parties.filter(({bill,tokens})=>bill.side===type && tokens.join(' ').length>=3);
    const exact=names.filter(({tokens})=>match(tokens.join(' '),text));
    if (exact.length || !fuzzy) return exact.length===1?exact[0].bill:null;
    // Omit one word only for longer multi-word names. A collision never
    // preselects either of the two parties, even after translation.
    const close=names.filter(({tokens})=>tokens.length>=3 &&
      tokens.filter(s=>s.length>=2 && match(s,text)).length>=Math.ceil(2*tokens.length/3));
    return close.length===1?close[0].bill:null;
  };
}

export function matchingRules({state,tr=String},force=false) {
  const rules=state.bankFeed?.rules;
  const preferences={...rulePreferences,...rules?.preferences};
  const explicit=(rules?.items ?? []).filter(rule=>validTargets(rule,state))
    .map(rule=>({rule,test:compileRule(rule,state)}));
  const evaluated=new Set(rules?.evaluated);
  const bills=new Map(state.invoices?.map(i=>[i.ref,i]));
  const transfer=transferIndex(state);
  const autoParty=preferences.partyMatching && automaticParties(state);
  function suggest(row) {
    if (!row || !bankRemaining(row) || row.date<=state.closedThrough) return null;
    if (force || preferences.automatic || evaluated.has(row.id)) {
      const chosen=explicit.find(item=>item.test(row))?.rule;
      if (chosen) {
        const base={name:chosen.name,id:chosen.id,kind:chosen.kind};
        if (chosen.kind==='payment') return {...base,...payment(bills.get(chosen.partyRef))};
        if (!chosen.lines) return {...base,account:chosen.account};
        const lines=splitBankRule(chosen.lines,row,state);
        return lines?{...base,lines}:null;
      }
    }
    if (force) return null;
    const bill=autoParty && autoParty(row,preferences.fuzzy);
    if (bill) return {name:tr('مطابقة الطرف'),...payment(bill)};
    const peer=transfer(row,preferences.transferDays);
    if (peer) return {kind:'transfer',account:peer.cashAccount,name:tr('تحويل داخلي'),peer:peer.id};
    return null;
  }
  return {preferences,suggest};
}
