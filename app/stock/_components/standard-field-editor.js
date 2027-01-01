import {standardColumns,standardFlags} from '../../../public/stock-field-properties.js';
import {tradeTargets} from '../../../public/stock-field-access.js';
import {matchesSearch} from '../../../public/search-text.js';

export const standardTitles=tr=>({
  name:tr('رقم المستند'),supplier:tr('المورد'),customer:tr('العميل'),transaction_date:tr('تاريخ الأمر'),
  posting_date:tr('تاريخ الحركة'),due_date:tr('تاريخ الاستحقاق'),schedule_date:tr('تاريخ الاستلام'),
  delivery_date:tr('تاريخ التسليم'),remarks:tr('ملاحظة'),bill_no:tr('رقم فاتورة المورد'),
  bill_date:tr('تاريخ فاتورة المورد'),item_code:tr('الصنف'),qty:tr('الكمية'),warehouse:tr('المستودع'),
  uom:tr('وحدة المخزون'),rate:tr('سعر الوحدة'),discount_percentage:tr('خصم البند (%)'),description:tr('الوصف'),
  item_name:tr('اسم الصنف'),item_group:tr('مجموعة الأصناف'),stock_uom:tr('وحدة المخزون'),barcode:tr('الباركود'),
  brand:tr('العلامة التجارية'),warehouse_name:tr('اسم المستودع'),warehouse_type:tr('نوع المستودع'),
  from_warehouse:tr('من مستودع'),to_warehouse:tr('إلى مستودع'),s_warehouse:tr('من مستودع'),t_warehouse:tr('إلى مستودع'),
  stock_entry_type:tr('نوع قيد المخزون'),batch_no:tr('رقم الدفعة'),serial_no:tr('الرقم التسلسلي'),
  company:tr('الشركة'),currency:tr('العملة'),conversion_rate:tr('سعر الصرف'),disabled:tr('معطل'),
  posting_time:tr('وقت الترحيل'),purpose:tr('الغرض'),status:tr('الحالة'),price_list:tr('قائمة الأسعار'),
});

