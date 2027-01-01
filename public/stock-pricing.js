import { baseCurrency } from './base-currency.js';
import { stockConversions } from './stock-conversions.js';
import { findUnit } from './unit-lookup.js';
import { parts } from './conversion-ratios.js';
import { factorScale, scaledFactor, stockFormulaQuantity } from './conversion-factors.js';
import { minorUnits } from './invoice-currency.js';

// The warehouse state intentionally omits the company's financial records.
// The server and the finance editor otherwise see the same list definitions.
const records = data => data.stockRecords ?? data.professional ?? [];
export const priceListKey = name => typeof name === 'string' ? name.trim().replace(/\s+/gu,' ').toLowerCase() : '';
const isRate = (row,type) => row.kind==='stock-price' && !row.disabled && row.buying===(type==='purchase');

export function stockPriceCurrencies(data,day) {
  const currencies=new Set([baseCurrency(data)]);
  for (const account of data.fx?.accounts ?? data.events?.filter(e=>e.type==='fx_account' && !e.voided) ?? [])
    if ((!day || account.date<=day) && account.currency) currencies.add(account.currency);
  return currencies;
}

export function stockPriceLists(data,type,currency) {
  const base=baseCurrency(data), names=new Map(), available=stockPriceCurrencies(data);
  for (const row of records(data)) if (isRate(row,type) && available.has(row.currency) &&
    (!currency || row.currency===base || row.currency===currency))
    names.set(priceListKey(row.list),row.list);
  return [...names.values()].sort((a,b)=>a.localeCompare(b));
}

function applicableRate(data,input,master,currency) {
  const {date,type,item}=input;
  const base=baseCurrency(data);
  const party=typeof input.party==='string' ? input.party.trim() : '';
  const requested=priceListKey(input.priceList);
  let choices=records(data).filter(row=>isRate(row,type) && (row.currency===base || row.currency===currency) && row.item===item &&
    row.from<=date && (!row.to || row.to>=date) && (!row.party || row.party===party) &&
    (!requested || priceListKey(row.list)===requested));
  // The explicit list limits the eligible rows. Prefer negotiated rates
  // within that selection. Never pick an arbitrary first list for a farm.
  if (choices.some(row=>row.party)) choices=choices.filter(row=>row.party);
  const preferred=priceListKey(master?.itemDefaults?.[0]?.priceList);
  if (!requested && preferred && (!choices[0]?.party || choices.length>1))
    choices=choices.filter(row=>priceListKey(row.list)===preferred);
  // Preserve negotiated and explicitly selected lists. Within those choices
  // prefer a native rate and fall back only to the company's base currency.
  if (choices.some(row=>row.currency===currency)) choices=choices.filter(row=>row.currency===currency);
  if (choices.length===1) return choices[0];
}

function unitRatio(data,master,input,sourceUnit) {
  const {uom,unitCode,qty,type}=input;
  if (!master) {
    if (type==='sale' && sourceUnit==='bundle' && (!uom || uom==='bundle') &&
        records(data).some(r=>r.kind==='stock-product' && r.code===input.item && !r.disabled))
      return [1n,1n];
    return;
  }
  const base=findUnit(data,master.unit,master.unitCode);
  if (base?.enabled===false || base?.code && sourceUnit!==base.code) return;
  if (!uom && !unitCode) return [1n,1n];
  if (uom && typeof uom!=='string') return;
  const selected=findUnit(data,uom,unitCode);
  if (selected?.enabled===false) return;
  if (selected ? selected.code===base?.code : uom===master.unit) return [1n,1n];
  const rule=stockConversions(data,master,type).find(row=>selected ? row.code===selected.code : row.unit===uom);
  if (!rule) return;
  if (rule.formula) {
    const count=minorUnits(qty,3);
    const stock=count && minorUnits(stockFormulaQuantity(rule.formula,qty),3);
    if (stock) return [BigInt(stock),BigInt(count)];
    return;
  }
  if (rule.ratio) return parts(rule.ratio);
  const factor=scaledFactor(rule.factor);
  if (factor) return [factor,factorScale];
}

// Native lists require a valid invoice rate for the ledger but their prices
// are already denominated in invoice units. Convert a base list only once.
export function stockPriceQuote(data,input) {
  const {type,date,item,invoiceRateRef}=input;
  if (!['sale','purchase'].includes(type) || !item || !date) return;
  const master=data.items?.find(i=>i.code===item);
  if (master?.disabled || master?.endOfLife && master.endOfLife<date) return;
  let currency=baseCurrency(data), fxRate=1_000_000;
  if (invoiceRateRef) {
    const quote=data.fx?.rates?.find(r=>r.ref===invoiceRateRef) ??
      data.events?.find(e=>!e.voided && e.type==='fx_rate' && e.ref===invoiceRateRef);
    if (!quote || quote.date>date || !['market',type==='sale'?'sell':'buy'].includes(quote.purpose)) return;
    fxRate=minorUnits(quote.fxRate,6);
    if (!fxRate) return;
    currency=quote.currency;
  }
  const source=applicableRate(data,input,master,currency);
  if (!source) return;
  const conversion=unitRatio(data,master,input,source.unit);
  if (!conversion) return;
  if (currency===source.currency) fxRate=1_000_000;
  const base=minorUnits(source.rate,4);
  if (!base) return;
  const [stock,entered]=conversion;
  const divisor=entered*BigInt(fxRate);
  const amount=(BigInt(base)*stock*1_000_000n+divisor/2n)/divisor;
  if (!amount || amount>1_000_000_000_000n) return;
  const rate=String(Number(amount)/10000);
  const {code,list,version}=source;
  const revision=JSON.stringify([code,version,rate,currency]);
  return {code,list,version,rate,currency,revision,baseRate:source.rate,baseCurrency:source.currency,unit:source.unit};
}
