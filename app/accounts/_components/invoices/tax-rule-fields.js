import {partyTaxDetails,taxAddressFields,taxGroupField,taxHeader,taxRuleFields} from '../../../../public/tax-rule-details.js';

const addresses = tr=>({City:tr('المدينة'),County:tr('المحافظة'),State:tr('المنطقة'),
  Zipcode:tr('الرمز البريدي'),Country:tr('الدولة')});

export function invoiceTaxFields(ctx,type,source,quick=false) {
  const {state,tr,E,field,tf,sf}=ctx;
  if (!['sale','purchase'].includes(type) || !state.professional) return '';
  const group=taxGroupField(type);
  const side=type==='sale';
  const rules=state.professional.filter(t=>t.kind==='tax-rule' && !t.deleted && t.appliesTo===type);
  if (quick && !rules.some(t=>!t.disabled) && !taxRuleFields(type).some(key=>source?.[key])) return '';
  const records=[...rules,...((side?state.salesOrganization:state.purchaseOrganization) ?? []),
    ...(state.events ?? []).filter(e=>e.type===type && !e.voided)];
  const choices=(key,label,values)=>{
    const list='invoice-rule-'+key;
    return field({...tf(key,label,source?.[key],false),maxLength:key==='taxCategory'?160:120,list})+
      '<datalist id="'+list+'">'+[...new Set(values.filter(Boolean))].map(v=>'<option value="'+E(v)+'"></option>').join('')+'</datalist>';
  };
  const categories=[...records,...state.professional.filter(t=>t.kind===(side?'sales-tax-template':'purchase-tax-template') && !t.deleted)];
  const places=addresses(tr);
  const address=(prefix,label)=>'<fieldset class="form-grid"><legend>'+E(label)+'</legend>'+
    taxAddressFields.filter(key=>key.startsWith(prefix)).map(key=>
      choices(key,places[key.slice(prefix.length)],records.map(r=>r[key]))).join('')+'</fieldset>';
  return '<details class="invoice-rule-fields" data-rule-fields><summary>'+
    E(tr('شروط القاعدة الضريبية'))+' <small data-rule-context></small></summary>'+
    '<p class="caption">'+E(tr('تُطبّق الشروط على بنود الفاتورة التي تستخدم الاختيار التلقائي.'))+'</p>'+
    '<div class="form-grid">'+choices(group,side?tr('مجموعة العملاء'):tr('مجموعة الموردين'),records.map(r=>r[group]))+
    choices('taxCategory',tr('الفئة الضريبية'),categories.map(r=>r.taxCategory))+
    field({...sf('useForShoppingCart',tr('استخدام في سلة التسوق'),[['yes',tr('نعم')],['no',tr('لا')]],
      source?.useForShoppingCart,false),emptyLabel:tr('الكل')})+'</div>'+
    address('billing',tr('عنوان الفوترة'))+address('shipping',tr('عنوان الشحن'))+
    '<p class="caption" data-rule-history hidden>'+E(tr('اقتُرحت البيانات من آخر فاتورة للطرف. راجعها قبل الاعتماد.'))+'</p></details>';
}

export function bindInvoiceTaxFields(form,state) {
  const panel=form.querySelector('[data-rule-fields]');
  if (!panel) return;
  const f=form.elements;
  const names=taxRuleFields(form.dataset.type);
  const history=panel.querySelector('[data-rule-history]');
  const context=panel.querySelector('[data-rule-context]');
  const suggested=new Map();
  const show=()=>{
    const active=[f[taxGroupField(form.dataset.type)],f.taxCategory,f.billingCity,f.shippingCity].map(el=>el.value).filter(Boolean);
    const count=names.filter(key=>f[key].value).length;
    context.textContent=count?' · '+(active.length?[...new Set(active)].join(' · '):count):'';
    history.hidden=!suggested.size;
  };
  const update=({target})=>{
    if (target===f.party || target===f.date) {
      for (const [key,value] of suggested) if (f[key].value===value) f[key].value='';
      suggested.clear();
      const header=taxHeader(form);
      if (header.date && header.party.trim()) {
        const details=partyTaxDetails(state,header);
        for (const [key,value] of Object.entries(details)) {
          if (f[key].value || f[key].dataset.edited) continue;
          f[key].value=value;
          suggested.set(key,value);
        }
      }
    } else if (names.includes(target.name)) {
      target.dataset.edited='yes';
      suggested.delete(target.name);
    } else return;
    show();
  };
  form.addEventListener('input',update);
  form.addEventListener('draft-restored',show);
  form.addEventListener('invalid',({target})=>{ if (panel.contains(target)) panel.open=true; },true);
  show();
}
