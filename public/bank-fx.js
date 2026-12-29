import {chequeDates} from './cheque-dates.js';

// Single cash legs keep their legacy identity. Repeated accounts use the
// original journal position, never an index into filtered or sorted rows.
export const cashMovementKey = (account, ref, lineNo) =>
  JSON.stringify(lineNo === undefined ? [account, ref] : [account, ref, lineNo]);

export function bankMovements(state) {
  const accounts = new Set(state.chartOfAccounts.filter(a => a.cash).map(a => a.code));
  const openings = new Set((state.events ?? state.records ?? []).filter(e => e.type === 'open_cash' || e.opening).map(e => e.ref));
  const matches = new Map();
  for (const c of state.clearances ?? []) {
    const key = cashMovementKey(c.cashAccount,c.transactionRef,c.lineNo);
    if (!matches.has(key)) matches.set(key,[]);
    matches.get(key).push(c);
  }
  return state.journal.flatMap(({date,ref,desc,book,lines}) => openings.has(ref) ? [] :
    lines.filter(l => accounts.has(l.account)).map(l => {
      const parts = matches.get(cashMovementKey(l.account,ref,l.lineNo)) ?? [];
      const amount = Math.abs(l.debit - l.credit);
      const allocatedAmount = parts.reduce((n,c)=>n+(c.allocatedAmount ?? amount),0);
      const remainingAmount = amount - allocatedAmount;
      return {date,ref,desc,...(book && {book}),...l,allocatedAmount,remainingAmount,
        ...(parts[0]?.allocatedAmount && {allocations:parts}),
        clearance:remainingAmount === 0 ? parts.at(-1) : undefined};
    }));
}

// Payment headers may own multiple settlement legs. Keep their common
// reference but match against the individual ledger movement identities.
export function bankVoucherIndex(state) {
  const events=new Map((state.events || []).map(e=>[e.ref,e]));
  const invoices=new Map((state.invoices || []).map(i=>[i.ref,i]));
  const cheques=new Map((state.banking?.cheques || []).map(c=>[c.paymentRef,c]));
  const headers=new Map();
  for (const p of state.paymentEntries || []) for (const ref of p.refs || [p.ref]) headers.set(ref,p);
  for (const j of state.journalEntries || []) headers.set(j.ref,j);
  const vouchers=new Map();
  function add(ref) {
    if (vouchers.has(ref)) return;
    const e=events.get(ref) || {}, header=headers.get(ref) || e;
    const cheque=cheques.get(ref);
    const invoice=invoices.get(e.invoice || header.partyRef || ref);
    const kind=header.type==='transfer' || header.transfer?'transfer':
      header.type==='journal' || header.voucherType?'journal':
      ['pay','receive','advance','refund_advance'].includes(header.type)?'payment':'other';
    const side=invoice?.side || e.direction || (header.type==='pay'?'ap':header.type==='receive'?'ar':'');
    const partyType=invoice?.account==='212' || e.employee?'employee':
      side==='ar'?'customer':side==='ap'?'supplier':'';
    vouchers.set(ref,{kind,header:header.ref || ref,partyType,
      party:header.party || invoice?.party || e.party || cheque?.payee || '',
      number:cheque?.chequeNo || header.referenceNo,date:cheque?.chequeDate || header.referenceDate,
      referenceNo:header.referenceNo});
  }
  for (const j of state.journal || []) add(j.ref);
  for (const m of state.fx?.movements || []) if (m.units) add(m.ref);
  return vouchers;
}

const canonicalParty=name=>name.trim().normalize('NFKC').toUpperCase().replace(/\s+/g,' ');
function matchingIndex(state,options,filters) {
  const vouchers=bankVoucherIndex(state);
  const invoices=new Map((state.invoices || []).map(i=>[i.ref,i]));
  const find=candidateIndex(state,{...options,filters,vouchers});
  const candidates=row=>{
    const options=find(row);
    if (!row.party) return options;
    const name=canonicalParty(invoices.get(row.partyRef)?.party || row.party);
    return options.filter(m=>{
      const doc=vouchers.get(m.ref);
      return doc?.party && canonicalParty(doc.party)===name &&
        (!doc.partyType || !row.partyType || doc.partyType===row.partyType);
    });
  };
  return {candidates,references:referenceIndex(state,options.cash,vouchers)};
}

