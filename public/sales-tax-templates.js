export const taxCategoryKey=value=>String(value ?? '').normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();

// Dated single-rate vouchers are immutable. A professional revision shadows
// the voucher for future selection only, including after it is disabled.
export const salesTemplates = state => templates(state,'sale','sales-tax-template');
export const purchaseTemplates = state => templates(state,'purchase','purchase-tax-template');

function templates(state,appliesTo,kind) {
  const records = new Map();
  for (const t of state.setup ?? state.events ?? []) {
    if (t.type !== 'tax_template' || t.appliesTo !== appliesTo || t.voided) continue;
    records.set(t.ref, {kind,code:t.ref,version:0,name:t.name,date:t.date,
      disabled:false,isDefault:false,taxCategory:'',rows:[{chargeType:'On Net Total',rowId:0,
        ...(appliesTo==='purchase' ? {account:'113',category:'Total',addDeductTax:'Add',allocateFullAmountToStockItems:false} : {account:'213'}),
        description:t.name,rate:t.percent,amount:'0',center:'',project:'',
        includedInPrintRate:false,includedInPaidAmount:false}]});
  }
  for (const t of state.professional ?? []) if (t.kind===kind) {
    if (t.deleted) records.delete(t.code);
    else records.set(t.code,t);
  }
  return [...records.values()];
}

// A single VAT percentage can be represented by the original rate field.
// Never approximate a compound, fixed or quantity-based charge as a VAT rate.
export function singleVat(t) {
  const [row] = t.rows;
  const vat=t.kind==='purchase-tax-template' ? row?.account==='113' && row.category==='Total' && row.addDeductTax==='Add' : row?.account==='213';
  if (t.rows.length!==1 || !vat || row.chargeType!=='On Net Total' ||
      Number(row.rate)>100 || !/^\d+(?:\.\d{0,2}0*)?$/.test(row.rate)) return;
  return Number(row.rate).toFixed(2);
}

export function invoiceTemplates(state) {
  const sources=new Map();
  for (const t of [...salesTemplates(state),...purchaseTemplates(state)]) if (!t.disabled) {
    const appliesTo=t.kind==='purchase-tax-template'?'purchase':'sale';
    const percent=singleVat(t);
    sources.set(appliesTo+'/'+t.code,{...t,type:'tax_template',appliesTo,ref:t.code,percent:percent ?? '0.00',
      complex:percent===undefined || t.rows[0].includedInPrintRate});
  }
  const list=[];
  for (const t of state.setup ?? state.events ?? []) if (!t.voided && t.type==='tax_template') {
    const key=t.appliesTo+'/'+t.ref;
    if (t.appliesTo==='pay') list.push(t);
    else if (sources.has(key)) {
      list.push(sources.get(key));
      sources.delete(key);
    }
  }
  return [...list,...sources.values()];
}

export function templateLabel(t,tr) {
  return t.name+' · '+(t.complex ? tr('الضرائب والرسوم')+' ('+t.rows.length+')' : t.percent+'%');
}
