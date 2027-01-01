import { fiscalEnd, fiscalMonthEnd, fiscalStart, isShortYear, standardFiscalEnd } from '../../../../public/fiscal-year.js';
import { readDelimited } from '../banking/statement-import.js';
import { validDay } from '../banking/statements.js';

const columns=['code','name','startDate','endDate','isShortYear','disabled'];
const aliases=new Map([
  ...columns.map(key=>[key.toLowerCase(),key]),
  ['year','name'],['yearname','name'],['yearstartdate','startDate'],['yearenddate','endDate'],
  ['isshortlongyear','isShortYear'],['id','id'],['autocreated','autoCreated'],
]);
const limit=256*1024;
const batches=new WeakMap();
const canonical=s=>s.normalize('NFKC').toLowerCase();
const digits=s=>s.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15));

export function fiscalExport({csv},rows=[]) {
  return csv(rows.length?'fiscal-years':'fiscal-years-template',columns,rows.map(row=>[
    row.code,row.name,fiscalStart(row),fiscalEnd(row),Number(isShortYear(row)),Number(!!row.disabled),
  ]));
}

function flag(raw='') {
  const value=digits(raw).toLowerCase();
  if (['1','yes','true','نعم'].includes(value)) return true;
  if (['','0','no','false','لا'].includes(value)) return false;
}

function conflict(row,years,plans,tr) {
  if (years.some(y=>canonical(y.name)===canonical(row.name) || canonical(y.code)===canonical(row.code)))
    return tr('اسم السنة المالية أو رمزها مستخدم بالفعل.');
  if (years.some(y=>fiscalStart(y)<=row.endDate && fiscalEnd(y)>=row.startDate))
    return tr('تتداخل الفترة مع سنة مالية أخرى.');
  const from=row.startDate.slice(0,7),to=row.endDate.slice(0,7);
  const first=row.startDate===from+'-01',last=row.endDate===fiscalMonthEnd(to);
  // The ledger allocates budgets in whole months. Flag a split at either
  // boundary before posting the file for the server's final validation.
  for (const plan of plans) {
    if (plan.from>to || plan.to<from) continue;
    if (plan.kind==='annual-budget' ? plan.from<from || plan.to!==to || !first && plan.from===from || !last :
        row.disabled || plan.from>from || plan.to<to || !first && plan.from===from || !last && plan.to===to)
      return tr('لا يمكن تغيير حدود سنة مالية مستخدمة.');
  }
  return '';
}