// One-click and legacy automatic matching use exact amounts. Distribution
// (reviewed or explicitly enabled) consumes the current residual instead.
function candidateIndex(state, {mode, cash, fx, filters, vouchers}) {
  const accounts = new Map((state.fx?.accounts ?? []).map(a => [a.ref,a]));
  const cheques = new Map((state.banking?.cheques ?? []).map(c=>[c.paymentRef,c]));
  const due = chequeDates(state);
  const byReference=filters?.referenceFrom || filters?.referenceTo;
  if ((byReference || due.size) && !vouchers) vouchers=bankVoucherIndex(state);
  const index = new Map();
  const key = (account, amount, wallet, remaining) => {
    const value = mode === 'distribution' ? Math.sign(amount) :
      mode === 'automatic' ? Math.sign(amount) * remaining : amount;
    return JSON.stringify([wallet,account,value]);
  };
  function add(account, amount, wallet, leg, allocatedAmount=0) {
    if (!amount || !Number.isSafeInteger(amount) || (mode === 'exact' && allocatedAmount)) return;
    if (byReference) {
      const day=vouchers.get(leg.ref)?.date;
      if (!day || day<filters.referenceFrom || day>filters.referenceTo) return;
    }
    const remainingAmount = Math.abs(amount) - allocatedAmount;
    if (remainingAmount <= 0) return;
    const id = key(account,amount,wallet,remainingAmount);
    if (!index.has(id)) index.set(id,[]);
    const maturity=due.get(leg.ref);
    index.get(id).push({...leg,amount,allocatedAmount,remainingAmount,
      ...(maturity && {due:maturity,chequeNo:vouchers.get(leg.ref)?.number})});
  }
  if (cash && state.chartOfAccounts && state.journal) for (const m of bankMovements(state)) {
    if (m.clearance) continue;
    add(m.account,m.debit-m.credit,false,m,m.allocatedAmount);
  }
  if (fx) {
    const details = new Map((state.records ?? []).map(r=>[r.ref,r.detail]));
    for (const m of state.fx?.movements ?? []) {
      const {ref,date,units,fxAccount,clearance} = m;
      const wallet = accounts.get(fxAccount);
      const cheque = cheques.get(ref);
      if (!wallet || !units || clearance || cheque?.clearance) continue;
      // Wallet units are thousandths. Statement and allocation amounts are
      // integers in the wallet's own precision, including net cheque amounts.
      add(fxAccount,units / 10 ** (3-wallet.precision),true,{
        ref,date,due:date,
        desc:cheque ? cheque.chequeNo+' · '+cheque.payee : details.get(ref) || m.invoice || wallet.fxName,
        ...(cheque ? {chequeRef:cheque.ref} : {}),
      },m.allocatedAmount);
    }
  }
  return row => {
    if (row.clearanceRef || row.remainingAmount === 0 || (mode === 'exact' && row.allocatedAmount) ||
        row.date <= state.closedThrough || !Number.isSafeInteger(row.amount) || !row.amount) return [];
    if (row.fxAccount) {
      const account = accounts.get(row.fxAccount);
      if (!account || account.currency !== row.currency || account.precision !== row.precision ||
          row.date < account.date) return [];
    }
    const id = key(row.fxAccount ?? row.cashAccount,row.amount,!!row.fxAccount,row.remainingAmount ?? Math.abs(row.amount));
    return (index.get(id) ?? []).filter(m => m.date <= row.date && (!m.due || m.due <= row.date));
  };
}

export const cashIndex = state => candidateIndex(state,{mode:'exact',cash:true});
export const walletIndex = state => candidateIndex(state,{mode:'exact',fx:true});
export const bankCandidateIndex = (state,filters) => candidateIndex(state,{mode:'distribution',cash:true,fx:true,filters});
export const bankCandidates = (state,row) => bankCandidateIndex(state)(row);

export function fxCandidates(state,row) {
  return walletIndex(state)(row);
}

