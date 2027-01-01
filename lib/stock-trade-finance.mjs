import {date,dayNo,fail,moneyFor,quantity,scale,txt} from './engine.mjs';
import {baseCurrency,currencyPrecision,moneyScale} from '../public/base-currency.js';
import {advanceRate,priceForeignInvoice} from '../public/invoice-currency.js';
import {priceLines} from '../public/invoice-lines.js';
import {invoiceSchedule} from '../public/stock-payment-terms.js';
import {stockPaymentTerms} from './stock-payment-terms.mjs';

const invalidRate=()=>fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
const conflict=()=>fail('اختر سعر الصرف وشرط السداد للفاتورة المجمّعة عند اختلاف الإشعارات.');
const overflow=()=>fail('تجاوز حد الدقة الحسابية');

// A reference binds a document to a dated ledger quote. A later document
// may use another quote for the same currency, never reinterpret its prices.
function stockTradeRate(data,v,type,day,sources,invoice) {
  const base=baseCurrency(data),source=sources[0];
  const inherited=source && (source.currency ?? base);
  if (sources.some(s=>(s.currency ?? base)!==inherited)) invalidRate();
  if (!v.invoiceRateRef && sources.some(s=>s.invoiceRateRef!==source.invoiceRateRef) ||
      v.termRef===undefined && sources.some(s=>s.termRef!==source.termRef)) conflict();
  const rates=data.events.filter(r=>r.type==='fx_rate' && !r.voided);
  const settings=data.professional.find(r=>r.kind==='stock-settings');
  const atPosting=invoice && source?.kind==='stock-purchase-order' && settings?.purchaseInvoiceDateRate;
  const ref=txt(v.invoiceRateRef ?? (atPosting?undefined:source?.invoiceRateRef),'مرجع سعر الصرف',80,true);
  const currency=v.currency===undefined?inherited ?? rates.find(r=>r.ref===ref)?.currency ?? base:
    txt(v.currency,'رمز العملة',3).toUpperCase();
  if (inherited && inherited!==currency || inherited && currency!==base && !ref && !atPosting) invalidRate();
  const quote=advanceRate(rates,currency,type==='sale'?'ar':'ap',day,ref,base);
  if (!quote || v.fxRate!==undefined && scale(v.fxRate,6,'سعر الصرف',false)!==scale(quote.fxRate,6,'سعر الصرف',false))
    invalidRate();
  if (invoice && type==='purchase' && !settings?.allowReceiptRateChange && sources.some(s=>
      s.kind==='stock-purchase-receipt' && scale(s.fxRate ?? '1',6,'سعر الصرف')!==scale(quote.fxRate,6,'سعر الصرف')))
    fail('يجب أن يطابق سعر صرف الفاتورة جميع إشعارات الاستلام المحددة.');
  const precision=currency===base?currencyPrecision(data):data.events.find(e=>!e.voided && e.type==='fx_account' &&
    e.currency===currency && e.date<=day)?.precision;
  if (!Number.isInteger(precision)) invalidRate();
  const policy=data.professional.find(r=>r.kind==='policy');
  if (quote.ref && policy?.enforceFreshRates && dayNo(day)-dayNo(quote.sourceDate || quote.date)>policy.staleDays)
    fail('سعر الصرف أقدم من المهلة المحددة. اختر سعرًا أحدث.');
  return {currency,precision,fxRate:quote.fxRate,...(quote.ref && {invoiceRateRef:quote.ref})};
}

// The accounting forms normally send only the quote reference. A client
// supplying an explicit currency must never fall back silently to base.
export function bindInvoiceQuote(data,raw,original) {
  if (!['sale','purchase'].includes(raw?.type) || raw.currency===undefined && raw.fxRate===undefined) return raw;
  const input=original && !raw.invoiceRateRef?{...raw,invoiceRateRef:original.invoiceRateRef}:raw;
  const quote=stockTradeRate(data,input,raw.type,date(raw.date),[],true);
  return {...raw,...quote};
}

export function stockTradeFinance(data,v,type,day,sources=[],invoice=false) {
  const finance=stockTradeRate(data,v,type,day,sources,invoice);
  const termRef=v.termRef===undefined?sources[0]?.termRef:v.termRef;
  const billDate=invoice && type==='purchase' && v.billDate?date(v.billDate):undefined;
  const terms=stockPaymentTerms(data,{termRef,date:day,billDate,dueDate:v.dueDate},{type,invoice});
  return {...finance,...(billDate && {billDate}),...(!invoice && termRef==='' && {termRef}),...terms};
}

