import { dimensionDefinitions, validDimensionCode } from '../../../../public/accounting-dimensions.js';
import {
  dimensionFieldname, dimensionSources, offsetAccount, sourceOptions,
} from '../../../../public/dimension-sources.js';
import { restrictedAccounts } from '../../../../public/account-types.js';
import { focusDialogField } from '../../../../public/dialog-focus.js';

export function dimensionSourceLabel(tr,type='Custom') {
  switch (type) {
    case 'Custom': return tr('قيم مخصصة');
    case 'Branch': return tr('الفرع');
    case 'Warehouse': return tr('المستودع');
    case 'Barn': return tr('الحظيرة');
    case 'Item Group': return tr('مجموعة الأصناف');
    case 'Item': return tr('الصنف');
    case 'UOM': return tr('وحدة القياس');
    case 'Cost Item': return tr('بند التكلفة');
    case 'Brand': return tr('العلامة التجارية');
    case 'Manufacturer': return tr('الشركة المصنّعة');
    default: return type;
  }
}

const limit=500;

function optionRow({tr,E,field,tf,sf},index,option,saved=false) {
  const suffix=' · '+index;
  const required=index===1 || saved;
  const code={...tf('optionCode'+index,tr('رمز القيمة')+suffix,option?.code,required),maxLength:50,readOnly:saved};
  const name=tf('optionName'+index,tr('اسم القيمة')+suffix,option?.name,required);
  const status=sf('optionStatus'+index,tr('الحالة')+suffix,[['active',tr('نشط')],['disabled',tr('معطّل')]],
    option?.disabled?'disabled':'active');
  const remove=saved || index===1?'':'<button type="button" class="btn small ghost" data-dimension-remove aria-label="'+
    E(tr('حذف الصف')+suffix)+'">'+E(tr('حذف'))+'</button>';
  return '<div class="form-grid acc-dimension-row" data-dimension-option="'+index+'">'+
    field(code)+field(name)+field(status)+remove+'</div>';
}

function defaults({tr,E,field,tf,sf,state},initial) {
  const company=state.professional?.find(r=>r.kind==='company')?.name || state.name;
  const flag=(key,title)=>sf(key,title,[['no',tr('لا')],['yes',tr('نعم')]],initial?.[key]?'yes':'no');
  const chart=state.chartOfAccounts ?? [], blocked=restrictedAccounts(chart);
  const accounts=chart.filter(r=>offsetAccount(r) && !blocked.has(r.code)).map(r=>[r.code,r.code+' · '+r.name]);
  const fields=[
    {...tf('company',tr('الشركة'),company,false),readOnly:true},
    sf('defaultRef',tr('القيمة الافتراضية'),[],'',false),
    flag('required',tr('إلزامي لكل المستندات')),
    flag('disabled',tr('تعطيل')),
    flag('mandatoryForBS',tr('إلزامي لحسابات المركز المالي')),
    flag('mandatoryForPL',tr('إلزامي لحسابات الأرباح والخسائر')),
    flag('autoBalance',tr('ترحيل قيد موازنة تلقائي')),
    sf('offsettingAccount',tr('الحساب المقابل'),accounts,initial?.offsettingAccount,true,
      tr('اختر حسابًا فرعيًا من الأصول أو الالتزامات.')),
  ];
  return '<fieldset class="ad-defaults"><legend>'+E(tr('إعدادات البُعد للشركة'))+'</legend>'+
    '<div class="form-grid">'+fields.map(field).join('')+'</div></fieldset>';
}

function editValues(form,ctx,row,copy) {
  const list=form.querySelector('[data-dimension-options]');
  const add=form.querySelector('[data-dimension-add]');
  const saved=row?.options?.length || 0;
  const input=(key,i)=>form.elements.namedItem(key+i);
  function append(value) {
    const index=list.childElementCount+1;
    if (index>limit) return;
    list.insertAdjacentHTML('beforeend',optionRow(ctx,index,value,index<=saved));
    add.disabled=index===limit;
    return input('optionCode',index);
  }
  function read(index) {
    const code=input('optionCode',index),name=input('optionName',index);
    const required=index===1 || index<=saved || !!(code.value.trim() || name.value.trim());
    code.required=name.required=required;
    return {code:code.value.trim(),name:name.value.trim(),disabled:input('optionStatus',index).value==='disabled'};
  }
  function rows() {
    return Array.from(list.children,child=>read(Number(child.dataset.dimensionOption)));
  }
  function resize(size) {
    while (list.childElementCount<size) append();
    while (list.childElementCount>size) list.lastElementChild.remove();
    add.disabled=list.childElementCount>=limit;
  }
  const initial=row?.options ?? copy?.options ?? [];
  initial.forEach(append);
  resize(Math.max(initial.length,2));
  add.addEventListener('click',()=>{
    const next=append();
    if (next) focusDialogField(next);
  });
  list.addEventListener('click',event=>{
    const button=event.target.closest('[data-dimension-remove]');
    if (!button) return;
    const index=Number(button.closest('[data-dimension-option]').dataset.dimensionOption);
    // Renumber only unsaved rows. The form snapshot is keyed by field name.
    const draft=rows().slice(index);
    resize(index-1);
    draft.forEach(append);
    list.dispatchEvent(new Event('input'));
  });
  return {rows,resize};
}