export function standardEditor(ui,form,target,flags) {
  const {format:{E},i18n:{tr},fields:{field,tf,sf}}=ui;
  const labels=standardTitles(tr);
  const host=form.querySelector('[data-standard-rows]'),add=form.querySelector('[data-add-standard]');
  const mapping=new Map([false,true].flatMap(item=>Object.entries(standardColumns(target,item)).map(([key,value])=>{
    const title=labels[key] || value.label;
    const label=(item?tr('البنود'):tr('رأس المستند'))+' · '+(title && title!==key?title+' · ':'')+key;
    return [(item?'item:':'header:')+key,{...value,key,item,label}];
  })));
  const choices=[...mapping].map(([k,v])=>[k,v.label]);
  const chosen=row=>row.querySelector('[data-standard="name"]').value;
  let count=0;
  function update() {
    const taken=new Set([...host.children].map(chosen));
    add.disabled=host.childElementCount>=mapping.size;
    for (const row of host.children) {
      const current=chosen(row),search=row.querySelector('[data-standard-search]')?.value;
      for (const option of row.querySelector('select').options) {
        option.disabled=!option.value || option.value!==current && taken.has(option.value);
        option.hidden=!!search && option.value!==current && !matchesSearch(search,option.textContent);
      }
    }
  }
  function append(spec={},item=false) {
    const prefix='standard_'+count+++'_';
    const value=spec.fieldname?(item?'item:':'header:')+spec.fieldname:choices.find(([key])=>
      ![...host.children].some(row=>chosen(row)===key))?.[0];
    if (!mapping.has(value)) return;
    const row=document.createElement('details');
    row.dataset.standardRow='';
    row.open=!spec.fieldname;
    row.innerHTML=`<summary></summary><div class="form-grid">
      ${choices.length>24?'<label class="field full">'+E(tr('بحث في الحقول القياسية'))+'<input type="search" data-standard-search></label>':''}
      ${field({...sf(prefix+'name',tr('الحقل القياسي'),choices,value),full:true})}
      ${field({...tf(prefix+'label',tr('التسمية الجديدة'),spec.label,false),maxLength:100})}
      ${field({...tf(prefix+'description',tr('وصف الحقل'),spec.description,false),maxLength:300})}
      ${field({name:prefix+'permlevel',type:'number',label:tr('مستوى الصلاحية'),value:spec.permlevel ?? 0,
        step:1,min:0,max:2147483647,required:false})}
      ${field({...sf(prefix+'accountant_access',tr('صلاحية المحاسب'),[
        ['write',tr('قراءة وتعديل')],['read',tr('للقراءة فقط')],['none',tr('للمالك فقط')]],spec.accountant_access ?? '',false),
        emptyLabel:tr('تلقائي حسب مستوى الصلاحية')})}
      <p data-read-warning class="caption full" hidden>${E(tr('عند تقييد حقل أساسي تصبح كتابة هذا المستند متاحة للمالك فقط.'))}</p>
      ${field({...tf(prefix+'default',tr('القيمة الافتراضية'),spec.default,false),maxLength:500})}
      <div class="stock-custom-flags full" data-optional>${standardFlags.map(key=>`<label class="stock-custom-toggle">
        <input type="checkbox" name="${prefix+key}" ${spec[key]?'checked':''}>${E(flags[key])}</label>`).join('')}</div>
      <p data-protected class="caption full">${E(tr('يمكن تعديل التسمية والوصف مع الإبقاء على ضوابط الترحيل الأصلية.'))}</p></div>
      <button class="btn small danger" type="button" data-standard-remove>${E(tr('حذف'))}</button>`;
    for (const el of row.querySelectorAll('[name]')) {
      el.dataset.standard=el.name.slice(prefix.length);
      el.addEventListener('invalid',()=>{row.open=true;});
    }
    const access=row.querySelector('[data-standard=accountant_access]');
    const level=row.querySelector('[data-standard=permlevel]');
    const checkAccess=()=>{
      const meta=mapping.get(chosen(row));
      const ownerOnly=access.value==='none' || !access.value && Number(level.value)>0;
      access.setCustomValidity(!meta.allowHide && ownerOnly?tr('اختر القراءة أو التعديل للمحاسب في هذا الحقل الأساسي.'):'');
      row.querySelector('[data-read-warning]').hidden=meta.allowHide || !tradeTargets.includes(target) || access.value!=='read';
    };
    const refresh=()=>{
      const meta=mapping.get(chosen(row));
      if (!meta) return;
      row.querySelector('summary').textContent=meta.label;
      access.querySelector('option[value=none]').disabled=!meta.allowHide;
      checkAccess();
      const input=row.querySelector('[data-standard=default]');
      input.closest('.field').hidden=!meta.limit;
      if (meta.limit) input.maxLength=meta.limit;
      row.querySelector('[data-optional]').hidden=!meta.limit;
      row.querySelector('[data-protected]').hidden=!!meta.limit;
    };
    access.onchange=level.oninput=checkAccess;
    const search=row.querySelector('[data-standard-search]');
    if (search) {
      search.oninput=update;
      search.onkeydown=e=>{if (e.key==='Enter') {e.preventDefault();row.querySelector('select').focus();}};
    }
    row.querySelector('select').onchange=()=>{refresh();update();};
    row.querySelector('[data-standard-remove]').onclick=()=>{row.remove();update();};
    host.append(row);
    refresh();
  }
  add.onclick=()=>{append();update();host.lastElementChild?.querySelector('input,select')?.focus();};
  return schema=>{
    host.replaceChildren();
    count=0;
    for (const row of schema.standard ?? []) append(row);
    for (const row of schema.itemStandard ?? []) append(row,true);
    update();
  };
}

export function readStandardRows(form,target) {
  const result={standard:[],itemStandard:[]};
  for (const row of form.querySelectorAll('[data-standard-row]')) {
    const [scope,fieldname]=row.querySelector('[data-standard=name]').value.split(':');
    const item=scope==='item';
    const spec={fieldname};
    const optional=standardColumns(target,item)[fieldname]?.limit;
    for (const el of row.querySelectorAll('[data-standard]')) {
      const key=el.dataset.standard;
      if (key==='name' || !optional && !['label','description','permlevel','accountant_access'].includes(key)) continue;
      if (key==='permlevel') spec[key]=Number(el.value || 0);
      else if (el.type==='checkbox') spec[key]=Number(el.checked);
      else if (el.value) spec[key]=el.value;
    }
    result[item?'itemStandard':'standard'].push(spec);
  }
  return result;
}
