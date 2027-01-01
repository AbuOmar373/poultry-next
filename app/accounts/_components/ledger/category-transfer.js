// Standard names and descriptions from ERPNext's accounts/financial_report_template/account_categories.json.
// The catalogue is a preview until the farm owner explicitly imports it.
import standard from './erp-account-categories.json' with {type:'json'};
import { accountGroups } from './account-scope.js';
import { readDelimited } from '../banking/statement-import.js';

const fields=['account_category_name','root_type','description'];
const imports=new WeakMap();
const root=value=>value?value[0].toUpperCase()+value.slice(1):'';
const normalize=value=>value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu,' ');
const nameKey=row=>normalize(row.account_category_name);
const error=tr=>Error(tr('راجع ملف تصنيفات الحسابات. يُسمح باستيراد 500 صف في المرة الواحدة.'));

export function categoryExport({csv},rows) {
  return csv('account-categories',fields,rows.map(row=>[row.name,root(row.group),row.description?.replace(/[\r\n]+/gu,' ') || '']));
}

export function categoryRows(source,tr=String) {
  let rows;
  try {
    const text=source.trim();
    if (text.startsWith('[')) rows=JSON.parse(text);
    else {
      const [header,...lines]=readDelimited(text);
      const keys=header.map(h=>normalize(h).replaceAll(' ','_'));
      if (!keys.includes(fields[0]) || keys.some(k=>!fields.includes(k) && k!=='id') ||
          new Set(keys).size!==keys.length) throw error(tr);
      rows=lines.map(line=>{
        if (line.length!==keys.length) throw error(tr);
        return Object.fromEntries(keys.map((key,i)=>[key,line[i]]).filter(([k])=>k!=='id'));
      });
    }
  } catch { throw error(tr); }
  if (!Array.isArray(rows) || !rows.length || rows.length>500) throw error(tr);
  return rows.map(row=>{
    if (!row || typeof row!=='object' || typeof row.account_category_name!=='string' ||
        Object.keys(row).some(k=>!fields.includes(k)) || fields.some(k=>row[k]!=null && typeof row[k]!=='string')) throw error(tr);
    const name=row.account_category_name.trim(),group=normalize(row.root_type || ''),description=(row.description || '').trim();
    if (!name || name.length>160 || description.length>2000 || /[\p{Cc}\p{Cf}\uFFFD]/u.test(name) ||
        group && !Object.hasOwn(accountGroups(String),group)) throw error(tr);
    return {account_category_name:name,root_type:root(group),description};
  });
}

export function categoryImport({state,E,tr,dialog,formHTML,table,csv}) {
  const id='acc-ac-import';
  const controls='<p>'+E(tr('يُضاف كل اسم جديد مرة واحدة دون تغيير تصنيفات المزرعة أو ربط الحسابات تلقائيًا.'))+'</p>'+
    '<div class="actions"><button type="button" class="btn small" data-standard>'+E(tr('تصنيفات ERPNext القياسية'))+
    '</button><button type="button" class="btn small" data-template>'+E(tr('تنزيل قالب CSV'))+'</button></div>'+
    '<label class="field">'+E(tr('استيراد ملف CSV أو JSON'))+
    '<input type="file" accept=".csv,.json,text/csv,application/json"></label><div role="status" data-preview></div>';
  dialog(tr('استيراد التصنيفات'),state.name,formHTML(id,[],controls));
  const form=document.getElementById(id),file=form.querySelector('input[type=file]');
  const preview=form.querySelector('[data-preview]'),submit=form.querySelector('[type=submit]');
  const groups=accountGroups(tr);
  submit.textContent=tr('استيراد');
  let revision=0;
  function show(rows) {
    const existing=new Set(state.professional.filter(r=>r.kind==='account-category' && !r.deleted).map(r=>normalize(r.name)));
    const values=rows.map(row=>{
      const key=nameKey(row),skip=existing.has(key);
      existing.add(key);
      return [E(row.account_category_name),E(groups[row.root_type.toLowerCase()] || tr('جميع الأنواع')),
        E(skip?tr('مكرر'):tr('جديد'))];
    });
    imports.set(form,rows);
    preview.innerHTML=table([tr('اسم التصنيف'),tr('النوع الجذري'),tr('الحالة')],values,{mobileLabels:true});
    submit.disabled=false;
  }
  form.querySelector('[data-template]').onclick=()=>csv('account-categories-template',fields,[]);
  form.querySelector('[data-standard]').onclick=()=>{revision++;file.value='';show(standard);};
  file.onchange=async()=>{
    const request=++revision,selected=file.files[0];
    imports.delete(form);
    submit.disabled=true;
    preview.textContent='';
    if (!selected) return;
    try {
      if (selected.size>256*1024) throw Error(tr('ملف الاستيراد أكبر من 256 كيلوبايت.'));
      const text=await selected.text();
      if (request===revision) show(categoryRows(text,tr));
    } catch (e) { if (request===revision) preview.textContent=e.message; }
  };
  show(standard);
}

export function categoryImportPayload(form) {
  const rows=imports.get(form);
  if (!rows) throw Error(form.querySelector('[data-preview]').textContent);
  return ['accounting/professional',{kind:'account-category',code:'import',version:0,values:{action:'import',rows}}];
}
