import {minorUnits} from './invoice-currency.js';

export const withholdingVouchers = new Set(['journal','cash','bank','card']);
const taxes = new Set(['113','213','WH1']);

// All calculations use the already converted GL amounts. VAT and other tax
// lines are outside the base. A supplier gets the net credit, a customer
// pays the increased debit. The liability is always recorded in WH1.
export function journalWithholding(event,rows,digits,category) {
  const w = event.withholding;
  if (!w || !withholdingVouchers.has(event.voucherType) || !['supplier','customer'].includes(w.side)) return;
  const supplier = w.side==='supplier';
  const side = supplier?'credit':'debit';
  const parties = new Set([event.party,...event.lines.map(l=>l.party)].map(s=>s?.trim()).filter(Boolean));
  if (parties.size!==1 || rows.length!==event.lines.length) return;
  const [party] = parties;
  const options = event.lines.map((l,i)=>!taxes.has(l.account) && rows[i][side]>0 ? i+1:0).filter(Boolean);
  const named = options.filter(i=>event.lines[i-1].party?.trim());
  const line = w.line || (options.length===1 ? options[0] : named.length===1 && named[0]);
  if (!options.includes(line)) return;
  const gross = rows[line-1][side];
  const taxable = event.lines.reduce((sum,l,i)=>{
    if (i===line-1 || taxes.has(l.account)) return sum;
    const {debit,credit} = rows[i];
    return sum+(supplier ? debit-credit : credit-debit);
  },0);
  if (w.template && (category?.ref!==w.template || category.type!=='tax_template' ||
      category.appliesTo!=='pay' || category.date>event.date)) return;
  const rate = w.template ? category.percent : w.rate;
  const bps = minorUnits(rate,2);
  const threshold = minorUnits(w.template && category.journalThreshold || '0',digits);
  if (!bps || bps>=10000 || threshold==null || !Number.isSafeInteger(taxable) || taxable<=0 ||
      !Number.isSafeInteger(gross) || taxable>gross) return;
  const below = taxable<threshold && !w.ignoreThreshold;
  const calculated = below ? 0 : Number((BigInt(taxable)*BigInt(bps)+5000n)/10000n);
  const tax = w.override ? minorUnits(w.override,digits) : calculated;
  const net = gross+(supplier?-tax:tax);
  if (tax==null || tax>=taxable || !Number.isSafeInteger(net) || net<=0 || tax && rows.length>=100 ||
      w.override && (!w.reason?.trim() || below || !tax)) return;
  return {side:w.side,line,party,gross,taxable,rate,threshold,calculated,tax,net,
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
  adjusted.push({account:'WH1',credit:reverse?0:w.tax,debit:reverse?w.tax:0});
  return adjusted;
}
