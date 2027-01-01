import { code,date,fail,quantity,scale,txt } from './engine.mjs';
import { isStockItem,checkMovementItem } from './items.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { baseCurrency } from '../public/base-currency.js';
import { bomOutputs } from './stock-outputs.mjs';

const invalid=()=>fail('راجع بنود قائمة المواد أو عرض المورّد والمرجع المرتبط بها.');
const decimal=(value,precision)=>String(value/10**precision);
export function supplyRecord({kind,values:v},data,previous) {
  const records=data.professional;
  const record=(kind,id)=>records.find(r=>r.kind===kind && r.code===id && !r.cancelled);
  if (previous) {
    if (v.action!=='cancel' || previous.cancelled) invalid();
    validateInvoiceDate(data,previous.date);
    if (kind==='stock-bom' && records.some(r=>!r.cancelled &&
        ['stock-work-order','stock-subcontract-order'].includes(r.kind) && r.bom===previous.code))
      fail('قائمة المواد مرتبطة بأمر تصنيع أو تعاقد قائم.');
    if (kind==='stock-bom' && records.some(r=>r.kind===kind && !r.cancelled &&
        r.lines.some(l=>l.child===previous.code))) fail('ألغِ قائمة المواد الأم أولًا.');
    return {...previous,cancelled:true,reason:txt(v.reason,'سبب الإلغاء',500)};
  }
  const day=date(v.date);
  validateInvoiceDate(data,day);
  if (v.action!=='submit' || !Array.isArray(v.lines) || !v.lines.length || v.lines.length>100) invalid();
  const seen=new Set();
  if (kind==='stock-bom') {
    function part(id) {
      const item=code(id);
      const master=data.items.find(i=>i.code===item);
      if (!master || !isStockItem(master) || master.disabled || seen.has(item)) invalid();
      seen.add(item);
      return item;
    }
    const item=part(v.item);
    const qty=quantity(v.qty,'الكمية',false);
    if (data.items.find(i=>i.code===item).wholeUnit && qty%1000) invalid();
    // Sub-assemblies reference an approved immutable revision. No implicit
    // use of the newest bill or recursive expansion of the finished item.
    const checked=new Set();
    function verify(row) {
      if (!row || row.item===item || row.date>day) invalid();
      if (checked.has(row.code)) return;
      checked.add(row.code);
      for (const l of row.lines) {
        if (l.item===item) invalid();
        if (l.child) verify(record(kind,l.child));
      }
    }
    const lines=v.lines.map(l=>{
      const item=part(l?.item);
      const units=quantity(l.qty,'الكمية',false);
      if (data.items.find(i=>i.code===item).wholeUnit && units%1000) invalid();
      const child=l.child?code(l.child):'';
      if (child) {
        const bill=record(kind,child);
        if (!bill || bill.item!==item) invalid();
        verify(bill);
      }
      return {item,qty:decimal(units,3),...(child && {child})};
    });
    const routing=v.routing?code(v.routing):'';
    if (routing && record('stock-routing',routing)?.disabled!==false) invalid();
    return {date:day,item,qty:decimal(qty,3),lines,...(routing && {routing}),...bomOutputs(v,data,part)};
  }
  const request=record('stock-request',code(v.request));
  if (request?.purpose!=='purchase' || !['submitted','partial','completed'].includes(request.status) ||
      request.version!==v.requestVersion || request.date>day) invalid();
  const supplier=txt(v.supplier,'المورد',160);
  const validUntil=v.validUntil?date(v.validUntil):'';
  if (validUntil && validUntil<day) invalid();
  const lines=v.lines.map(l=>{
    const index=l?.index;
    const source=request.lines[index];
    if (!Number.isSafeInteger(index) || !source || seen.has(index)) invalid();
    seen.add(index);
    const units=quantity(l.qty,'الكمية',false);
    if (units>quantity(source.qty)) invalid();
    const item=checkMovementItem({type:'purchase',date:day,item:source.item},data);
    if (item.wholeUnit && units%1000) invalid();
    const rate=scale(l.rate,4,'سعر الوحدة',false);
    return {index,item:source.item,location:source.location,qty:decimal(units,3),rate:decimal(rate,4)};
  });
  return {date:day,request:request.code,requestVersion:request.version,supplier,validUntil,lines,currency:baseCurrency(data)};
}
