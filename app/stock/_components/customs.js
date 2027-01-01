// Each parcel owns an independent declaration. Inputs are scoped to its
// fieldset and unnamed so they cannot overwrite a shipment header or a sibling.
export function createCustoms(ui) {
  const {model,format:{E},i18n:{tr}}=ui;
  const root=parcel=>parcel.querySelector('[data-customs]');
  const field=(area,key)=>area.querySelector(`[data-customs-field="${key}"]`);
  const lines=area=>[...area.querySelectorAll('[data-customs-item]')];
  const wrap=(label,element,wide=false)=>`<label class="field${wide?' full':''}"><span>${E(label)}</span>${element}</label>`;
  function input(key,label,value,attrs,wide=false) {
    return wrap(label,`<input data-customs-field="${key}" value="${E(value ?? '')}" ${attrs}>`,wide);
  }
  function select(key,label,value,choices,attrs='required',wide=false) {
    const options=choices.map(([id,name,sku])=>{
      const defaults=sku?`data-qty="${E(sku.qty)}" data-description="${E(sku.name)}" data-tariff="${E(sku.tariff)}"`:'';
      return `<option value="${E(id)}" ${id===value?'selected':''} ${defaults}>${E(name)}</option>`;
    });
    return wrap(label,`<select data-customs-field="${key}" ${attrs}>${options.join('')}</select>`,wide);
  }
  function suggestions(shipment) {
    const state=model.state;
    const totals=new Map();
    const refs=new Set(shipment?.refs ?? []);
    const tariff=new Map();
    for (const row of state.stockRecords ?? []) {
      if (row.kind==='stock-packing' && !row.cancelled && refs.has(row.code))
        totals.set(row.item,(totals.get(row.item) || 0)+row.qty);
      if (row.kind==='stock-item' && row.tariff) tariff.set(row.code,row.tariff);
    }
    return state.items.filter(item=>totals.has(item.code)).map(({code,name,unit})=>({
      code,name,unit,qty:totals.get(code)/1000,tariff:tariff.get(code) ?? '',
    }));
  }
  const number='type="number" min="0.001" step="0.001" required dir="ltr"';
  const country='type="text" required dir="ltr" maxlength="2" pattern="[a-zA-Z]{2}"';
  function line(items,values={}) {
    const options=items.map(i=>[i.code,[i.code,i.name,i.qty+' '+i.unit].join(' · '),i]);
    if (values.code && !items.some(i=>i.code===values.code)) options.push([values.code,values.code]);
    return `<div data-customs-item>
      <div class="form-grid">
      ${options.length?select('code',tr('من قائمة التعبئة'),values.code,[['',tr('إدخال يدوي')],...options],'',true):''}
      ${input('description',tr('وصف البضاعة'),values.description,'type="text" dir="auto" required maxlength="160"',true)}
      ${input('qty',tr('الكمية'),values.qty,number)}
      ${input('origin',tr('رمز بلد المنشأ'),values.origin,country)}
      ${input('weight',tr('وزن البند (كجم)'),values.weight,number)}
      ${input('value',tr('قيمة البند'),values.value,number)}
      ${input('tariff',tr('رقم التعرفة الجمركية')+' (HS)',values.tariff,'type="text" dir="ltr" maxlength="20" required',true)}
      </div>
      <button type="button" class="btn small ghost danger" data-customs-remove>${E(tr('حذف البند'))}</button>
    </div>`;
  }
  function html(previous,shipment) {
    const c=previous ?? {};
    const items=suggestions(shipment);
    const types=[['merchandise',tr('بضائع')],['documents',tr('مستندات')],['gift',tr('هدية')],['sample',tr('عيّنة')],
      ['returned_goods',tr('بضائع مرتجعة')],['humanitarian_donation',tr('تبرع إنساني')],
      ['dangerous_goods',tr('بضائع خطرة')],['other',tr('أخرى')]];
    const restrictions=[['none',tr('لا توجد قيود')],['quarantine',tr('حجر صحي')],
      ['sanitary_phytosanitary_inspection',tr('فحص صحي أو نباتي')],['other',tr('أخرى')]];
    return `<fieldset class="stock-customs" data-customs disabled hidden>
      <legend>${E(tr('البيان الجمركي للطرد'))}</legend>
      <div class="form-grid">
      ${select('contentsType',tr('نوع المحتويات'),c.contentsType,types.filter(([id])=>
        !shipment.shipmentType || (id==='documents')===(shipment.shipmentType==='documents')))}
      ${select('nonDelivery',tr('عند تعذّر التسليم'),c.nonDelivery,[['return',tr('إرجاع إلى المرسل')],['abandon',tr('التنازل عن الشحنة')]])}
      ${input('explanation',tr('وصف المحتويات'),c.explanation,'type="text" dir="auto" maxlength="255"',true)}
      ${select('restriction',tr('قيود الاستيراد'),c.restriction,restrictions)}
      ${input('currency',tr('رمز العملة'),c.currency ?? model.state.baseCurrency,'type="text" required dir="ltr" maxlength="3" pattern="[a-zA-Z]{3}"')}
      ${input('restrictionComments',tr('تفاصيل القيود'),c.restrictionComments,'type="text" dir="auto" maxlength="255"',true)}
      ${input('eelPfc',tr('مرجع التصدير عند الحاجة')+' (EEL / PFC)',c.eelPfc,'type="text" dir="ltr" maxlength="80"',true)}
      </div>
      <p class="caption">${E(tr('أدخل وزن وقيمة كامل كمية البند داخل هذا الطرد فقط.'))}</p>
      <div data-customs-lines>${(c.items ?? [{}]).map(row=>line(items,row)).join('')}</div>
      <template data-customs-template>${line(items)}</template>
      <button type="button" class="btn small" data-customs-add>${E(tr('إضافة بند'))}</button>
      <div class="form-grid">${input('signer',tr('اسم الموقّع على البيان'),c.signer,'type="text" dir="auto" required maxlength="120"',true)}</div>
      <label class="stock-carrier-confirm"><input type="checkbox" data-customs-field="certify" required>${E(tr('أقرّ بصحة البيان الجمركي لهذا الطرد.'))}</label>
    </fieldset>`;
  }
  function sync(area) {
    const type=field(area,'contentsType').value;
    const comments=field(area,'restrictionComments');
    comments.closest('label').hidden=comments.disabled=field(area,'restriction').value==='none';
    comments.required=!comments.disabled;
    field(area,'explanation').required=type==='other';
    const rows=lines(area);
    for (const row of rows) {
      field(row,'tariff').required=type!=='documents';
      row.querySelector('[data-customs-remove]').hidden=rows.length===1;
    }
    area.querySelector('[data-customs-add]').disabled=rows.length>=100;
  }
  function toggle(parcel,international) {
    const area=root(parcel);
    area.disabled=area.hidden=!international;
    if (!international) field(area,'certify').checked=false;
  }
  function mount(parcel,international) {
    const area=root(parcel);
    toggle(parcel,international);
    sync(area);
    function revoke() { field(area,'certify').checked=false; }
    area.addEventListener('input',({target})=>{
      if (target.dataset.customsField!=='certify') revoke();
    });
    area.addEventListener('change',({target})=>{
      const key=target.dataset.customsField;
      if (key==='contentsType' || key==='restriction') sync(area);
      if (key!=='code' || !target.value) return;
      const row=target.closest('[data-customs-item]');
      const {qty,description,tariff}=target.selectedOptions[0].dataset;
      if (!qty) return;
      field(row,'description').value=description;
      field(row,'tariff').value=tariff;
      // Suggest the quantity still unassigned across the entire shipment.
      // Users can change it when a customs unit differs from a stock unit.
      let remaining=Math.round(Number(qty)*1000);
      for (const other of lines(area.form ?? area)) {
        if (row!==other && field(other,'code')?.value===target.value)
          remaining-=Math.max(0,Math.round(Number(field(other,'qty').value)*1000));
      }
      field(row,'qty').value=remaining>0?remaining/1000:'';
    });
    area.addEventListener('click',({target})=>{
      if (target.closest('[data-customs-remove]') && lines(area).length>1) {
        target.closest('[data-customs-item]').remove();
      } else if (target.closest('[data-customs-add]') && lines(area).length<100) {
        const added=area.querySelector('[data-customs-template]').content.cloneNode(true);
        const first=added.querySelector('input,select');
        area.querySelector('[data-customs-lines]').append(added);
        first.focus();
      } else return;
      revoke();
      sync(area);
    });
  }
  function read(parcel) {
    const area=root(parcel);
    if (area.disabled) return;
    const pick=(container,keys)=>Object.fromEntries(keys.map(key=>[key,field(container,key)?.value.trim() ?? '']));
    return {
      ...pick(area,['contentsType','nonDelivery','explanation','restriction','restrictionComments','currency','eelPfc','signer']),
      certify:field(area,'certify').checked,
      items:lines(area).map(row=>pick(row,['code','description','qty','value','weight','origin','tariff'])),
    };
  }
  return {html,mount,toggle,read};
}