function referenceIndex(state,cash,vouchers) {
  // A reference to a known but ineligible movement (already cleared,
  // another amount, or another wallet) must not trigger a date-only match.
  const identifiers = new Map();
  const composite = new Set();
  const index = (key,ref) => {
    if (!key) return;
    key = key.toUpperCase();
    if (!identifiers.has(key)) identifiers.set(key,new Set());
    identifiers.get(key).add(ref);
    if (/[^\p{L}\p{N}_-]/u.test(key)) composite.add(key);
  };
  if (cash) for (const j of state.journal ?? []) index(j.ref,j.ref);
  for (const m of state.fx?.movements ?? []) if (m.units) index(m.ref,m.ref);
  for (const c of state.banking?.cheques ?? []) if (cash || c.fxAccount) index(c.chequeNo,c.paymentRef);
  for (const [ref,voucher] of vouchers) index(voucher.referenceNo,ref);
  // A payment covering multiple invoices owns all those ledger references.
  // A number reused by two independent documents must stay ambiguous.
  const uniqueDocument=refs=>refs.size===1 || refs.size>1 &&
    new Set([...refs].map(ref=>vouchers.get(ref)?.header || ref)).size===1;
  return row => {
    // A reviewed reference overrides free text. If it cannot be resolved,
    // never silently downgrade it to an amount- or date-only match.
    if (row.reference) {
      const known=identifiers.get(row.reference.toUpperCase()) || new Set();
      return {known,ambiguous:!uniqueDocument(known)};
    }
    const text = (row.description || '').toUpperCase();
    const known = new Set();
    const spans = [];
    let ambiguous = false;
    function record(key,at) {
      const refs = identifiers.get(key);
      if (!refs) return;
      // A masked account suffix is not a cheque number. A single token
      // can also name different vouchers (case or cheque number aliases).
      const end = at + key.length;
      const numberFragment = /^\p{N}+$/u.test(key) &&
        (/[•*]$/u.test(text.slice(0,at)) || /\p{N}[.,/٫٬]$/u.test(text.slice(0,at)) ||
          /^[.,/٫٬]\p{N}/u.test(text.slice(end)));
      if (!uniqueDocument(refs) || numberFragment || spans.some(([a,b])=>a<end && b>at)) ambiguous = true;
      spans.push([at,end]);
      for (const ref of refs) known.add(ref);
    }
    for (const match of text.matchAll(/[\p{L}\p{N}_-]+/gu)) {
      record(match[0],match.index);
    }
    // References containing punctuation (e.g. JV/9) won't be a single
    // word. Also recognize them when already cleared or for another amount.
    for (const key of composite) {
      for (let at=text.indexOf(key); at>=0; at=text.indexOf(key,at+1)) {
        const adjacent = (text[at-1] || '') + (text[at+key.length] || '');
        if (/[\p{L}\p{N}_-]/u.test(adjacent)) continue;
        record(key,at);
        break;
      }
    }
    return {known,ambiguous};
  };
}

// Use exact references for delayed entries, or a single same-day leg.
// Never take the first of two equal amounts. Uniqueness must hold in
// both directions, including a second bank row pointing at the same leg.
export function automaticMatches(state,rows,filters) {
  const cash = rows.some(r=>r.cashAccount);
  const {candidates,references}=matchingIndex(state,{mode:'automatic',cash,fx:rows.some(r=>r.fxAccount)},filters);
  const claims = new Map();
  const pairs = [];
  for (const row of rows) {
    const eligible = candidates(row);
    if (!eligible.length) continue;
    const {known,ambiguous} = references(row);
    if (ambiguous && !known.size) continue;
    const options = eligible.filter(m=>known.size ? known.has(m.ref) : (m.due ?? m.date) === row.date);
    // A matching residual can make either side ambiguous. Count the claim
    // without ever completing a partially allocated voucher or row here.
    for (const m of options) claims.set(m,(claims.get(m) ?? 0)+1);
    if (!ambiguous && known.size <= 1 && options.length === 1 && !row.allocatedAmount && !options[0].allocatedAmount)
      pairs.push({row,movement:options[0]});
  }
  return pairs.filter(p=>claims.get(p.movement)===1);
}

const unallocated = row => row.remainingAmount ?? Math.abs(row.amount);
const whole = movement => ({movement,allocatedAmount:movement.remainingAmount});
function portions(movements,left) {
  const allocations = [];
  for (const movement of movements) {
    const allocatedAmount = Math.min(left,movement.remainingAmount);
    allocations.push({movement,allocatedAmount});
    left -= allocatedAmount;
    if (!left) break;
  }
  return allocations;
}

// A reference to a whole journal does not identify one of its repeated
// cash lines. Nor may a reference to an unavailable voucher be ignored.
function referenced(eligible,{known,ambiguous}) {
  const options = eligible.filter(m=>known.has(m.ref));
  const complete = !ambiguous && options.length === known.size &&
    new Set(options.map(m=>m.ref)).size === known.size;
  return {options,complete};
}

