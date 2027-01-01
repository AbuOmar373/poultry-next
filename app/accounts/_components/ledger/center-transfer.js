import { abbreviation } from '../../../../public/company-settings.js';
import { latinDigits } from '../../../../public/digits.js';
import { nextFiscalDay } from '../../../../public/fiscal-year.js';
import { readDelimited, validReference } from '../banking/statement-import.js';
import { validDay } from '../banking/statements.js';

const fields=['ref','name','centerNumber','date','parentCenter','isGroup','disabled','company'];
const headers=new Map([
  ...fields.map(key=>[key.toLowerCase(),key]),
  ['id','id'],['costcentername','name'],['costcenternumber','centerNumber'],['parentcostcenter','parentCenter'],
  ['المرجع','ref'],['اسممركزالتكلفة','name'],['الاسم','name'],['رقممركزالتكلفة','centerNumber'],
  ['تاريخالحركة','date'],['المجموعةالرئيسية','parentCenter'],['مركزالتكلفةالرئيسي','parentCenter'],
  ['مجموعة','isGroup'],['معطل','disabled'],['معطّل','disabled'],['الشركة','company'],
]);
const limit=256*1024;
const previews=new WeakMap();
const key=text=>text.normalize('NFKC').toLowerCase().trim();
const safe=text=>!/^[=+@-]|[\p{Cc}\p{Cf}\uFFFD]/u.test(text);
const numbered=row=>row.centerNumber?row.centerNumber+' - '+row.name:row.name;

function companyOf(state={}) {
  const row=state.professional?.find(r=>r.kind==='company' && !r.deleted);
  const name=row?.name || state.name || '';
  return {name,abbr:row?.abbr || abbreviation(name)};
}

export function centerExport({csv,state},rows=[]) {
  const company=companyOf(state).name;
  return csv(rows.length?'cost-centers':'cost-centers-template',fields,
    rows.filter(r=>!r.mergedInto && !r.voided).map(r=>[r.ref,r.name,r.centerNumber ?? '',r.date,
      r.parentCenter ?? '',Number(!!r.isGroup),Number(!!r.disabled),company]));
}

function flag(value='') {
  const text=latinDigits(value).toLowerCase();
  if (['1','yes','true','نعم'].includes(text)) return true;
  if (['0','no','false','لا',''].includes(text)) return false;
}

