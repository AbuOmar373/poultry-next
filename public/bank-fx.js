// A bank row is signed in the currency's minor units. Wallet movements
// are signed thousandths, and revaluation has no statement leg.
export function walletIndex(state) {
  const accounts = new Map(state.fx.accounts.map(a => [a.ref,a]));
  const cheques = new Map((state.banking?.cheques ?? []).filter(c=>c.fxAccount).map(c=>[c.paymentRef,c]));
  const details = new Map((state.records ?? []).map(r=>[r.ref,r.detail]));
  const wallets = new Map();
  for (const movement of state.fx.movements) {
    const {ref,date,units,fxAccount,clearance} = movement;
    const wallet = accounts.get(fxAccount);
    if (!wallet || !units || clearance) continue;
    const cheque = cheques.get(ref);
    if (cheque?.clearance) continue;
    const amount = units / 10 ** (3-wallet.precision);
    if (!Number.isSafeInteger(amount)) continue;
    if (!wallets.has(fxAccount)) wallets.set(fxAccount,new Map());
    const byAmount = wallets.get(fxAccount);
    if (!byAmount.has(amount)) byAmount.set(amount,[]);
    byAmount.get(amount).push({ref, date, due:cheque?.chequeDate ?? date,
      desc:cheque ? cheque.chequeNo+' · '+cheque.payee : details.get(ref) || movement.invoice || wallet.fxName,
      ...(cheque ? {chequeRef:cheque.ref,chequeNo:cheque.chequeNo} : {})});
  }
  return row => {
    const account = accounts.get(row.fxAccount);
    if (!account || row.clearanceRef || account.currency !== row.currency || account.precision !== row.precision ||
        row.date < account.date || row.date <= state.closedThrough) return [];
    return (wallets.get(row.fxAccount)?.get(row.amount) ?? []).filter(m=>m.due <= row.date && m.date <= row.date);
  };
}

export function fxCandidates(state,row) {
  return walletIndex(state)(row);
}

// Use exact references for delayed entries, or a single same-day leg.
// Never take the first of two equal amounts. Uniqueness must hold in
// both directions, including a second bank row pointing at the same leg.
export function automaticMatches(state,rows) {
  const candidates = walletIndex(state);
  // A reference to a known but ineligible movement (already cleared,
  // another amount, or another wallet) must not trigger a date-only match.
  const identifiers = new Map();
  const index = (key,ref) => {
    if (!key || key.length<3) return;
    key = key.toUpperCase();
    if (!identifiers.has(key)) identifiers.set(key,new Set());
    identifiers.get(key).add(ref);
  };
  for (const m of state.fx.movements) if (m.units) index(m.ref,m.ref);
  for (const c of state.banking?.cheques ?? []) if (c.fxAccount) index(c.chequeNo,c.paymentRef);
  const claims = new Map();
  const pairs = [];
  for (const row of rows) {
    const eligible = candidates(row);
    const text = (row.description || '').toUpperCase();
    const known = new Set();
    for (const word of text.match(/[\p{L}\p{N}_-]{3,}/gu) ?? []) {
      for (const ref of identifiers.get(word) ?? []) known.add(ref);
    }
    const mentions = ref => {
      if (!ref || ref.length < 3) return false;
      const at = text.indexOf(ref.toUpperCase());
      if (at < 0) return false;
      const adjacent = (text[at-1] || '') + (text[at+ref.length] || '');
      return !/[\p{L}\p{N}_-]/u.test(adjacent);
    };
    const referenced = eligible.filter(m=>mentions(m.ref) || mentions(m.chequeNo));
    if (known.size && !referenced.some(m=>known.has(m.ref))) continue;
    if (known.size>1 && referenced.length===1) continue;
    const options = referenced.length ? referenced : eligible.filter(m=>m.due === row.date);
    for (const m of options) claims.set(m.ref, (claims.get(m.ref) ?? 0) + 1);
    if (options.length === 1) pairs.push({row,movement:options[0]});
  }
  return pairs.filter(p=>claims.get(p.movement.ref)===1);
}