// Plan the entire account window before spending any amount. Two deposits
// naming one voucher are safe together only when both fit. If they compete,
// neither the import order nor the date should choose a winner.
export function automaticBankAllocations(state,rows,filters) {
  const {candidates,references}=matchingIndex(state,{mode:'distribution',cash:true,fx:true},filters);
  const proposed = [], blocked = new Set(), claimed = new Map();
  for (const row of rows) {
    const eligible = candidates(row);
    if (!eligible.length) continue;
    const info = references(row);
    if (info.ambiguous && !info.known.size) continue;
    const left = unallocated(row);
    let allocations;
    if (info.known.size) {
      const {options,complete} = referenced(eligible,info);
      // Multiple explicit references may be posted together only when
      // all are fully covered. A smaller total needs a reviewed split.
      if (!complete || (options.length>1 && options.reduce((n,m)=>n+m.remainingAmount,0)>left)) {
        for (const m of options) blocked.add(m);
        continue;
      }
      allocations = portions(options,left);
    } else {
      const exact = eligible.filter(m=>(m.due ?? m.date)===row.date && m.remainingAmount===left);
      if (exact.length!==1 || row.allocatedAmount || exact[0].allocatedAmount) {
        for (const m of exact) blocked.add(m);
        continue;
      }
      allocations = exact.map(whole);
    }
    for (const {movement,allocatedAmount} of allocations) {
      const amount = (claimed.get(movement) ?? 0) + allocatedAmount;
      if (amount>movement.remainingAmount) blocked.add(movement);
      claimed.set(movement,amount);
    }
    proposed.push({row,allocations});
  }
  return proposed.flatMap(({row,allocations})=>allocations.some(a=>blocked.has(a.movement))
    ? [] : allocations.map(a=>({row,...a})));
}

// Search only in the interactive preview. Each sum carries either its unique
// path or null (several paths). Snapshot each round to use a leg at most once.
// Stop on large searches rather than treating the first solution as unique.
function uniqueCombination(legs,target) {
  const paths = new Map([[0,{}]]);
  let budget = 60000;
  for (const movement of legs) {
    if (movement.remainingAmount>target) continue;
    if ((budget-=paths.size)<0) return null;
    for (const [sum,previous] of [...paths]) {
      const next = sum + movement.remainingAmount;
      if (next>target) continue;
      paths.set(next,paths.has(next) || !previous ? null : {movement,previous});
    }
    if (paths.get(target)===null) return null;
  }
  const result = [];
  for (let path=paths.get(target);path?.movement;path=path.previous) result.push(path.movement);
  return result.reverse();
}

// Suggestions can use amount evidence alone, but never authorize a write.
// Use the exact same eligible legs and account precision as the server.
export function suggestBankDistribution(state,row,filters) {
  const {candidates,references}=matchingIndex(state,{mode:'distribution',cash:true,fx:true},filters);
  const eligible = candidates(row);
  const none = {reason:'unavailable',allocations:[]};
  const ambiguous = {reason:'ambiguous',allocations:[]};
  if (!eligible.length) return none;
  const info = references(row);
  if (info.ambiguous && !info.known.size) return none;
  const left = unallocated(row);
  if (info.known.size) {
    const {options,complete} = referenced(eligible,info);
    if (!complete) return options.length ? ambiguous : none;
    if (options.length>100) return none;
    const allocations = portions(options,left);
    // Do not quietly drop a named voucher when the amount is insufficient.
    return allocations.length===options.length ? {reason:'reference',allocations} : ambiguous;
  }
  const exact = eligible.filter(m=>m.remainingAmount===left);
  if (exact.length) return exact.length===1 ? {reason:'exact',allocations:exact.map(whole)} : ambiguous;
  const total = eligible.reduce((n,m)=>n+m.remainingAmount,0);
  if (total<=left || eligible.length===1) {
    if (eligible.length>100) return none;
    return {reason:total===left ? 'combination' : 'partial',allocations:portions(eligible,left)};
  }
  const combination = uniqueCombination(eligible,left);
  if (!combination?.length) return ambiguous;
  return combination.length<=100 ? {reason:'combination',allocations:combination.map(whole)} : none;
}
