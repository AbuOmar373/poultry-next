import { taxCategoryKey } from './sales-tax-templates.js';
import { salesTaxAccounts, purchaseTaxAccounts } from './sales-tax-accounts.js';
import { minorUnits } from './invoice-currency.js';
import { discountedRate } from './sales-discount.js';
import { calculateInvoiceCharges } from './sales-charges.js';
import { invoiceItemCode } from './sale-products.js';

// A saved draft may still submit its original selection after a disable.
// Never alter the shared company state or offer it to another document.
export function draftItemTaxState(state,draft) {
  if (!draft?.draftItemTax?.length) return state;
  const professional=state.professional.map(record=>{
    if (record.kind!=='item-tax-template' || !record.disabled || record.deleted) return record;
    const saved=draft.draftItemTax.find(t=>t.code===record.code);
    return saved && record.version===saved.version+1 ? saved : record;
  });
  return {...state,professional};
}

// Filter the company chart once per document. A common item template can
// contain both input and output VAT without charging them both on a sale.
export function itemTaxSources(state,type) {
  const active=(state.professional ?? []).filter(t=>t.kind==='item-tax-template' && !t.disabled && !t.deleted);
  if (!active.length) return [];
  const eligible=type==='purchase'?purchaseTaxAccounts:salesTaxAccounts;
  const accounts=new Map(eligible(state.chartOfAccounts ?? []).map(a=>[a.code,a]));
  return active.map(t=>({...t,rows:t.rows.filter(r=>accounts.has(r.account)).map(r=>({
    ...r,description:accounts.get(r.account).name,
    isTax:accounts.get(r.account).accountType==='Tax' || r.account===(type==='purchase'?'113':'213'),
  }))})).filter(t=>t.rows.length);
}

function override(row,rate) {
  if (!rate) return row;
  return {...row,notApplicable:rate.notApplicable,rate:row.chargeType==='Actual'?'0':rate.rate};
}

// Keep the document's row numbers, account dimensions and fixed-charge
// group. Extend its layout once for any rates supplied only by the item.
export function combineItemTaxes(type,lines) {
  if (!lines.some(l=>l.itemTax)) return lines.map(l=>l.template);
  const purchase=type==='purchase';
  const layouts=new Map();
  return lines.map(({template:base,itemTax:item})=>{
    if (!base && !item) return;
    const code=base?.code ?? '\0'+item.code;
    let layout=layouts.get(code);
    if (!layout) {
      const rows=[...(base?.rows ?? [])];
      const accounts=new Set(rows.map(r=>r.account));
      for (const other of lines) {
        if (base ? other.template?.code!==code : other.template || other.itemTax?.code!==item.code) continue;
        for (const r of other.itemTax?.rows ?? []) {
          if (accounts.has(r.account) || r.notApplicable) continue;
          accounts.add(r.account);
          rows.push({account:r.account,description:r.description,isTax:r.isTax,rate:'0',chargeType:'On Net Total',
            ...(purchase && {category:'Total',addDeductTax:'Add'})});
        }
      }
      layout={kind:purchase?'purchase-tax-template':'sales-tax-template',...base,
        code,name:base?.name ?? item.name,rows};
      layouts.set(code,layout);
    }
    const rates=new Map(item?.rows?.map(r=>[r.account,r]));
    return {...layout,rows:layout.rows.map(r=>override(r,rates.get(r.account)))};
  });
}

export function postedTemplates(event) {
  const sources=event.postedSalesTax ?? event.postedPurchaseTax;
  return combineItemTaxes(event.type,(event.lines ?? [event]).map(l=>({
    template:sources?.find(t=>t.code===l.taxTemplate),
    itemTax:event.postedItemTax?.find(t=>t.code===l.itemTaxTemplate),
  })));
}

export function postedTemplate(event,line) {
  return postedTemplates(event)[(line?.lineNo ?? 1)-1];
}

function unitPrice(state,header,line,base,template) {
  const value=line.listRate && line.discountRate ? discountedRate(String(line.listRate),String(line.discountRate)) : line.price;
  let price=minorUnits(value,6);
  if (price===null) return;
  if (base?.rows.some(r=>r.includedInPrintRate)) {
    const rates=new Map(template.rows.map(r=>[r.account,r]));
    const rows=base.rows.map(r=>override(r,rates.get(r.account)));
    // Price 1,000 units at three-place precision to retain six places
    // per unit. Fixed amounts are never included in the printed price.
    try {
      price=calculateInvoiceCharges(rows,[{net:price,qty:'1000'}],3,
        r=>r.notApplicable || r.category==='Valuation'?0n:r.addDeductTax==='Deduct'?-1n:1n).net;
    } catch (error) {
      if (error instanceof RangeError) return;
      throw error;
    }
  }
  const quote=header.invoiceRateRef && (state.fx?.rates ?? state.events ?? [])
    .find(r=>r.ref===header.invoiceRateRef && !r.voided);
  const fx=header.invoiceRateRef?minorUnits(quote?.fxRate,6):1000000;
  if (!fx) return;
  return Number((BigInt(price)*BigInt(fx)+500000n)/1000000n);
}

