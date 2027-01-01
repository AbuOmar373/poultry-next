import { createCustoms } from './customs.js';
import { requiresRegion } from '../../../public/shipping-countries.js';

const keys=['length','width','height','weight'];
const measure=(row,key)=>row.querySelector('[data-measure="'+key+'"]');
const items=form=>[...form.querySelectorAll('[data-parcel-row]')];

export function createParcelEditor(ui) {
  const {model,i18n:{tr},format:{E}}=ui;
  const customs=createCustoms(ui);
  function html() {
    return `<div class="shipment-parcels"><div class="shipment-parcel-header">
      <strong>${E(tr('الطرود'))}</strong><span data-parcel-total aria-live="polite"></span></div>
      <div data-parcels></div><button type="button" class="btn small" data-parcel-add>${E(tr('إضافة طرد'))}</button></div>`;
  }

  // Local manifests can group equal boxes by count. A carrier quote has one
  // row per physical piece so that each has its own declaration and label.
  function mount(form,shipment) {
    const target=form.querySelector('[data-parcels]');
    const templates=model.state.stockRecords.filter(r=>r.kind==='stock-shipment-parcel-template' && !r.disabled);
    const country=form.elements.country, sender=shipment?.pickupParty?.country ?? model.state.shippingConnection?.from.country;
    const foreign=()=>!!country?.value && country.value!==sender;
    const addButton=form.querySelector('[data-parcel-add]');
    const labels={length:tr('الطول (سم)'),width:tr('العرض (سم)'),height:tr('الارتفاع (سم)'),weight:tr('الوزن (كجم)'),count:tr('عدد الطرود')};
    const size=template=>Object.fromEntries(keys.map(k=>[k,template[k]/1000]));
    function renderTotals() {
      const rows=items(form);
      let weight=0,count=0;
      rows.forEach((row,i)=>{
        const n=shipment?1:Number(measure(row,'count').value);
        count+=n;
        weight+=Math.round(Number(measure(row,'weight').value)*1000)*n;
        row.querySelector('legend').textContent=tr('الطرد')+' '+(i+1);
        row.querySelector('[data-parcel-remove]').hidden=!!shipment && rows.length===1;
      });
      if (!shipment && form.elements.parcel) form.elements.parcel.disabled=!!rows.length;
      const text=form.querySelector('[data-parcel-total]');
      text.textContent=rows.length?tr('عدد الطرود')+' '+count+' · '+tr('وزن الشحنة')+' '+weight/1000+' '+tr('كجم'):'';
      text.classList.toggle('bad',count>100);
      addButton.disabled=count>=100 || rows.length>=100;
    }
    function add(part={}) {
      const row=document.createElement('fieldset');
      row.dataset.parcelRow='';
      const fields=(shipment?keys:[...keys,'count']).map(key=>{
        const attr=key==='count'?'min="1" max="100" step="1"':'min="0.001" step="0.001" max="100000"';
        const name=shipment && !target.children.length?'name="'+key+'"':'';
        return `<label class="field"><span>${E(labels[key])}</span><input type="number" dir="ltr" data-measure="${key}"
          ${name} ${attr} value="${E(part[key] ?? (key==='count'?1:''))}" required></label>`;
      });
      const preset=templates.length?`<label class="field"><span>${E(tr('قالب الطرد'))}</span><select data-parcel-template>
        <option value="">${E(tr('إدخال يدوي'))}</option>${templates.map(t=>`<option value="${E(t.code)}">${E(t.name)}</option>`).join('')}</select></label>`:'';
      row.innerHTML=`<legend></legend><div class="shipment-measures">${preset}${fields.join('')}</div>
        ${shipment?customs.html(part.customs,shipment):''}
        <div class="actions"><button class="btn small ghost danger" data-parcel-remove type="button">${E(tr('حذف الطرد'))}</button></div>`;
      target.append(row);
      if (shipment) customs.mount(row,foreign());
      row.querySelector('[data-parcel-remove]').addEventListener('click',()=>{
        if (shipment && target.children.length===1) return;
        row.remove();
        renderTotals();
      });
      row.querySelector('[data-parcel-template]')?.addEventListener('change',({target:select})=>{
        const template=templates.find(t=>t.code===select.value);
        if (!template) return;
        for (const [key,value] of Object.entries(size(template))) measure(row,key).value=value;
        if (shipment) row.querySelector('[data-customs-field=certify]').checked=false;
        renderTotals();
      });
      return row;
    }
    addButton.addEventListener('click',()=>{
      const selected=templates.find(t=>t.code===form.elements.parcel?.value);
      const row=add(selected?size(selected):{});
      renderTotals();
      measure(row,'length').focus();
    });
    target.addEventListener('input',({target:input})=>{
      if (!input.dataset.measure) return;
      const row=input.closest('[data-parcel-row]');
      const template=row.querySelector('[data-parcel-template]');
      if (template && input.dataset.measure!=='count') template.value='';
      if (shipment) row.querySelector('[data-customs-field=certify]').checked=false;
      renderTotals();
    });
    if (shipment) {
      const ext=shipment.external;
      if (ext?.parcels) ext.parcels.forEach(add);
      else if (ext?.parcel) add(ext.parcel);
      else if (shipment.parcels) {
        for (const part of shipment.parcels) for (let i=0;i<part.count;i++) add(part);
      } else if (shipment.parcel && shipment.parcel.packages<=100) {
        for (let i=0;i<shipment.parcel.packages;i++) add(size(shipment.parcel));
      } else add();
      function destination() {
        for (const key of ['state','zip']) {
          const field=form.elements[key];
          field.required=requiresRegion(country.value);
          field.closest('.field').querySelector('.required-mark').hidden=!field.required;
        }
        for (const row of items(form)) {
          customs.toggle(row,foreign());
          row.querySelector('[data-customs-field=certify]').checked=false;
        }
      }
      country.addEventListener('change',destination);
      destination();
    }
    renderTotals();
  }
  function read(form) {
    return items(form).map(row=>{
      const value=Object.fromEntries(keys.map(k=>[k,measure(row,k).value]));
      const count=measure(row,'count');
      if (count) value.count=Number(count.value);
      else value.customs=customs.read(row);
      return value;
    });
  }
  return {html,mount,read};
}