export function previewFiscalYears(source,{state,tr=String}) {
  if (source.length>limit || new TextEncoder().encode(source).length>limit)
    throw Error(tr('ملف الاستيراد أكبر من 256 كيلوبايت.'));
  const invalid=()=>Error(tr('راجع أعمدة السنوات المالية وأدخل من سنة واحدة إلى 100 سنة.'));
  let data;
  try { data=readDelimited(source); } catch { throw invalid(); }
  const [header,...lines]=data;
  const keys=header.map(s=>aliases.get(canonical(s).replace(/[\s_/*-]/g,'')));
  if (!lines.length || lines.length>100 || keys.includes(undefined) || keys.length!==new Set(keys).size ||
      !['name','startDate','endDate'].every(key=>keys.includes(key))) throw invalid();
  const existing=(state.professional ?? []).filter(row=>!row.deleted);
  const years=existing.filter(row=>row.kind==='fiscal-year');
  const plans=existing.filter(row=>row.kind==='annual-budget' || row.kind==='budget-document' && row.status!=='cancelled');
  return lines.map((cells,index)=>{
    // ERPNext ID and Auto Created are metadata, never user-controlled flags.
    const raw=Object.fromEntries(keys.map((key,i)=>[key,cells[i] ?? '']));
    const startDate=digits(raw.startDate),endDate=digits(raw.endDate);
    const row={code:raw.code || 'FY-'+startDate,name:raw.name,startDate,endDate,
      isShortYear:flag(raw.isShortYear),disabled:flag(raw.disabled)};
    const number=index+2;
    let message;
    if (cells.length!==keys.length || !row.name || row.name.length>140 || row.code.length>50 ||
        !/^(?:[\p{L}\p{N}]\p{M}*|[_-])+$/u.test(row.code) || /^[=+@-]|[\p{Cc}\p{Cf}\uFFFD]/u.test(row.name) ||
        !validDay(startDate) || !validDay(endDate) || startDate>endDate ||
        row.isShortYear===undefined || row.disabled===undefined)
      message=tr('راجع تنسيق الصف {number} وقيمه وتكرار الرمز أو المرجع.',{number});
    else if (!row.isShortYear && standardFiscalEnd(startDate)!==endDate)
      message=tr('يجب أن تنتهي السنة العادية قبل الذكرى السنوية لبدايتها بيوم واحد.');
    else message=conflict(row,years,plans,tr);
    if (!message) years.push(row);
    return {row,message,number};
  });
}

export function fiscalImport({tr,E,dialog,formHTML,table,state,csv}) {
  const id='acc-fy-import';
  const body='<div class="field"><label for="fy-file">'+E(tr('ملف CSV بترميز UTF-8 حتى 100 صف و256 كيلوبايت'))+
    '</label><input type="file" id="fy-file" accept=".csv,.tsv,.txt"></div>'+
    '<div class="actions"><button type="button" class="btn small" data-fy-template>'+E(tr('تنزيل قالب CSV'))+'</button></div>'+
    '<div class="field"><label for="fy-source">'+E(tr('الصق البيانات'))+'</label>'+
    '<textarea id="fy-source" dir="ltr" rows="4" spellcheck="false" placeholder="'+columns.join(',')+'"></textarea>'+
    '<small>'+E(tr('اختر ملفًا أو الصق الجدول مع أسماء الأعمدة. استخدم التاريخ YYYY-MM-DD والقيم 1 أو 0.'))+'</small></div>'+
    '<div data-fy-preview aria-live="polite"></div>';
  dialog(tr('استيراد السنوات المالية'),tr('راجع المعاينة. عند تعذّر حفظ أي صف تُرفض الدفعة كاملة.'),formHTML(id,[],body));
  const form=document.getElementById(id),file=form.querySelector('#fy-file'),text=form.querySelector('#fy-source');
  const submit=form.querySelector('[type=submit]'),preview=form.querySelector('[data-fy-preview]');
  const error=form.querySelector('.form-error');
  form.querySelector('[data-fy-template]').onclick=()=>fiscalExport({csv});
  let selection=0;
  function reset() {
    batches.set(form,{tr});
    submit.disabled=true;
    error.textContent=preview.textContent='';
  }
  function review() {
    reset();
    if (!text.value.trim()) return;
    let entries;
    try { entries=previewFiscalYears(text.value,{state,tr}); }
    catch (err) { error.textContent=err.message; return; }
    const check=value=>value===undefined?'—':E(value?tr('نعم'):tr('لا'));
    preview.innerHTML=table(['#',tr('الرمز'),tr('الاسم'),tr('من تاريخ'),tr('إلى تاريخ'),
      tr('سنة قصيرة أو طويلة'),tr('معطّل'),tr('النتيجة')],entries.map(({number,row,message})=>[
        number,E(row.code),E(row.name),E(row.startDate),E(row.endDate),check(row.isShortYear),check(row.disabled),
        message?'<span class="bad">'+E(message)+'</span>':E(tr('جاهز')),
      ]),{compact:true});
    if (entries.some(entry=>entry.message)) return;
    batches.set(form,{tr,source:text.value,years:entries.map(entry=>entry.row)});
    submit.disabled=form.dataset.stale==='yes';
  }
  text.oninput=()=>{selection++;file.value='';review();};
  file.onchange=async()=>{
    const selected=file.files[0],token=++selection;
    reset();
    text.value='';
    if (!selected) return;
    if (selected.size>limit) { error.textContent=tr('ملف الاستيراد أكبر من 256 كيلوبايت.'); return; }
    try {
      const source=new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer());
      if (selection!==token || !form.isConnected) return;
      text.value=source;
      review();
    } catch {
      if (selection===token) error.textContent=tr('راجع ترميز الملف.');
    }
  };
  reset();
}

export function fiscalImportPayload(form) {
  const {tr=String,years,source}=batches.get(form) ?? {};
  if (!years?.length || source!==form.querySelector('#fy-source').value) throw Error(tr('راجع ملف الاستيراد أولًا.'));
  return ['accounting/professional',{kind:'fiscal-year',code:'import',version:0,values:{action:'import',years}}];
}
