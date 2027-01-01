import {attachmentField,customDefinition,customFlags,customTargets,customTypes,
  definitionLimit,fieldLimit,tableDepth} from '../../../public/stock-custom-fields.js';
import {customAccess,standardAccess} from '../../../public/stock-field-access.js';
import {stockChildName} from '../../../public/stock-form-catalog.js';
import {columnLimit,formSetters,importForm,itemDoctype,itemLimit} from '../../../public/stock-field-properties.js';
import {readStandardRows,standardEditor,standardTitles} from './standard-field-editor.js';
import {formTargets,bindFormTargets,targetLabels} from './form-targets.js';
import {stockControls} from './shared.js';

const types=tr=>({
  Data:tr('نص قصير'),'Small Text':tr('نص متعدد الأسطر'),Text:tr('نص'),Check:tr('مربع اختيار'),
  Select:tr('قائمة اختيار'),Date:tr('التاريخ'),Time:tr('الوقت'),Int:tr('عدد صحيح'),Float:tr('عدد عشري'),
  Currency:tr('مبلغ'),Percent:tr('نسبة مئوية'),Table:tr('جدول فرعي'),
  Attach:tr('مرفق'),'Attach Image':tr('مرفق صورة'),
});
const grants=tr=>({write:tr('قراءة وتعديل'),read:tr('للقراءة فقط'),none:tr('للمالك فقط')});
const flags=tr=>({
  reqd:tr('إلزامي'),read_only:tr('للقراءة فقط'),print_hide:tr('إخفاء عند الطباعة'),
  no_copy:tr('منع النسخ'),hidden:tr('مخفي'),
});
export {mountCustomFields,mountCustomItem,readCustomFields,renderCustomFields,standardLabel,standardText,applyStandardFields} from './custom-inputs.js';

const edit='stock-custom-edit';
function readRows(host) {
  return [...host.children].map(row=>{
    const values=Object.fromEntries([...row.querySelectorAll('[data-key]')].filter(el=>el.closest('[data-custom-row]')===row)
      .map(el=>[el.dataset.key,el.type==='checkbox'?Number(el.checked):el.value]));
    if (!values.accountant_access) delete values.accountant_access;
    values.permlevel=Number(values.permlevel || 0);
    if (attachmentField(values)) delete values.default;
    if (values.fieldtype==='Table') {
      values.fields=readRows(row.querySelector('[data-child-columns]'));
      delete values.default;
    } else if (values.fieldtype!=='Select') delete values.options;
    return values;
  });
}
function readForm(form,target) {
  return {fields:readRows(form.querySelector('[data-custom-rows]')),items:readRows(form.querySelector('[data-item-rows]')),
    ...readStandardRows(form,target)};
}
const tree=(rows,scope,parent='write')=>rows.flatMap(f=>{
  const access=customAccess(f,'accountant',parent);
  return [[scope,f,access],...(f.fieldtype==='Table'?tree(f.fields,scope+' / '+f.label,access):[])];
});
const count=schema=>tree(schema.fields,'').length+tree(schema.items ?? [],'').length+
  (schema.standard?.length ?? 0)+(schema.itemStandard?.length ?? 0);

