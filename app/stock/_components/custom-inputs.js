import {customDefinition,customInitial,customStatus,documentRows,documentCells} from '../../../public/stock-custom-fields.js';
import {customItemSource,effectiveItemFields,standardColumns,standardSnapshot,tableLimit} from '../../../public/stock-field-properties.js';
import {stockForms} from '../../../public/stock-form-catalog.js';
import {attachmentControl,attachmentLink,isAttachment} from './custom-attachments.js';

export {standardLabel} from '../../../public/stock-field-properties.js';

function controls(ui) {
  return ui.model?{tr:ui.i18n.tr,state:ui.model.state,E:ui.format.E,field:ui.fields.field,api:ui.http?.api}:ui;
}

// Material requests use qty0, vouchers use qty_0 and other editors use
// qty-0. Match the suffix inside the current row even after a deletion.
function itemControl(box,key) {
  return [...box.querySelectorAll('[name]')].find(el=>el.name===key ||
    el.name.startsWith(key) && /^(?:[_-]|\d+$)/.test(el.name.slice(key.length)));
}

function standardInputs(form,box,{schema,target,previous},item=false,index=0) {
  const definitions=item?schema.itemStandard:schema.standard;
  if (!definitions?.length) return;
  const columns=standardColumns(target,item);
  const prior=item?previous?.[stockForms[target]?.itemField]?.[index]:previous;
  for (const spec of definitions) {
    if (!columns[spec.fieldname]) continue;
    const {key,limit}=columns[spec.fieldname];
    const el=item?itemControl(box,key):form.elements.namedItem(key);
    const host=el?.closest?.('.field');
    if (!host) continue;
    const label=host.querySelector('label');
    if (spec.label && label) {
      const mark=label.querySelector('.required-mark');
      label.textContent=spec.label;
      if (mark) label.append(mark);
    }
    if (spec.description) {
      const hint=document.createElement('small');
      hint.textContent=spec.description;
      host.append(hint);
    }
    if (limit && (!el.value || spec.read_only || spec.hidden || spec.role_read_only))
      el.value=prior?.[key] ?? spec.default ?? '';
    if (spec.hidden || spec.role_hidden) {
      host.classList.add('stock-custom-hidden');
      el.disabled=true;
      continue;
    }
    if (spec.read_only || spec.role_read_only) {
      if (el.matches('select,[type=checkbox],[type=radio]')) {
        if (!el.disabled) el.dataset.standardLocked='yes';
        el.disabled=true;
      } else el.readOnly=true;
      host.querySelectorAll('button').forEach(button=>{button.disabled=true;});
    }
    if (!limit) continue;
    if (spec.reqd && label && !label.querySelector('.required-mark')) {
      label.insertAdjacentHTML('beforeend',' <span class="required-mark">*</span>');
      el.setAttribute('aria-required','true');
    }
  }
}

function customControl(ctx,f,name,value) {
  const {field,E}=ctx;
  const type=f.fieldtype;
  const common={name,value,label:f.label,help:f.description,required:false};
  if (type==='Check') return `<div class="field"><label class="stock-custom-toggle"><input type="checkbox" name="${E(name)}"
    ${value?'checked':''}>${E(f.label)}</label>${f.description?'<small>'+E(f.description)+'</small>':''}</div>`;
  if (type==='Select') return field({...common,options:f.options.split('\n').map(o=>[o,o])});
  if (['Text','Small Text'].includes(type)) return field({...common,type:'textarea',maxLength:f.limit ?? 2000,full:true});
  if (['Time','Date'].includes(type)) return field({...common,type:type.toLowerCase()});
  if (type==='Data') return field({...common,maxLength:140});
  return field({...common,type:'number',step:type==='Int'?1:'any',...(type==='Percent' && {min:0,max:100})});
}