export function openDimension(ctx,action,row,copy) {
  const {state,tr,E,tf,sf,I,dialog,formHTML}=ctx;
  const customCopy=copy && (!copy.documentType || copy.documentType==='Custom')?copy:undefined;
  const original=row ?? customCopy;
  const source=row?.documentType || 'Custom';
  const used=new Set(dimensionDefinitions(state).map(d=>d.documentType).filter(t=>t && t!=='Custom'));
  const sources=dimensionSources.map(type=>[type,dimensionSourceLabel(tr,type)]);
  const fields=[
    {...sf('documentType',tr('نوع المستند المرجعي'),sources,source),disabled:!!row},
    tf('name',tr('اسم البُعد'),row?.name),
    {...tf('code',tr('الرمز'),row?.code),maxLength:50,readOnly:!!row},
  ];
  const extra=(row?'<input type="hidden" name="savedDocumentType" value="'+E(source)+'">':'')+
    '<div class="ad-fieldname">'+E(tr('اسم الحقل'))+' <bdi data-dimension-fieldname></bdi></div>'+
    '<fieldset class="ad-options" data-dimension-custom><legend>'+E(tr('قيم مخصصة'))+'</legend>'+
    '<p class="caption">'+E(tr('تبقى الرموز ثابتة بعد الحفظ. يمكنك تعطيل قيمة دون التأثير على القيود السابقة.'))+'</p>'+
    '<div data-dimension-options></div><button type="button" class="btn small" data-dimension-add>'+I('plus')+
    E(tr('إضافة صف'))+'</button></fieldset><div data-dimension-linked aria-live="polite"></div>'+defaults(ctx,original);
  dialog(tr('البعد المحاسبي'),state.name,formHTML(action,fields,extra,'data-version="'+(row?.version ?? 0)+'"'));
  const form=document.getElementById(action);
  const get=key=>form.elements.namedItem(key);
  const custom=form.querySelector('[data-dimension-custom]');
  const preview=form.querySelector('[data-dimension-linked]');
  const fieldname=form.querySelector('[data-dimension-fieldname]');
  const type=get('documentType');
  const selection=get('defaultRef');
  const editor=source==='Custom'?editValues(form,ctx,row,customCopy):undefined;
  for (const option of type.options) {
    if (option.value!==source && used.has(option.value)) {
      option.disabled=true;
      option.textContent+=' · '+tr('هذا النوع مستخدم في بُعد آخر.');
    }
  }
  function choices(values,selected) {
    selection.length=1;
    for (const option of values) {
      if (!option.disabled && option.name && option.code)
        selection.add(new Option(option.name+' · '+option.code,option.code));
    }
    selection.value=selected;
    if (selection.selectedIndex<0) selection.selectedIndex=0;
  }
  function renderSource(selected) {
    const linked=type.value!=='Custom';
    custom.hidden=custom.disabled=linked;
    preview.hidden=!linked;
    if (!linked) return choices(editor.rows(),selected);
    const values=sourceOptions(state,type.value);
    const count=values.filter(r=>!r.disabled).length;
    const message=count?tr('تُحدّث القيم من دليل المستند المرجعي.'):tr('لا توجد قيم نشطة في هذا الدليل.');
    preview.innerHTML='<p class="caption">'+E(message)+'</p><ul>'+values.map(r=>
      '<li><span>'+E(r.name)+'</span> <bdi>'+E(r.code)+'</bdi>'+(r.disabled?' · '+E(tr('معطّل')):'')+'</li>').join('')+'</ul>';
    choices(values,selected);
  }
  function balance() {
    const active=get('autoBalance').value==='yes';
    const account=get('offsettingAccount');
    account.closest('.field').hidden=account.disabled=!active;
    account.required=active;
  }
  function identify(updateCode=false) {
    const generated=row?.fieldname || dimensionFieldname(row?.name ?? get('name').value);
    fieldname.textContent=generated || '—';
    if (!row && updateCode && validDimensionCode(generated)) get('code').value=generated;
  }
  let typedCode=false;
  form.addEventListener('input',event=>{
    if (event.target.name==='code') typedCode=!!event.target.value.trim();
    if (event.target.name==='name') identify(!typedCode);
  });
  custom.addEventListener('input',()=>choices(editor.rows(),selection.value));
  type.addEventListener('change',()=>{
    get('name').value=type.value && type.value!=='Custom'?dimensionSourceLabel(tr,type.value):'';
    typedCode=false;
    get('code').value='';
    identify(true);
    renderSource('');
  });
  get('autoBalance').addEventListener('change',balance);
  identify();
  balance();
  renderSource(original?.defaultRef ?? '');
  form.addEventListener('dimension-draft',({detail:previous})=>{
    if (editor) editor.resize(Math.max(1,previous.querySelectorAll('[data-dimension-option]').length,row?.options?.length ?? 0));
    const selected=previous.elements.namedItem('defaultRef').value;
    queueMicrotask(()=>{
      typedCode=!!get('code').value;
      identify();
      balance();
      renderSource(selected);
    });
  });
}

export function dimensionPayload(raw) {
  const documentType=raw.savedDocumentType || raw.documentType || 'Custom';
  const options=[];
  if (documentType==='Custom') {
    for (let i=1;Object.hasOwn(raw,'optionCode'+i);i++) {
      const code=raw['optionCode'+i].trim(),name=raw['optionName'+i].trim();
      if (code || name) options.push({code,name,disabled:raw['optionStatus'+i]==='disabled'});
    }
  }
  return {name:raw.name,documentType,required:raw.required==='yes',disabled:raw.disabled==='yes',
    defaultRef:raw.defaultRef ?? '',mandatoryForBS:raw.mandatoryForBS==='yes',mandatoryForPL:raw.mandatoryForPL==='yes',
    autoBalance:raw.autoBalance==='yes',offsettingAccount:raw.autoBalance==='yes'?raw.offsettingAccount || '':'',
    ...(documentType==='Custom' && {options})};
}