export function createStockCustomFields(ui) {
  const {model,permissions:{owner,finance},i18n:{tr},format:{E,F},widgets:{header,panel,table,btn},
    fields:{dialog:open,formHTML,field,tf,sf}}=ui;
  const {attrs}=stockControls(ui);
  const title=()=>tr('تخصيص النماذج');
  const defs=target=>customDefinition(model.state,target);
  function render(view,params) {
    if (!finance()) return '';
    const target=Object.hasOwn(customTargets,params.get('type'))?params.get('type'):'stock-sales-order';
    const definition=defs(target);
    const labels=standardTitles(tr);
    const fields=[...tree(definition.fields,tr('رأس المستند')),
      ...tree(definition.items ?? [],tr('البنود')),
      ...(definition.standard ?? []).map(f=>[tr('رأس المستند'),f,standardAccess(f,'accountant')]),
      ...(definition.itemStandard ?? []).map(f=>[tr('البنود'),f,standardAccess(f,'accountant')])];
    const counts=new Map((model.state.stockRecords ?? []).filter(r=>r.kind==='stock-custom-fields').map(r=>[r.code,count(r)]));
    const tabs=formTargets(ui,{target,counts});
    queueMicrotask(()=>bindFormTargets(document.querySelector('.stock-workspace [data-stock-targets]'),ui));
    const summary=fields.length?table([tr('الموضع'),tr('الاسم'),tr('اسم الحقل'),tr('النوع'),tr('القيمة الافتراضية'),tr('صلاحية المحاسب'),tr('الخصائص')],
      fields.map(([scope,f,access])=>[E(scope),E(f.label || labels[f.fieldname] || f.fieldname),'<bdi>'+E(f.fieldname)+'</bdi>',
        E(types(tr)[f.fieldtype] ?? tr('الحقل القياسي')),E(f.default ?? ''),
        access?E(grants(tr)[access]+' · '+F(f.permlevel ?? 0)):'—',
        E(customFlags.filter(key=>f[key]).map(key=>flags(tr)[key]).join(' · ') || '—')]),{mobileLabels:true}):
      '<p class="caption">'+E(tr('لا توجد حقول مخصصة لهذا النموذج.'))+'</p>';
    return header(title(),tr('تنتقل القيم بين المستندات المرتبطة عند تطابق اسم الحقل ونوعه. تبقى المستندات السابقة بتسمياتها الأصلية.'))+
      tabs+panel(targetLabels(tr)[target],customTargets[target],summary,owner()?btn(tr('تعديل الحقول'),edit,target,'primary','edit'):'');
  }

  function dialog(name,target) {
    if (!owner() || name!==edit || !Object.hasOwn(customTargets,target)) return;
    const schema=defs(target);
    const child=stockChildName(target);
    const body=`<h3>${E(tr('الحقول القياسية'))}</h3><div data-standard-rows></div>
      <button type="button" class="btn small" data-add-standard>${E(tr('تخصيص حقل قياسي'))}</button>
      <p class="caption">${E(tr('يمكن إضافة جداول متداخلة في الرأس والبنود حتى أربعة مستويات. لكل صف قيمه وشروطه الخاصة.'))}</p>
      <p class="caption">${E(tr('تلقائيًا، يسمح المستوى صفر للمحاسب بالتعديل وتقتصر المستويات الأعلى على المالك. لا تتجاوز صلاحيات الأعمدة صلاحية الجدول.'))}</p>
      <h3>${E(tr('رأس المستند'))}</h3><div data-custom-rows></div><button type="button" class="btn small" data-custom-add>${E(tr('إضافة حقل'))}</button>
      <section ${child?'':'hidden'}><h3>${E(tr('حقول البند'))} · <bdi>${E(child)}</bdi></h3><div data-item-rows></div>
      <button type="button" class="btn small" data-add-item-field>${E(tr('إضافة حقل للبند'))}</button></section>
      <details class="stock-custom-json"><summary>${E(tr('استيراد وتصدير حقول Frappe'))}</summary>
      <p class="caption">${E(tr('تستبدل المعاينة الحقول في المحرر فقط. راجعها قبل الحفظ.'))}</p>
      <textarea dir="ltr" rows="6" data-custom-json aria-label="JSON" maxlength="1048576"></textarea>
      <div class="actions"><button type="button" class="btn small" data-custom-export>${E(tr('عرض JSON'))}</button>
      <button type="button" class="btn small" data-custom-properties>Property Setter</button>
      <button type="button" class="btn small" data-custom-import>${E(tr('معاينة الاستيراد'))}</button></div></details>`;
    open(title(),targetLabels(tr)[target],formHTML(name,[],body,attrs(schema)));
    const form=document.getElementById(name),host=form.querySelector('[data-custom-rows]');
    const add=form.querySelector('[data-custom-add]'),json=form.querySelector('[data-custom-json]');
    const error=form.querySelector('.form-error');
    const setupStandard=standardEditor(ui,form,target,flags(tr));
    function editor(container,button,prefix,limit,depth=0) {
      let serial=0;
      const allowTable=depth<tableDepth;
      const update=()=>{button.disabled=container.childElementCount>=limit;};
      const choices=customTypes.filter(type=>allowTable || type!=='Table');
      function append(f={},expanded=false) {
        const id=prefix+serial+++'_';
        const row=document.createElement('details');
        row.open=expanded;
        row.dataset.customRow='';
        row.dataset.depth=String(depth);
        const text=(key,label,limit=140,required=false)=>field({...tf(id+key,label,f[key] ?? '',required),maxLength:limit});
        const condition=(key,label)=>text(key,label,250);
        const buttons=['up','down','remove'].map((op,index)=>`<button type="button" class="btn small ${op==='remove'?'danger':''}"
          data-custom-${op}>${E([tr('لأعلى'),tr('لأسفل'),tr('حذف')][index])}</button>`).join('');
        row.innerHTML=`<summary></summary><div class="form-grid">
          ${text('label',tr('الاسم'),100,true)}${text('fieldname',tr('اسم الحقل'),63,true)}
          ${field(sf(id+'fieldtype',tr('النوع'),choices.map(t=>[t,types(tr)[t]]),f.fieldtype ?? 'Data'))}
          ${text('default',tr('القيمة الافتراضية'),2000)}
          ${field({...tf(id+'options',tr('الخيارات، كل خيار في سطر'),f.options ?? '',false),type:'textarea',full:true,maxLength:3000})}
          ${text('description',tr('وصف الحقل'),300)}
          ${field({name:id+'permlevel',type:'number',label:tr('مستوى الصلاحية'),value:f.permlevel ?? 0,step:1,min:0,max:2147483647,required:false})}
          ${field({...sf(id+'accountant_access',tr('صلاحية المحاسب'),Object.entries(grants(tr)),f.accountant_access ?? '',false),
            emptyLabel:tr('تلقائي حسب مستوى الصلاحية')})}
          <div class="stock-custom-flags full">${customFlags.map(key=>`<label class="stock-custom-toggle"><input type="checkbox"
            name="${id+key}" ${[1,true,'1'].includes(f[key])?'checked':''}>${E(flags(tr)[key])}</label>`).join('')}</div>
          <p class="caption full">${E(tr('استخدم اسم حقل سابق أو مقارنة مثل'))} <bdi dir="ltr">eval:doc.custom_grade == "A"</bdi></p>
          ${depth || container.hasAttribute('data-item-rows')?`<p class="caption full">${E(tr('للرجوع إلى حقل في الصف الأب استخدم'))} <bdi dir="ltr">eval:parent.custom_grade == "A"</bdi></p>`:''}
          ${condition('depends_on',tr('شرط الظهور'))}${condition('mandatory_depends_on',tr('شرط الإلزام'))}
          ${condition('read_only_depends_on',tr('شرط القراءة فقط'))}
          </div>${allowTable?`<fieldset data-child-editor hidden disabled><legend>${E(tr('مستوى الجدول'))} ${F(depth+1)}</legend><div data-child-columns></div>
            <button class="btn small" type="button" data-add-column>${E(tr('إضافة عمود'))}</button></fieldset>`:''}
          <div class="actions">${buttons}</div>`;
        for (const input of row.querySelectorAll('[name]')) {
          input.dataset.key=input.name.slice(id.length);
          if (input.dataset.key==='fieldname') {
            input.placeholder='custom_grade';
            input.dir='ltr';
          }
          input.addEventListener('invalid',()=>{
            for (let node=row; node; node=node.parentElement?.closest('[data-custom-row]')) node.open=true;
          });
        }
        const control=key=>row.querySelector('[data-key="'+key+'"]');
        function refresh() {
          const type=control('fieldtype').value;
          row.querySelector('summary').textContent=(control('label').value || tr('حقل جديد'))+' · '+types(tr)[type];
          const options=control('options').closest('.field');
          options.hidden=type!=='Select' && type!=='Table';
          options.querySelector('label').textContent=type==='Table'?tr('اسم نوع الجدول الفرعي'):tr('الخيارات، كل خيار في سطر');
          control('default').closest('.field').hidden=type==='Table' || attachmentField({fieldtype:type});
          if (allowTable) {
            const child=row.querySelector('[data-child-editor]');
            child.hidden=type!=='Table';
            child.disabled=child.hidden;
          }
        }
        row.addEventListener('input',event=>{if (event.target.closest('[data-custom-row]')===row) refresh();});
        row.querySelector('[data-custom-up]').onclick=()=>row.previousElementSibling?.before(row);
        row.querySelector('[data-custom-down]').onclick=()=>row.nextElementSibling?.after(row);
        row.querySelector('[data-custom-remove]').onclick=()=>{row.remove();update();};
        container.append(row);
        if (allowTable) editor(row.querySelector('[data-child-columns]'),row.querySelector('[data-add-column]'),id+'col_',columnLimit,depth+1)(f.fields ?? []);
        refresh();
        update();
      }
      button.onclick=()=>{
        if (form.querySelectorAll('[data-custom-row]').length>=definitionLimit) {
          error.textContent=tr('بلغ النموذج الحد الأقصى للحقول والأعمدة المخصصة.');
          return;
        }
        error.textContent='';
        append({},true);
        container.lastElementChild.querySelector('input').focus();
      };
      return rows=>{
        container.replaceChildren();
        serial=0;
        for (const row of rows) append(row);
        update();
      };
    }
    const setupHeader=editor(host,add,'def_',fieldLimit);
    const setupItems=editor(form.querySelector('[data-item-rows]'),form.querySelector('[data-add-item-field]'),'def_item_',itemLimit);
    function fill(schema) {
      setupStandard(schema);
      setupHeader(schema.fields);
      setupItems(schema.items ?? []);
    }
    fill(schema);
    form.querySelector('[data-custom-export]').onclick=()=>{
      const data=readForm(form,target);
      const rows=[...data.fields.map(f=>({doctype:'Custom Field',dt:customTargets[target],...f})),
        ...data.items.map(f=>({doctype:'Custom Field',dt:itemDoctype(target),...f}))];
      if (data.standard.length || data.itemStandard.length)
        rows.push(...formSetters(target,{standard:data.standard,itemStandard:data.itemStandard}));
      json.value=JSON.stringify(rows,null,2);
      json.select();
    };
    form.querySelector('[data-custom-properties]').onclick=()=>{
      json.value=JSON.stringify(formSetters(target,readForm(form,target)),null,2);
      json.select();
    };
    form.querySelector('[data-custom-import]').onclick=()=>{
      try {
        const raw=JSON.parse(json.value);
        const rows=importForm(target,raw,readForm(form,target));
        if (!rows) throw Error();
        fill(rows);
        error.textContent='';
      } catch {
        error.textContent=tr('راجع صيغة JSON ونوع المستند وأنواع الحقول.');
      }
    };
    form.restoreDefinitions=old=>{
      fill(readForm(old,target));
      // Names change when fields move. Skip the generic control restore.
      for (const input of old.querySelectorAll('[data-key],[data-standard]')) input.removeAttribute('name');
      json.value=old.querySelector('[data-custom-json]').value;
    };
  }
  function submit(form) {
    if (!owner() || form.dataset.stale) return;
    return ui.stock.save({kind:'stock-custom-fields',code:form.dataset.original,version:Number(form.dataset.version),
      values:readForm(form,form.dataset.original)});
  }
  return {render,dialog,submit,action:(name,target)=>ui.dialogs.openDialog(name,target)};
}