// A specific item wins over its nearest parent. Within each level use
// the latest applicable date, then a bounded rate before a general rate.
export function itemTaxMatch(state,header,line,base,sources,selected) {
  const code = invoiceItemCode(line);
  if (!sources?.length || !code) return;
  const item=state.items?.find(i=>i.code===code);
  if (!item) return;
  const manual=selected && sources.find(t=>t.code===selected);
  const date=(header.type==='purchase' && header.billDate) || header.date;
  const groups=new Map((state.itemGroups ?? []).map(g=>[g.code,g]));
  const distances=new Map();
  let group=item.itemGroup || item.group;
  const field=header.type==='purchase'?'purchaseTaxCategory':'salesTaxCategory';
  let category=header.taxCategory || base?.taxCategory || item[field];
  while (group && !distances.has(group)) {
    distances.set(group,distances.size+1);
    category ||= groups.get(group)?.[field];
    group=group==='all'?null:groups.get(group)?.parent || 'all';
  }
  const key=taxCategoryKey(category);
  let best;
  for (const template of sources) {
    let price;
    for (const link of template.assignments ?? []) {
      const distance=link.item?(link.item===item.code?0:undefined):distances.get(link.itemGroup);
      if (distance===undefined || (link.validFrom && link.validFrom>date) || taxCategoryKey(link.taxCategory)!==key) continue;
      const max=minorUnits(link.maximumNetRate || '0',6);
      if (max) {
        price ??= unitPrice(state,header,line,base,template);
        if (price===undefined || price<minorUnits(link.minimumNetRate || '0',6) || price>max) continue;
      }
      const rank=[distance,link.validFrom || '',!!max];
      if (!best || distance<best.rank[0] || (distance===best.rank[0] &&
          (rank[1]>best.rank[1] || (rank[1]===best.rank[1] &&
            (rank[2]>best.rank[2] || (rank[2]===best.rank[2] && template===manual))))))
        best={template,rank};
    }
  }
  return best?.template ?? (manual || undefined);
}

export const itemTaxRevision=(row,automatic)=>[automatic?'auto':'manual',row.code,row.version].join('/');

// A blank selection follows the item and its group. Keep the reason for
// the suggestion so a copied line or a changed date can resolve it again.
export function syncItemTax(state,form,controls,base,price,sources,tr) {
  const field=controls.itemTaxTemplate;
  if (!field) return;
  const f=form.elements;
  const product=controls.product?.value;
  const stock=!product || product==='item';
  const type=form.dataset.type;
  const rate=controls.taxRate;
  const item=controls.namedItem ? controls.namedItem('item') : controls.item;
  const header={type,date:f.date.value,billDate:f.billDate?.value,invoiceRateRef:f.invoiceRateRef?.value,taxCategory:f.taxCategory?.value};
  const line={item:item?.value,product,price};
  const selected=field.value===field.dataset.suggested ? '' : field.value;
  const off=selected==='!none' || (!selected && rate.dataset.manualTax);
  field.closest('.field').hidden=!stock;
  const available=sources ?? itemTaxSources(state,type);
  const missing=stock && !off && selected && !available.some(t=>t.code===selected);
  const choice=stock && !off && !missing && itemTaxMatch(state,header,line,base,available,selected);
  const auto=choice && choice.code!==selected;
  field.setCustomValidity(missing?tr('غير متاح'):'');
  field.value=choice?.code || (stock?selected:'');
  field.dataset.suggested=auto?choice.code:'';
  field.dataset.revision=choice ? itemTaxRevision(choice,auto) : stock && selected==='!none'?'off':'';
  rate.closest('.field').hidden=!!choice || !!base?.complex;
  return choice || undefined;
}

export function collectItemTax(field,raw) {
  if (!field) return;
  const revision=field.dataset.revision;
  if (revision) raw.itemTaxRevision=revision;
  if (field.value && field.value!=='!none') raw.itemTaxTemplate=field.value;
  else delete raw.itemTaxTemplate;
}
