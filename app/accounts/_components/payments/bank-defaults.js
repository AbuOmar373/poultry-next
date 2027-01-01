const directory=state=>state.bankDirectory?.accounts || [];
export const freshPayment=action=>['new','receive','pay','transfer'].includes(action);

// Explicit voucher, payment mode and farm settings retain precedence.
// Version zero is the initial cash fallback supplied by the store.
export function paymentAccounts(state,type,source,method,action,date) {
  const settings=state.accountingSettings;
  const company=state.professional?.find(r=>r.kind==='company');
  const preferred=method?.modeType==='bank'?company?.defaultBankAccount:
    method?.modeType==='cash'?company?.defaultCashAccount:company?.defaultCashAccount || company?.defaultBankAccount;
  const cashAccount=source.cashAccount || method?.defaultAccount || preferred || settings.cashAccount;
  const original={cashAccount,fxAccount:source.fxAccount,paymentRateRef:source.paymentRateRef};
  if (!freshPayment(action) || source.cashAccount || source.fxAccount || method?.defaultAccount ||
      preferred || method?.modeType==='cash' || settings.version || settings.cashAccount!=='111') return original;
  const bank=directory(state).find(row=>row.isCompanyAccount && row.isDefault && !row.disabled && row.date<=date);
  if (!bank) return original;
  if (bank.cashAccount && state.chartOfAccounts.some(a=>a.code===bank.cashAccount && a.cash &&
      !a.isGroup && !a.disabled && !a.frozen)) return {cashAccount:bank.cashAccount};
  if (type==='transfer' || !bank.fxAccount) return original;
  const wallet=state.fx?.accounts.find(a=>a.ref===bank.fxAccount && a.date<=date);
  if (!wallet) return original;
  const rate=(state.fx.rates || []).filter(r=>r.currency===wallet.currency && r.date<=date &&
    (r.purpose==='market' || r.purpose===(type==='pay'?'buy':'sell'))).sort((a,b)=>b.date.localeCompare(a.date))[0];
  return {cashAccount,fxAccount:wallet.ref,paymentRateRef:rate?.ref};
}

export function partyBank(state,type,party,name,date) {
  if (type==='transfer' || !name.trim()) return;
  const employee=type==='pay' && party && (state.invoices.some(i=>i.ref===party.ref && i.account==='212') ||
    state.collections?.advances?.some(a=>a.ref===party.ref && a.employee));
  const partyType=type==='receive'?'customer':employee?'employee':'supplier';
  const matches=directory(state).filter(row=>!row.isCompanyAccount && row.partyType===partyType &&
    row.isDefault && !row.disabled && row.date<=date &&
    (party && row.partyKey ? row.partyKey===party.key : row.party===name.trim()));
  return matches.length===1?matches[0]:undefined;
}

// A suspended profile is unavailable to bank methods. The underlying ledger
// remains usable for ordinary cash transactions and historical drafts.
export function paymentBankHints(ctx,form,action) {
  const {state,url,E,tr}=ctx;
  const f=form.elements;
  const hint=form.querySelector('[data-pe-party-bank]');
  const disabled=directory(state).filter(row=>row.isCompanyAccount && row.disabled);
  const options=[];
  for (const account of disabled) {
    const fields=account.fxAccount?[f.fxAccount]:[f.cashAccount,f.toAccount];
    for (const input of fields) {
      const option=Array.from(input?.options || []).find(o=>o.value===(account.fxAccount || account.cashAccount));
      if (option) options.push({option,input});
    }
  }
  return (method,party)=>{
    if (freshPayment(action)) for (const {option,input} of options) {
      const bank=method?.modeType==='bank';
      option.hidden=bank;
      option.disabled=bank || input===f.toAccount && option.value===f.cashAccount.value;
      if (bank && option.selected) input.value='';
    }
    const row=partyBank(state,f.type.value,party,f.party.value,f.date.value);
    hint.hidden=!row;
    if (row) {
      const label=[row.bank,row.accountName,row.accountTail && '•••• '+row.accountTail,
        row.ibanTail && 'IBAN •••• '+row.ibanTail].filter(Boolean).join(' · ');
      hint.innerHTML=E(tr('الحساب المصرفي الافتراضي للطرف'))+' · <a rel="noopener" target="_blank" href="'+
        E(url('bank-accounts',{baRef:row.ref}))+'"><bdi>'+E(label)+'</bdi></a>';
    } else hint.replaceChildren();
  };
}
