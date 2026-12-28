import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {minorUnits,toHalalas} from '../../../../public/invoice-currency.js';

// One rounding boundary per line, shared with the posting engine. An omitted
// rate always denotes the base currency, never the last selected foreign rate.
export function journalTotals(state,lines,date) {
  const base = baseCurrency(state), digits = currencyPrecision(state);
  const rates = new Map((state.fx?.rates ?? []).map(r=>[r.ref,r]));
  const precisions = new Map((state.fx?.accounts ?? []).map(a=>[a.currency,a.precision]));
  let debit = 0, credit = 0;
  const rows = lines.map(line=>{
    const quote = line.rateRef && rates.get(line.rateRef);
    const currency = quote?.currency ?? base;
    const precision = quote ? precisions.get(currency) : digits;
    const rate = quote ? minorUnits(quote.fxRate,6) : 1000000;
    const priced = !line.rateRef || (quote && rate && Number.isInteger(precision) && (!date || quote.date<=date));
    const convert = source=>{
      if (!priced) return null;
      const amount = minorUnits(source || '0',precision);
      if (amount==null || !amount) return amount;
      return toHalalas(amount,precision,rate,digits) || null;
    };
    const dr = convert(line.debit), cr = convert(line.credit);
    const blank = dr===0 && cr===0;
    const invalid = dr==null || cr==null || dr>0 && cr>0;
    debit += dr ?? 0;
    credit += cr ?? 0;
    return {currency,precision:precision ?? digits,debit:dr,credit:cr,blank,invalid,valid:!invalid && !blank && !!line.account};
  });
  const safe = Number.isSafeInteger(debit) && Number.isSafeInteger(credit);
  const difference = safe ? debit-credit : null;
  const valid = lines.length>=2 && lines.length<=100 && difference===0 && rows.every(r=>r.valid);
  return {debit:safe?debit:null,credit:safe?credit:null,difference,valid,rows};
}

// Like ERPNext's get_balance, use the last empty line or append a base-
// currency line. Never overwrite a non-zero amount or round a second time.
export function balancingLine(totals,precision) {
  if (!totals.difference || totals.rows.some(r=>r.invalid)) return;
  const empty = totals.rows.findLastIndex(row=>row.blank);
  const index = empty===-1 ? totals.rows.length : empty;
  if (index>=100) return;
  const digits = String(Math.abs(totals.difference)).padStart(precision+1,'0');
  return {index,side:totals.difference>0?'credit':'debit',
    amount:precision ? digits.slice(0,-precision)+'.'+digits.slice(-precision) : digits};
}