// Each row owns its own controls. Removing or moving a row never associates
// its values with the SKU that takes its former position.
function customInputs(ctx,host,fields,prefix,previous,sources=[],depth=0,path='fields') {
  const {tr,E}=ctx;
  const form=host.closest('form');
  const entries=[];
  const grid=document.createElement('div');
  grid.className='form-grid';
  host.append(grid);
  for (const f of fields.filter(f=>!f.hidden)) {
    const key=f.fieldname,name=prefix+key,initial=customInitial(f,previous,sources,ctx.state);
    let box,read;
    if (isAttachment(f)) {
      ({box,read}=attachmentControl(ctx,grid,f,name,initial,path+'.'+key));
    } else if (f.fieldtype==='Table') {
      box=document.createElement('div');
      box.className='field full stock-custom-child';
      box.dataset.tableField=key;
      box.dataset.depth=String(depth+1);
      box.innerHTML=`<label>${E(f.label)}</label>${f.description?'<small>'+E(f.description)+'</small>':''}
        <fieldset data-child-rows aria-label="${E(f.label)}"></fieldset><button type="button" class="btn small" data-child-add>${E(tr('إضافة صف'))}</button>`;
      grid.append(box);
      const rows=box.querySelector('[data-child-rows]'),add=box.querySelector('[data-child-add]');
      const fixed=f.role_read_only || (f.role_fixed_rows && previous?.customFields?.[key]?.length);
      let index=0;
      const update=()=>{
        add.disabled=!!fixed || rows.childElementCount>=tableLimit;
        [...rows.children].forEach((r,i)=>{
          r.firstElementChild.textContent=f.label+' · '+(i+1);
          const actions=r.lastElementChild;
          actions.querySelector('[data-child-up]').disabled=!!fixed || i===0;
          actions.querySelector('[data-child-down]').disabled=!!fixed || i===rows.childElementCount-1;
          actions.querySelector('[data-child-remove]').disabled=!!fixed;
        });
      };
      const changed=()=>{update();readCustomFields(form);};
      function append(row={}) {
        const child=document.createElement('fieldset');
        child.className='stock-custom-child-row';
        child.dataset.childRow='';
        child.innerHTML='<legend></legend>';
        rows.append(child);
        child.valuesOf=customInputs(ctx,child,f.fields,name+'_'+index+++'_',
          {customFields:row,customFieldMeta:f.fields},[],depth+1,path+'.'+key);
        child.insertAdjacentHTML('beforeend',`<div class="actions"><button type="button" class="btn small" data-child-up>${E(tr('لأعلى'))}</button>
          <button type="button" class="btn small" data-child-down>${E(tr('لأسفل'))}</button>
          <button type="button" class="btn small danger" data-child-remove>${E(tr('حذف'))}</button></div>`);
        // Attach only to this row's actions, never a nested row's buttons.
        const actions=child.lastElementChild;
        actions.querySelector('[data-child-up]').onclick=()=>{child.previousElementSibling?.before(child);changed();};
        actions.querySelector('[data-child-down]').onclick=()=>{child.nextElementSibling?.after(child);changed();};
        actions.querySelector('[data-child-remove]').onclick=()=>{child.remove();changed();};
      }
      initial.forEach(append);
      update();
      add.onclick=()=>{
        const error=form.querySelector('.form-error');
        if (form.querySelectorAll('[data-child-row]').length>=documentRows ||
            form.querySelectorAll('[data-custom-cell]').length+f.fields.length>documentCells) {
          error.textContent=tr('بلغ المستند الحد الأقصى لصفوف الجداول أو خلايا الحقول المخصصة.');
          return;
        }
        error.textContent='';
        append();
        changed();
        rows.lastElementChild.querySelector('input:enabled,textarea:enabled,select:enabled,[data-child-add]')?.focus();
      };
      let wasLocked;
      read=({visible,locked},parent)=>{
        // A conditional lock restores the same rows the server will keep.
        if (locked && wasLocked===false) {
          rows.replaceChildren();
          index=0;
          initial.forEach(append);
          update();
        }
        wasLocked=locked;
        rows.disabled=!visible || locked;
        add.disabled=!!fixed || locked || rows.childElementCount>=tableLimit;
        if (!visible) return [];
        return [...rows.children].map(row=>row.valuesOf(parent));
      };
    } else {
      grid.insertAdjacentHTML('beforeend',customControl(ctx,f,name,initial));
      box=grid.lastElementChild;
      read=({visible,locked,required})=>{
        const input=box.querySelector('[name]');
        input.disabled=locked || !visible;
        input.setAttribute('aria-required',String(required && visible));
        if (locked) {
          if (f.fieldtype==='Check') input.checked=!!initial;
          else input.value=initial;
        }
        const value=input.type==='checkbox'?Number(input.checked):input.value.trim();
        return input.type==='number' && value!==''?Number(value):value;
      };
    }
    const mark=document.createElement('span');
    box.dataset.customCell=key;
    mark.className='required-mark';
    mark.textContent=' *';
    box.querySelector('label').append(mark);
    entries.push({f,box,read,mark});
  }
  function sync(parent) {
    const values={};
    for (const {f,box,read,mark} of entries) {
      const status=customStatus(f,values,parent);
      if (f.role_read_only) status.locked=true;
      box.hidden=!status.visible;
      mark.hidden=!status.required;
      const value=read(status,values);
      if (status.visible) values[f.fieldname]=value;
    }
    return values;
  }
  return sync;
}

