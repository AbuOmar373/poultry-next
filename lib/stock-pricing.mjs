import { fail, scale, txt } from './engine.mjs';
import { priceListKey, stockPriceQuote } from '../public/stock-pricing.js';
import { invoiceItemCode } from '../public/sale-products.js';
import { discountedRate } from '../public/sales-discount.js';

const stale = () => fail('تغيّر سعر القائمة. حدّث الفاتورة وراجع السعر قبل الترحيل.');
const invalid = () => fail('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.');
const empty = value => value===undefined || value===null || value==='';
const sameRate = (amount,rate) => scale(amount,4,'سعر الوحدة')===scale(rate,4,'سعر الوحدة');

function linePrice(line,quote) {
  const result={...line};
  let price=quote.rate;
  if (line.discountRate!==undefined) {
    if (!['number','string'].includes(typeof line.discountRate)) invalid();
    if (!empty(line.listRate) && !sameRate(line.listRate,quote.rate)) stale();
    result.listRate=quote.rate;
    result.discountRate=String(line.discountRate);
    price=discountedRate(quote.rate,result.discountRate);
    if (!price) invalid();
  }
  if (!empty(line.price) && !sameRate(line.price,price)) stale();
  result.price=price;
  return result;
}

// Resolve before item tax rules (which can be rate-dependent), but store
// only a server-generated snapshot on the normalized, accepted document.
export function prepareStockPrices(raw,data,original,role) {
  if (!['sale','purchase'].includes(raw?.type)) return {event:raw};
  const financial=role==='owner' || role==='accountant';
  const multiline=Array.isArray(raw.lines);
  if (multiline && (raw.lines.length>50 || raw.priceRevision!==undefined || raw.postedPrice!==undefined)) invalid();
  const selected=txt(raw.priceList,'قائمة الأسعار',120,true);
  const snapshots=[];
  function resolve(line,index) {
    if (!line || typeof line!=='object' || Array.isArray(line) || line.postedPrice!==undefined) invalid();
    const list=txt(line.priceList,'قائمة الأسعار',120,true) || selected;
    const revision=txt(line.priceRevision,'قائمة الأسعار',300,true);
    if (!financial && (list || revision && revision!=='manual')) fail('ليست لديك صلاحية لهذه العملية');
    if (!financial || revision==='manual') {
      if (list && revision==='manual') snapshots[index]={list,manual:true};
      return line;
    }
    // Explicit historical prices and older clients remain authoritative.
    if (!revision && !list && !empty(line.price)) return line;
    const previous=original?.lines?.[index] ?? original;
    const item=raw.type==='sale' ? invoiceItemCode(line) : line.item;
    const quote=original ? previous.postedPrice : stockPriceQuote(data,{
      type:raw.type,date:raw.date,party:raw.party,item,qty:line.qty,invoiceRateRef:raw.invoiceRateRef,priceList:list,
      uom:raw.type==='sale' && line.product==='eggs' ? line.eggUom : line.uom,
    });
    if (revision && revision!==quote?.revision) stale();
    if (!quote || quote.manual || list && priceListKey(list)!==priceListKey(quote.list)) {
      if (list) fail('لا يوجد سعر متاح للصنف في القائمة المحددة بتاريخ الفاتورة.');
      return line;
    }
    snapshots[index]=quote;
    return linePrice(line,quote);
  }
  const event=multiline ? {...raw,lines:raw.lines.map(resolve)} : resolve(raw,0);
  return {event,snapshots};
}

export function snapshotStockPrices(event,snapshots) {
  snapshots?.forEach((quote,i)=>{
    const line=event.lines?.[i] ?? event;
    line.postedPrice=quote;
  });
}
