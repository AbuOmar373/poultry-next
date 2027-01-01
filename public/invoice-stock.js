import { minorUnits } from './invoice-currency.js';
import { heldUnits } from './stock-reservations.js';
import { priceListKey, stockPriceLists, stockPriceQuote } from './stock-pricing.js';
import { baseCurrency } from './base-currency.js';

// Bundles are virtual sales choices. Keep them out of the stock master,
// warehouse balances, purchases and the individual component selectors.
export function saleBundles(state) {
  return (state.stockRecords ?? []).filter(r=>r.kind==='stock-product' && !r.disabled &&
    !state.items.some(i=>i.code===r.code));
}

export function bundleOptions(state,tr) {
  return saleBundles(state).map(b=>[b.code, b.code+' · '+b.name+' ('+tr('حزمة المنتج')+')']);
}

export function saleItem(state,code,tr) {
  const item=state.items.find(i=>i.code===code);
  if (item || !code) return item;
  const bundle=saleBundles(state).find(b=>b.code===code);
  if (bundle) return {code,name:bundle.name,bundle,unit:tr('حزمة'),wholeUnit:true};
}

export function bundlePreview({state,tr,E},bundle,location,qty) {
  if (!bundle) return '';
  const reserved=new Map();
  for (const request of state.stockRecords) if (['stock-request','stock-sales-order'].includes(request.kind) && request.reserved) {
    for (const line of request.lines) if (line.location===location)
      reserved.set(line.item,(reserved.get(line.item) ?? 0)+heldUnits(request,line));
  }
  const rows=bundle.lines.map(line=>{
    const item=state.inventory.find(i=>i.code===line.item);
    const stock=location ? item?.locations[location] : undefined;
    const available=location ? (stock ?? 0)-(reserved.get(line.item) ?? 0) : undefined;
    const unit=minorUnits(line.qty,3);
    const required=unit*Number(qty || 1);
    const requiredLabel=Number.isSafeInteger(required)?required/1000:'—';
    const label=item?.unit || line.unit;
    const shortage=available!=null && available<required;
    return `<tr><td>${E(item?.name ?? line.item)} · <bdi>${E(line.item)}</bdi></td>
      <td>${E(requiredLabel)} ${E(label)}</td><td class="${shortage?'bad':'good'}">${available==null?'—':E(available/1000)+' '+E(label)}</td></tr>`;
  });
  return `<section class="stock-bundle-preview"><strong>${E(tr('الصرف التلقائي لمكوّنات الحزمة'))}</strong>
    <table><thead><tr><th>${E(tr('الصنف'))}</th><th>${E(qty?tr('الكمية المطلوبة'):tr('الكمية لكل حزمة'))}</th>
    <th>${E(tr('المتاح بعد الحجز'))}</th></tr></thead><tbody>${rows.join('')}</tbody></table></section>`;
}

export function invoicePriceField(state,type,tr,sf,prior='') {
  if (!['sale','purchase'].includes(type)) return [];
  const lists=stockPriceLists(state,type);
  if (!lists.length && !prior) return [];
  const options=lists.map(list=>[list,list]);
  if (prior && !lists.includes(prior)) options.push([prior,prior+' · '+tr('غير متاح')]);
  return [{...sf('priceList',tr('قائمة الأسعار'),options,prior,false),emptyLabel:tr('تلقائي')}];
}

// The select is shared by all invoice lines. Keep unavailable choices in the
// DOM for draft restoration, and never substitute an unrelated list.
export function syncPriceLists(state,type,field,currency,reset=false) {
  if (!field) return;
  const code=currency || baseCurrency(state);
  if (field.dataset.listCurrency!==code) {
    const available=new Set(stockPriceLists(state,type,code).map(priceListKey));
    for (const option of field.options)
      option.hidden=option.disabled=!!option.value && !available.has(priceListKey(option.value));
    field.dataset.listCurrency=code;
  }
  if (reset && field.selectedOptions[0]?.disabled) field.value='';
}

// Changing the stock unit, list or currency is an explicit request for a
// new quotation. Other edits preserve an operator's manual unit price.
export function applyStockPrice(state,form,c,changed,tr) {
  const f=form.elements;
  if (!f.priceList || !c.price || !c.item) return;
  const currency=state.fx?.rates?.find(r=>r.ref===f.invoiceRateRef?.value)?.currency;
  syncPriceLists(state,form.dataset.type,f.priceList,currency,changed==='invoiceRateRef');
  const select=c.uom;
  const target=c.price;
  const day=f.date.value, explicit=f.priceList.value;
  const reselect=['item','uom','invoiceRateRef','priceList'].includes(changed);
  const data=target.dataset;
  if (reselect) delete data.priceRevision;
  if (changed==='price') data.priceRevision='manual';
  const quote=c.item.value && select?.selectedIndex>=0 && stockPriceQuote(state,{
    type:form.dataset.type,date:day,party:f.party?.value,item:c.item.value,qty:c.qty.value,
    uom:select.selectedIndex>0?select.value:undefined,invoiceRateRef:f.invoiceRateRef?.value,priceList:explicit,
  });
  const manual=data.priceRevision==='manual';
  let message='';
  if (manual) message=tr('سعر يدوي');
  else if (quote) {
    if (!changed && data.priceRevision && data.priceRevision!==quote.revision) {
      message=tr('تغيّر سعر القائمة. حدّث الفاتورة وراجع السعر قبل الترحيل.');
    } else {
      data.priceRevision=quote.revision;
      target.value=quote.rate;
      message=tr('سعر القائمة')+' · '+quote.list+' · '+quote.currency;
    }
  } else {
    if (data.priceRevision || explicit || changed==='priceList') target.value='';
    delete data.priceRevision;
    if (explicit && c.item.value) message=tr('لا يوجد سعر مطابق. أدخل سعرًا يدويًا أو غيّر القائمة.');
  }
  const field=target.closest('.field');
  let hint=field.querySelector('[data-stock-price]');
  if (!hint) {
    hint=document.createElement('small');
    hint.dataset.stockPrice='';
    hint.setAttribute('role','status');
    field.append(hint);
  }
  hint.textContent=message;
  hint.hidden=!message;
}

export function priceInput(controls) {
  const revision=controls.price?.dataset?.priceRevision;
  return revision?{priceRevision:revision}:{};
}