function inputRows(source,tr) {
  if (source.length>limit || new TextEncoder().encode(source).length>limit)
    throw Error(tr('ملف الاستيراد أكبر من 256 كيلوبايت.'));
  const invalid=()=>Error(tr('راجع أعمدة مراكز التكلفة وأدخل من مركز واحد إلى 100 مركز.'));
  let data;
  try { data=readDelimited(source); } catch { throw invalid(); }
  const [header,...lines]=data;
  const keys=header.map(s=>headers.get(key(s).replace(/[\s_/*-]/g,'')));
  if (!lines.length || lines.length>100 || keys.includes(undefined) || !keys.includes('name') ||
      new Set(keys).size!==keys.length) throw invalid();
  return lines.map((cells,index)=>({
    raw:Object.fromEntries(keys.map((k,i)=>[k,cells[i] ?? ''])),
    malformed:cells.length!==keys.length,number:index+2,
  }));
}

// Do not use changing row numbers as permanent document references.
function generatedRef(number,name) {
  const label=(number || name).normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}_-]+/gu,'-');
  return 'CC-'+Array.from(label).slice(0,60).join('');
}

export function previewCenters(source,{state,tr=String,today}) {
  const company=companyOf(state);
  const companyNames=[company.name,company.abbr,company.abbr && company.name+' - '+company.abbr].filter(Boolean).map(key);
  const rootNames=new Set(companyNames);
  const first=state.closedThrough && state.closedThrough>=state.start ? nextFiscalDay(state.closedThrough) : state.start;
  const last=today?.() || '2099-12-31';
  const existing=(state.setup ?? []).filter(r=>r.type==='cost_center' && !r.voided && !r.mergedInto);
  const refs=new Set([...(state.events ?? []),...(state.setup ?? [])].map(r=>r.ref && key(r.ref)));
  const names=new Set(existing.filter(r=>!r.centerNumber).map(r=>key(r.name)));
  const numbers=new Set(existing.filter(r=>r.centerNumber).map(r=>key(r.centerNumber)));
  const aliases=new Map(),byRef=new Map();
  function labels(row) {
    return [row.name,numbered(row),company.abbr && numbered(row)+' - '+company.abbr,
      company.abbr && row.name+' - '+company.abbr].filter(Boolean);
  }
  function index(row,id) {
    byRef.set(key(row.ref),row);
    for (const name of [id,row.centerNumber,...labels(row)]) {
      if (!name) continue;
      const alias=key(name);
      // A bare number/name must not silently select the wrong parent.
      aliases.set(alias,aliases.has(alias) && aliases.get(alias)!==row?null:row);
    }
  }
  for (const row of existing) index(row);
  const entries=[],undated=new Set();
  for (const {raw,malformed,number} of inputRows(source,tr)) {
    const centerNumber=raw.centerNumber || '';
    const row={ref:raw.ref || generatedRef(centerNumber,raw.name),name:raw.name,centerNumber,
      date:latinDigits(raw.date || first),parentCenter:raw.parentCenter || '',isGroup:flag(raw.isGroup),disabled:flag(raw.disabled)};
    let message='';
    if (malformed || !validReference(row.ref) || !row.name || row.name.length>160 || !safe(row.name) ||
        centerNumber.length>50 || !safe(centerNumber) || !validDay(row.date) || row.date<first || row.date>last ||
        row.isGroup===undefined || row.disabled===undefined)
      message=tr('راجع تنسيق الصف {number} وقيمه وتكرار الرمز أو المرجع.',{number});
    else if (raw.company && !companyNames.includes(key(raw.company)) ||
        raw.id?.includes(' - ') && !labels(row).map(key).includes(key(raw.id)))
      message=tr('المركز يتبع شركة أخرى.');
    else if (!raw.ref && row.isGroup && !row.parentCenter && !row.disabled && key(row.name)===key(company.name)) {
      // ERPNext may export its physical root. The farm already supplies it.
      if (raw.id) rootNames.add(key(raw.id));
      if (centerNumber) rootNames.add(key(centerNumber));
      continue;
    } else if (refs.has(key(row.ref)) || (centerNumber?numbers.has(key(centerNumber)):names.has(key(row.name))))
      message=tr('تحقق من اسم المركز ورقمه ومرجعه وتأكد من عدم تكرارها.');
    if (!message) {
      refs.add(key(row.ref));
      if (!raw.date) undated.add(row);
      if (centerNumber) numbers.add(key(centerNumber));
      else names.add(key(row.name));
      index(row,raw.id);
    }
    entries.push({row,message,number});
  }
  if (!entries.length) throw Error(tr('راجع أعمدة مراكز التكلفة وأدخل من مركز واحد إلى 100 مركز.'));
  // Resolve the full batch first, so a parent can follow a child in a file.
  // Keep the original line number while sorting new records parent-first.
  const links=new Map(entries.map(entry=>[entry.row,entry]));
  const visiting=new Set(),ordered=new Set();
  function visit(entry) {
    if (ordered.has(entry)) return;
    const {row}=entry;
    visiting.add(entry);
    if (!entry.message && row.parentCenter) {
      const wanted=key(row.parentCenter);
      const parent=byRef.get(wanted) ?? aliases.get(wanted);
      if (rootNames.has(wanted) && !byRef.has(wanted) && !aliases.has(wanted)) row.parentCenter='';
      else if (!parent?.isGroup || (parent.disabled && !(row.disabled && links.has(parent))))
        entry.message=tr('اختر مجموعة رئيسية نشطة وسارية في تاريخ المركز.');
      else {
        const upstream=links.get(parent);
        if (visiting.has(upstream)) entry.message=tr('لا يمكن ربط المركز بنفسه أو بأحد فروعه.');
        else {
          if (upstream) visit(upstream);
          if (upstream?.message) entry.message=upstream.message;
          else if (parent.date>last || parent.date>row.date && !undated.has(row))
            entry.message=tr('اختر مجموعة رئيسية نشطة وسارية في تاريخ المركز.');
          else {
            // ERPNext exports omit dates. Use the first open day on
            // which the parent exists without moving an explicit date.
            if (parent.date>row.date) row.date=parent.date;
            row.parentCenter=parent.ref;
          }
        }
      }
    }
    visiting.delete(entry);
    ordered.add(entry);
  }
  for (const entry of entries) visit(entry);
  return [...ordered];
}

export function centerImport({tr,E,dialog,formHTML,table,state,csv,today}) {
  const id='acc-cc-import';
  const body='<div class="field"><label for="cc-file">'+E(tr('ملف CSV بترميز UTF-8 حتى 100 صف و256 كيلوبايت'))+
    '</label><input type="file" id="cc-file" accept=".csv,.tsv,.txt"></div>'+
    '<div class="actions"><button type="button" class="btn small" data-cc-template>'+E(tr('تنزيل قالب CSV'))+'</button></div>'+
    '<div class="field"><label for="cc-source">'+E(tr('الصق البيانات'))+'</label>'+
    '<textarea id="cc-source" dir="ltr" rows="4" spellcheck="false" placeholder="'+fields.join(',')+'"></textarea>'+
    '<small>'+E(tr('اختر ملفًا أو الصق الجدول مع عناوين الأعمدة. يمكن كتابة المجموعة الرئيسية بالمرجع أو الاسم أو الرقم.'))+'</small></div>'+
    '<div data-cc-preview aria-live="polite"></div>';
  dialog(tr('استيراد مراكز التكلفة'),tr('راجع المعاينة. عند تعذّر حفظ أي صف تُرفض الدفعة كاملة.'),formHTML(id,[],body));
  const form=document.getElementById(id),file=form.querySelector('#cc-file'),text=form.querySelector('#cc-source');
  const submit=form.querySelector('[type=submit]'),preview=form.querySelector('[data-cc-preview]');
  const error=form.querySelector('.form-error');
  form.querySelector('[data-cc-template]').onclick=()=>centerExport({csv,state});
  let selection=0;
  function reset() {
    previews.set(form,{tr});
    submit.disabled=true;
    error.textContent=preview.textContent='';
  }
  function review() {
    reset();
    if (!text.value.trim()) return;
    let entries;
    try { entries=previewCenters(text.value,{state,tr,today}); }
    catch (err) { error.textContent=err.message; return; }
    const check=value=>value===undefined?'—':E(value?tr('نعم'):tr('لا'));
    preview.innerHTML=table(['#',tr('المرجع'),tr('الاسم'),tr('رقم مركز التكلفة'),tr('المجموعة الرئيسية'),
      tr('تاريخ الحركة'),tr('مجموعة'),tr('معطّل'),tr('النتيجة')],entries.map(({number,row,message})=>[
        number,E(row.ref),E(row.name),E(row.centerNumber),E(row.parentCenter),E(row.date),check(row.isGroup),check(row.disabled),
        message?'<span class="bad">'+E(message)+'</span>':E(tr('جاهز')),
      ]),{compact:true});
    if (entries.some(entry=>entry.message)) return;
    previews.set(form,{tr,source:text.value,rows:entries.map(entry=>entry.row)});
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

export function centerImportPayload(form) {
  const {tr=String,rows,source}=previews.get(form) ?? {};
  if (!rows?.length || form.dataset.stale==='yes' || source!==form.querySelector('#cc-source').value) throw Error(tr('راجع ملف الاستيراد أولًا.'));
  return ['accounting/cost-center',{action:'import',rows}];
}