export function mountCustomFields(ui,form,target,previous,sources=[]) {
  const ctx=controls(ui);
  const {state,tr,E}=ctx;
  const definitions=customDefinition(state,target);
  const schema={...definitions,items:effectiveItemFields(definitions)};
  if (!schema.fields.length && !schema.items?.length && !schema.standard?.length && !schema.itemStandard?.length &&
      !schema.role_fixed_items) return;
  form.dataset.customVersion=String(schema.version);
  if (schema.role_fixed_items && previous?.lines?.length) {
    form.dataset.customFixedItems='yes';
    for (const input of form.querySelectorAll('[data-scan-code],[data-scan-item]')) input.disabled=true;
    form.addEventListener('click',event=>{
      if (!event.target.closest('[data-add-line],[data-trade-add],[data-fulfil-add],[data-copy-line],[data-up-line],'+
          '[data-down-line],[data-remove-line],[data-trade-lines] [data-remove],[data-fulfil-lines] [data-remove]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },true);
  }
  const config={ctx,target,schema,previous,sources};
  form.customConfig=config;
  if (schema.role_document_read_only) {
    const warning=document.createElement('p');
    warning.className='callout';
    warning.dataset.standardRestricted='';
    warning.textContent=tr('هذا المستند للقراءة فقط بسبب صلاحيات الحقول الأساسية.');
    form.prepend(warning);
    // Trade editors add lines and draft actions after the header mounts.
    queueMicrotask(()=>{
      for (const el of form.querySelectorAll('input,textarea,select,button:not([data-action="close-dialog"])'))
        el.disabled=true;
    });
  }
  form.addEventListener('formdata',({formData})=>{
    for (const el of form.querySelectorAll('[data-standard-locked]')) {
      if (el.name && (el.tagName==='SELECT' || el.checked)) formData.set(el.name,el.value);
    }
  });
  form.addEventListener('submit',event=>{
    if (!schema.role_document_read_only && !form.querySelector('.stock-custom-file[aria-busy]')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!schema.role_document_read_only)
      form.querySelector('.form-error').textContent=tr('انتظر اكتمال رفع المرفقات قبل الحفظ.');
  },true);
  standardInputs(form,form,config);
  const sync=()=>readCustomFields(form);
  form.addEventListener('input',event=>{if (event.target.closest('.stock-custom-inputs')) sync();});
  form.addEventListener('change',event=>{if (event.target.closest('.stock-custom-inputs,[data-fulfil-pick]')) sync();});
  if (schema.fields.some(f=>!f.hidden)) {
    const host=document.createElement('section');
    host.className='stock-custom-inputs';
    host.innerHTML='<h3>'+E(tr('الحقول المخصصة'))+'</h3>';
    form.querySelector('.form-error').before(host);
    const fill=(value=previous)=>{
      host.querySelector('.form-grid')?.remove();
      form.customValues=customInputs(ctx,host,schema.fields,'cf_',value,sources);
      form.customValues();
    };
    fill();
    if (schema.fields.some(f=>f.fieldtype==='Table' || isAttachment(f))) form.restoreCustom=prior=>{
      if (prior.dataset.customVersion!==form.dataset.customVersion) return;
      const meta=schema.fields.map(f=>({...f,fields:f.fields ?? []}));
      fill({customFields:prior.customValues(),customFieldMeta:meta});
    };
  }
  if (form.id==='event-form') mountCustomItem(form,form,0);
  queueMicrotask(()=>{if (form.isConnected) sync();});
}

export function mountCustomItem(form,card,index,{source,sourceIndex,values,previousIndex=index}={}) {
  if (!form.customConfig) return;
  const {schema,ctx,previous}=form.customConfig;
  standardInputs(form,card,form.customConfig,true,previousIndex);
  if (form.dataset.customFixedItems) {
    const item=itemControl(card,'item');
    if (item) item.disabled=true;
  }
  if (!schema.items?.length) return;
  const section=document.createElement('section');
  section.className='stock-custom-inputs stock-custom-item';
  section.dataset.customItem='';
  section.innerHTML='<h3>'+ctx.E(ctx.tr('حقول البند'))+'</h3>';
  const insert=card===form?form.querySelector('.form-error'):card.querySelector('[data-remove]');
  if (insert) insert.before(section);
  else card.append(section);
  const old=values?{customFields:values,customFieldMeta:schema.items}:customItemSource(previous,previousIndex);
  const copied=customItemSource(source,sourceIndex);
  section.valuesOf=customInputs(ctx,section,schema.items,'ci_'+index+'_',old,copied?[copied]:[],0,'items');
  card.customItemValues=()=>section.valuesOf(form.customValues?.());
  card.customItemValues();
}

// Read-only values may drive a visible condition, but are supplied by the
// server when saving. Never send a writable copy of a protected column.
function writableFields(schema,values) {
  const input={};
  for (const field of schema) {
    const key=field.fieldname;
    if (field.role_read_only || !Object.hasOwn(values,key)) continue;
    input[key]=field.fieldtype==='Table'?values[key].map(row=>writableFields(field.fields,row)):values[key];
  }
  return input;
}

export function readCustomFields(form) {
  if (!form.dataset.customVersion) return {};
  const {schema}=form.customConfig;
  const values=form.customValues?.() ?? {};
  const customFields=writableFields(schema.fields,values);
  if (schema.items?.length) {
    customFields.items=[...form.querySelectorAll('[data-custom-item]')].filter(el=>{
      const pick=el.closest('[data-fulfil-pick]')?.querySelector('[name^="pick_"]');
      return !pick || pick.checked;
    }).map(el=>writableFields(schema.items,el.valuesOf(values)));
  }
  return {customFieldVersion:Number(form.dataset.customVersion),customFields};
}

// Some editors build a full object from DOM properties, including disabled
// controls. Leave hidden values to the server's original document snapshot.
export function applyStandardFields(form,values) {
  if (!form.customConfig || !values) return values;
  const {schema,target}=form.customConfig;
  for (const item of [false,true]) {
    const hidden=(item?schema.itemStandard:schema.standard)?.filter(f=>f.role_hidden || f.hidden);
    if (!hidden?.length) continue;
    const columns=standardColumns(target,item),list=stockForms[target]?.itemField;
    const rows=item && Array.isArray(values[list])?values[list]:[values];
    for (const {fieldname} of hidden) {
      const key=columns[fieldname]?.key;
      if (key) for (const row of rows) if (row && typeof row==='object') delete row[key];
    }
  }
  return values;
}

export function standardText(ui,row,key,text,caption='',withLabel=true) {
  if (!text) return '';
  const {E}=controls(ui),spec=standardSnapshot(row,key);
  if (spec?.hidden) return '';
  const label=withLabel && (spec?.label || caption);
  const value=(label?E(label)+' · ':'')+E(text);
  return spec?.print_hide?'<span class="stock-custom-private">'+value+'</span>':value;
}
export function renderCustomFields(ui,row) {
  if (!row?.customFieldMeta?.length) return '';
  const ctx=controls(ui),{tr,E}=ctx;
  const formatted=(f,value)=>value==null || value===''?'':isAttachment(f)?attachmentLink(ctx,value):
    E(f.fieldtype==='Check'?(value?tr('نعم'):tr('لا')):value);
  const present=(f,v)=>f.fieldtype==='Table'?Array.isArray(v) && v.length>0:v!=null && v!=='';
  const label=f=>f.fieldname==='items'?tr('حقول البند'):f.label;
  const privateField=f=>f.print_hide || (f.fieldtype==='Table' && f.fields.every(privateField));
  const attr=f=>privateField(f)?' class="stock-custom-private"':'';
  function table(f,rows) {
    const columns=f.fields.filter(col=>rows.some(r=>present(col,r[col.fieldname])));
    if (!columns.length) return '';
    // A hierarchy of row summaries reflows on narrow screens and in print.
    // Only leaf tables need the full rectangular grid.
    if (columns.some(c=>c.fieldtype==='Table')) {
      const cards=rows.map((r,i)=>{
        const body=level(columns,r);
        return body?`<section class="stock-custom-branch"><h4>${E(label(f))} · ${i+1}</h4>${body}</section>`:'';
      }).join('');
      return cards?'<div class="stock-custom-tree">'+cards+'</div>':'';
    }
    const cells=rows.map((r,i)=>'<tr><td>'+(i+1)+'</td>'+columns.map(col=>
      '<td'+attr(col)+'>'+formatted(col,r[col.fieldname])+'</td>').join('')+'</tr>').join('');
    return '<div class="table-wrap"><table><thead><tr><th>#</th>'+columns.map(col=>
      '<th'+attr(col)+'>'+E(col.label)+'</th>').join('')+'</tr></thead><tbody>'+cells+'</tbody></table></div>';
  }
  function level(fields,data) {
    const values=fields.map(f=>{
      const value=data?.[f.fieldname];
      if (f.fieldtype==='Standard' || !present(f,value)) return '';
      const text=f.fieldtype==='Table'?table(f,value):formatted(f,value);
      return text?`<div${attr(f)}><dt>${E(label(f))}</dt><dd dir="auto">${text}</dd></div>`:'';
    }).join('');
    return values?'<dl class="stock-custom-detail">'+values+'</dl>':'';
  }
  return level(row.customFieldMeta,row.customFields);
}
