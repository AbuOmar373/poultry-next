import {minorUnits} from './invoice-currency.js';
import {withholdingQuote,withholdingRate} from './withholding-categories.js';
import {withholdingHistory} from './withholding-history.js';

export const withholdingVouchers = new Set(['journal','cash','bank','card']);
const taxes = new Set(['113','213','WH1']);

// Keep only the effective row and settings. Historical GL replay must not
// reprice a journal when a group, threshold, or remittance account changes.
function journalCategory(event,state) {
  const w = event.withholding;
  if (event.postedWithholding === w && w.rateRow) {
    return {code:w.category,version:w.version,account:w.account,basis:'net',rates:[w.rateRow],
      roundOff:w.roundOff,taxOnExcess:w.taxOnExcess,disableCumulativeThreshold:w.disableCumulativeThreshold,
      disableTransactionThreshold:w.disableTransactionThreshold};
  }
  return state?.professional?.find(c=>c.kind==='tax-withholding-category' && c.code===w.category && !c.disabled && !c.deleted);
}

// JournalTaxWithholding uses the net of the non-party, non-tax lines,
// including freight. It is independent of the invoice gross/net option.
function categoryTax(event,state,category,party,amount,digits,excludedAccounts) {
  const w = event.withholding;
  const {account,version,roundOff,taxOnExcess,disableCumulativeThreshold,disableTransactionThreshold} = category;
  const group = w.group ?? '';
  const rateRow = withholdingRate(category,event.date,group);
  if (!rateRow || !account || w.template || w.rate && event.postedWithholding!==w) return;
  const {prior,priorTax} = event.postedWithholding===w ? w :
    withholdingHistory(state,category,{date:event.date,group,party,side:w.side,ref:event.ref});
  const quote = withholdingQuote(category,{date:event.date,group,net:amount,gross:amount,
    prior,priorTax,digits,ignoreThreshold:w.ignoreThreshold});
  if (!quote) return;
  const {rate,tax:calculated,base,taxable} = quote;
  return {category:category.code,version,group,account,base,taxable,rate,calculated,prior,priorTax,
    rateRow:{...rateRow},roundOff,taxOnExcess,disableCumulativeThreshold,disableTransactionThreshold,excludedAccounts};
}

// All calculations use the already converted GL amounts. A supplier gets
// the net credit and a customer pays the increased debit.
export function journalWithholding(event,rows,digits,category,state) {
  const w = event.withholding;
  if (!w || !withholdingVouchers.has(event.voucherType) || !['supplier','customer'].includes(w.side)) return;
  const supplier = w.side==='supplier';
  const side = supplier?'credit':'debit';
  const parties = new Set([event.party,...event.lines.map(l=>l.party)].map(s=>s?.trim()).filter(Boolean));
  if (parties.size!==1 || rows.length!==event.lines.length) return;
  const [party] = parties;
  const definition = w.category && journalCategory(event,state);
  if (w.category && !definition) return;
  const excludedAccounts = definition ? event.postedWithholding===w ? w.excludedAccounts ?? [] :
    (state.chartOfAccounts ?? state.customAccounts ?? []).filter(a=>a.accountType==='Tax' &&
      event.lines.some(l=>l.account===a.code)).map(a=>a.code) : [];
  const excluded = account=>taxes.has(account) || !!definition &&
    (account===definition.account || excludedAccounts.includes(account));
  const options = event.lines.map((l,i)=>!excluded(l.account) && rows[i][side]>0 ? i+1:0).filter(Boolean);
  const named = options.filter(i=>event.lines[i-1].party?.trim());
  const line = w.line || (options.length===1 ? options[0] : named.length===1 && named[0]);
  if (!options.includes(line)) return;
  const gross = rows[line-1][side];
  const taxable = event.lines.reduce((sum,l,i)=>{
    if (i===line-1 || excluded(l.account)) return sum;
    const {debit,credit} = rows[i];
    return sum+(supplier ? debit-credit : credit-debit);
  },0);
  if (!Number.isSafeInteger(taxable) || taxable<=0 || !Number.isSafeInteger(gross) || taxable>gross) return;
  let result, below;
  if (definition) {
    result = categoryTax(event,state,definition,party,taxable,digits,excludedAccounts);
    if (!result) return;
    below = !result.taxable;
  } else {
    if (w.template && (category?.ref!==w.template || category.type!=='tax_template' ||
        category.appliesTo!=='pay' || category.date>event.date)) return;
    const rate = w.template ? category.percent : w.rate;
    const bps = minorUnits(rate,2);
    const threshold = minorUnits(w.template && category.journalThreshold || '0',digits);
    if (!bps || bps>=10000 || threshold==null) return;
    below = taxable<threshold && !w.ignoreThreshold;
    const calculated = below ? 0 : Number((BigInt(taxable)*BigInt(bps)+5000n)/10000n);
    result = {taxable,rate,threshold,calculated};
  }
  const {calculated} = result;
  const tax = w.override ? minorUnits(w.override,digits) : calculated;
  const net = gross+(supplier?-tax:tax);
  if (tax==null || tax>=taxable || !Number.isSafeInteger(net) || net<=0 || tax && rows.length>=100 ||
      w.override && (!w.reason?.trim() || below || !tax)) return;
  return {side:w.side,line,party,gross,...result,tax,net,
    ...(w.template && {template:w.template}),...(w.ignoreThreshold && {ignoreThreshold:true}),
    ...(w.override && {override:w.override,reason:w.reason})};
}

// The editor keeps gross inputs so reopening or copying never deducts twice.
// The preview, register, and posting engine use the same net movements.
export function withholdingRows(rows,w,reverse=false) {
  if (!w?.tax) return rows;
  const adjusted = rows.slice();
  const i = w.line-1;
  const side = (w.side==='supplier')!==reverse ? 'credit':'debit';
  adjusted[i] = {...rows[i],[side]:w.net};
  adjusted.push({account:w.account || 'WH1',credit:reverse?0:w.tax,debit:reverse?w.tax:0});
  return adjusted;
}