// Allocate the rounding remainder exactly as a multiline accounting invoice.
// Rejected goods have no payable value and do not consume a rounding unit.
export function tradeAmounts(data,finance,lines) {
  const {precision}=finance,basePrecision=currencyPrecision(data);
  const rate=scale(finance.fxRate,6,'سعر الصرف',false);
  const rows=lines.map(line=>{
    const units=quantity(line.qty);
    const result=priceForeignInvoice({quantity:units,price:scale(line.price,4,'سعر الوحدة'),freight:0,vat:0,
      rate,precision,basePrecision});
    if (!result) overflow();
    if (units && !result.bookNet) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
    return {net:result.net,vat:0};
  });
  const priced=priceLines(rows,precision,rate,basePrecision);
  if (!priced) overflow();
  const amounts=r=>({amount:String(r.net/10**precision),baseAmount:String(r.bookNet/10**basePrecision)});
  for (const [i,row] of priced.lines.entries()) {
    if (rows[i].net && !row.bookNet) fail('المقابل بالعملة الأساسية أقل من دقة التسجيل.');
    Object.assign(lines[i],amounts(row));
  }
  const total=amounts(priced);
  moneyFor(data)(total.baseAmount);
  return total;
}

// Order installments are estimates before taxes. Invoice balances are
// projected from the live ledger, never copied from the order forecast.
export function orderSchedule(data,order) {
  if (!order.termRef) return {};
  const term=data.events.find(e=>e.ref===order.termRef && e.type==='payment_term' && !e.voided);
  const balance=moneyFor(data)(order.baseAmount);
  const foreign=order.invoiceRateRef && {currency:order.currency,precision:order.precision,
    balance:scale(order.amount,order.precision,'المبلغ',true,Number.MAX_SAFE_INTEGER)};
  return {paymentSchedule:invoiceSchedule({date:order.date,balance,paid:0,foreign},{term})};
}

// Freeze the actual taxes, discounts and carrying values, including the
// invoice-wide totals for every participant in a combined invoice.
export function snapshotTradeBill(data,ledger,documents) {
  const bill=ledger.invoices.find(i=>i.ref===documents[0].ref);
  if (!bill || bill.lines?.length!==documents.reduce((n,d)=>n+d.lines.length,0))
    fail('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.');
  const value=n=>String(n/10**(bill.foreign?.precision ?? currencyPrecision(data)));
  const book=n=>String(n/moneyScale(data));
  function totals(row,line=false) {
    const source=row.foreign ?? row;
    return {[line?'amount':'net']:value(source.net),tax:value(source.tax),total:value(source.total),
      [line?'baseAmount':'baseNet']:book(row.net),baseTax:book(row.tax),baseTotal:book(row.total),
      ...(row.valuation!==undefined && {valuation:book(row.valuation)})};
  }
  for (const doc of documents) {
    Object.assign(doc,totals(bill),{dueDate:bill.dueDate});
    doc.lines.forEach((line,i)=>Object.assign(line,totals(bill.lines[(line.lineNo ?? i+1)-1],true)));
  }
}

export function protectStockFinance(data,targets) {
  const records=[...data.professional,...data.salesDrafts,...data.purchaseDrafts];
  const removed=new Set(targets.filter(e=>e.type==='fx_account').map(e=>e.ref));
  if (removed.size) {
    const accounts=data.events.filter(e=>e.type==='fx_account' && !removed.has(e.ref) && !e.voided);
    for (const row of data.professional) if (row.kind==='stock-price' && !row.disabled && row.currency!==baseCurrency(data) &&
      !accounts.some(e=>e.currency===row.currency && e.date<=row.from))
      fail('المستند مرتبط بمستند المخزون {ref}. افصل الارتباط أولًا.',{ref:row.code});
  }
  const refs=new Set(targets.filter(e=>e.type==='payment_term' || e.type==='fx_rate').map(e=>e.ref));
  if (!refs.size) return;
  const used=r=>refs.has(r.invoiceRateRef) || refs.has(r.termRef);
  for (const row of records) {
    if (row.cancelled) continue;
    if (used(row) || row.kind==='stock-approval' && row.status==='pending' && row.effects.some(used))
      fail('المستند مرتبط بمستند المخزون {ref}. افصل الارتباط أولًا.',{ref:row.code});
  }
}
