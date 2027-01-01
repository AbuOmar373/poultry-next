export function productOptions(ui,order) {
  const {tr}=ui.i18n,{E}=ui.format,{field,flag,sf}=ui.fields;
  return `<section class="stock-order-preview" data-plan-products hidden>
    <div class="stock-order-heading"><strong>${E(tr('خطة الإنتاج'))}</strong>
      <button class="btn small" type="button" data-add-product>${E(tr('إضافة منتج تام'))}</button></div>
    <p class="caption">${E(tr('تشترك المنتجات في مصدر المواد وطريقة الصرف. يمكنك تحديد كمية ومستودع إنتاج لكل منتج.'))}</p>
    ${field(sf('subcontractMode',tr('تنفيذ التجميعات الفرعية'),[
      ['auto',tr('إسناد تلقائي حسب إعداد الصنف')],['internal',tr('تصنيع داخلي لجميع التجميعات')]],
      order?.subcontractMode ?? 'auto',true,tr('تُرسل مواد التجميعة المسندة إلى مستودع المقاول حتى عند اختيار الصرف المباشر للمنتج التام.')))}
    <div class="stock-output-row">
      ${field(flag('combineSubassemblies',tr('دمج التجميعات المشتركة'),order?.combineSubassemblies===false?'no':'yes'))}
      ${field(flag('skipAvailable',tr('خصم المتاح من التجميعات'),order?.skipAvailable?'yes':'no'))}
    </div>
    <div data-product-lines></div>
  </section>`;
}

export function additionalProducts(form,bills) {
  return [...form.querySelectorAll('[data-product-index]')].map(row=>{
    const i=row.dataset.productIndex;
    const value=name=>form.elements[name+i].value;
    const bom=value('extraBom');
    return {bom,bomVersion:bills.find(b=>b.code===bom)?.version,qty:value('extraQty'),
      target:value('extraTarget'),rate:value('extraRate')};
  });
}

// Keep unsaved rows (and their names) when changing the UI language or
// refreshing an unrelated panel. Disabled plans never enter the request.
export function mountProducts(ui,form,order,bills,locations,update) {
  const {tr}=ui.i18n,{E}=ui.format,{field,sf,nf}=ui.fields;
  const panel=form.querySelector('[data-plan-products]');
  if (!panel) return;
  const lines=panel.querySelector('[data-product-lines]'),add=panel.querySelector('[data-add-product]');
  const options=bills.map(b=>[b.code,b.code+' · '+ui.widgets.itemName(b.item)]);
  let next=0;
  function append(p={},i=next) {
    next=Math.max(next,i+1);
    lines.insertAdjacentHTML('beforeend',`<div data-product-index="${i}" class="stock-order-material">
      <div class="stock-order-heading"><strong>${E(tr('منتج إضافي'))}</strong>
        <button type="button" data-remove-product class="btn small danger">${E(tr('حذف'))}</button></div>
      <div class="stock-output-row">
        ${field(sf('extraBom'+i,tr('قائمة مواد'),options,p.bom))}
        ${field(nf('extraQty'+i,tr('الكمية قبل الفاقد'),p.qty ?? '1','0.001','0.001'))}
        ${field(sf('extraTarget'+i,tr('مستودع الإنتاج التام'),locations,p.target ?? form.elements.target.value))}
        ${field(nf('extraRate'+i,tr('تكلفة التشغيل للوحدة'),p.rate ?? '0','0.0001'))}
      </div></div>`);
  }
  for (const product of order?.additionalProducts ?? []) append(product);
  form.restoreProducts=previous=>{
    lines.replaceChildren();
    for (const row of previous.querySelectorAll('[data-product-index]')) append({},Number(row.dataset.productIndex));
  };
  panel.addEventListener('click',event=>{
    if (event.target.closest('[data-add-product]')) {
      append();
      update();
      lines.lastElementChild.querySelector('select').focus();
    } else if (event.target.closest('[data-remove-product]')) {
      event.target.closest('[data-product-index]').remove();
      update();
      add.focus();
    }
  });
  let previous;
  return grouped=>{
    panel.hidden=!grouped;
    for (const input of panel.querySelectorAll('select,input,button')) input.disabled=!grouped;
    add.disabled=lines.childElementCount>=20;
    if (!grouped) return;
    const {bom,combineSubassemblies,skipAvailable,wip,skipTransfer,subcontractMode,includeIncoming}=form.elements;
    if (includeIncoming.value==='yes') {
      previous ??= skipAvailable.value;
      skipAvailable.value='yes';
      skipAvailable.disabled=true;
    } else if (previous!==undefined) {
      skipAvailable.value=previous;
      previous=undefined;
    }
    const products=additionalProducts(form,bills);
    const seen=new Set([bills.find(b=>b.code===bom.value)?.item]);
    for (const [n,row] of [...lines.children].entries()) {
      const selected=bills.find(b=>b.code===products[n].bom);
      const message=selected && seen.has(selected.item)?tr('اختر صنفًا تامًا مختلفًا لكل منتج في الخطة.'):'';
      row.querySelector('select').setCustomValidity(message);
      if (selected) seen.add(selected.item);
      form.elements['extraTarget'+row.dataset.productIndex].setCustomValidity(
        skipTransfer.value!=='yes' && products[n].target===wip.value?tr('اختر مستودعًا وسيطًا مختلفًا عن المصدر والوجهة.'):'');
    }
    return {additionalProducts:products,combineSubassemblies:combineSubassemblies.value==='yes',
      subcontractMode:subcontractMode.value,skipAvailable:skipAvailable.value==='yes'};
  };
}
