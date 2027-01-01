import { postingCenter, centerLabel as label } from '../../../../public/center-options.js';
import { shareDocument } from './share-document.js';
import { baseCurrency, currencyPrecision, currencyStep } from '../../../../public/base-currency.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { matchesSearch } from '../../../../public/search-text.js';
import { allocationPercent, allocationStatus, allocationWindow } from '../../../../public/allocation-rules.js';
import { allocationAmounts } from '../../../../public/center-allocation.js';

const kind='allocation',section='cost-center-allocation',full=100_000_000;
const company=state=>state.professional?.find(r=>r.kind==='company')?.name || state.name;
const documents=state=>(state.professional ?? []).filter(r=>r.kind===kind && !r.deleted);
const centers=state=>(state.setup ?? []).filter(postingCenter);
const decimal=n=>String(n/1_000_000);
const normalize=value=>value.replace(/^\./,'0.').replace(/\.$/,'');
const statuses=tr=>({draft:tr('مسودة'),submitted:tr('معتمد'),effective:tr('ساري'),scheduled:tr('مجدول'),
  expired:tr('منتهي'),cancelled:tr('ملغى')});

function register(ctx) {
  const {state,params:p,month,today}=ctx;
  const day=today();
  const asOf=p.get('ccDate') || (day.startsWith(month)?day:new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10));
  const docs=documents(state);
  const names=new Map((state.setup ?? []).filter(c=>c.type==='cost_center' && !c.voided && !c.isGroup)
    .map(c=>[c.ref,label(c)]));
  const name=ref=>names.get(ref) || ref;
  const status=p.get('ccStatus'),source=p.get('ccSource'),target=p.get('ccTarget');
  const rows=[];
  for (const doc of docs) {
    if (source && doc.source!==source || target && !doc.targets.some(t=>t.center===target)) continue;
    if (!matchesSearch(p.get('ccTerm'),doc.code,doc.name,doc.amendedFrom,name(doc.source),...doc.targets.map(t=>name(t.center)))) continue;
    const stage=allocationStatus(doc);
    const {until,next}=allocationWindow(state.professional,doc);
    const phase=stage!=='submitted'?stage:doc.from>asOf?'scheduled':until && until<asOf?'expired':'effective';
    if (status && phase!==status && stage!==status) continue;
    rows.push({doc,stage,phase,until,next});
  }
  rows.sort((a,b)=>(b.doc.createdAt || '').localeCompare(a.doc.createdAt || '') ||
    b.doc.from.localeCompare(a.doc.from) || b.doc.code.localeCompare(a.doc.code));
  return {asOf,docs,name,rows};
}

function filters({params:p,tr,E,link},{asOf,docs,name}) {
  const options=refs=>[...new Set(refs)].sort().map(ref=>[ref,name(ref)]);
  const list=(key,title,entries)=>'<label>'+E(title)+'<select name="'+key+'"><option value="">'+E(tr('الكل'))+'</option>'+
    entries.map(([value,text])=>'<option value="'+E(value)+'"'+(p.get(key)===value?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  return '<form id="acc-cca-filters" class="stax-filters cca-filters"><label>'+E(tr('بحث'))+
    '<input type="search" name="ccTerm" maxlength="160" value="'+E(p.get('ccTerm'))+'" placeholder="'+E(tr('الرمز أو الاسم أو المركز'))+'"></label>'+
    list('ccStatus',tr('الحالة'),Object.entries(statuses(tr)))+
    list('ccSource',tr('مركز التكلفة الرئيسي'),options(docs.map(d=>d.source)))+
    list('ccTarget',tr('المركز المستفيد'),options(docs.flatMap(d=>d.targets.map(t=>t.center))))+
    '<label>'+E(tr('السريان في'))+'<input type="date" name="ccDate" value="'+E(asOf)+'"></label>'+
    '<div class="actions"><button class="btn small" type="submit">'+E(tr('تطبيق'))+'</button>'+
    link('budget',tr('مسح الفلاتر'),{section},'btn small ghost')+'</div></form>';
}

function card({state,tr,E,btn,link},{doc,stage,phase,next,until},{name,docs}) {
  const action=(op,text,cls='small')=>btn(text,'acc-cca-'+op,doc.code,cls);
  const child=docs.find(d=>d.amendedFrom===doc.code);
  const related=(title,code)=>'<small>'+E(title)+' '+link('budget',code,{section,ccTerm:code})+'</small>';
  const tools=[action('copy',tr('نسخ')),action('rename',tr('إعادة تسمية')),action('share',tr('مشاركة')),action('print',tr('طباعة'))];
  if (stage==='draft') {
    tools.unshift(action('edit',tr('تعديل المسودة'),'small primary'));
    tools.push(action('delete',tr('حذف المسودة'),'small ghost cca-danger'));
  } else if (stage==='submitted') tools.push(action('cancel',tr('إلغاء التوزيع'),'small ghost cca-danger'));
  else if (!child) tools.unshift(action('amend',tr('تعديل التوزيع الملغى')));
  const badge=phase==='effective'?'':phase==='scheduled'||phase==='draft'?'default':'disabled';
  const subtitle=doc.name?'<small>'+E(name(doc.source))+'</small>':'';
  return '<article class="panel stax-card cca-card" data-cca="'+E(doc.code)+'" data-status="'+phase+'">'+
    '<header><div><h3>'+E(doc.name || name(doc.source))+'</h3>'+subtitle+'<small><bdi>'+E(doc.code)+'</bdi> · '+E(company(state))+'</small></div>'+
    '<span class="stax-badge '+badge+'">'+E(statuses(tr)[phase])+'</span></header>'+
    '<p class="cca-valid">'+E(tr('يسري من'))+' <bdi>'+E(doc.from)+'</bdi>'+
    (stage!=='cancelled' && until?' · '+E(tr('حتى'))+' <bdi>'+E(until)+'</bdi>':'')+'</p>'+
    (stage!=='cancelled' && next?related(tr('التوزيع التالي'),next.code):'')+
    (doc.amendedFrom?related(tr('تعديل للتوزيع'),doc.amendedFrom):'')+
    (child?related(tr('النسخة اللاحقة'),child.code):'')+
    '<ol>'+doc.targets.map((t,i)=>'<li><span class="stax-index">'+(i+1)+'</span>'+
      link('general-ledger',name(t.center),{center:t.center})+'<progress aria-label="'+E(name(t.center))+'" max="100" value="'+
      E(allocationPercent(t))+'"></progress><bdi>'+E(allocationPercent(t))+'%</bdi></li>').join('')+
    '</ol><div class="actions">'+tools.join('')+'</div></article>';
}

export function render(ctx) {
  const {state,tr,E,btn,panel,link,I}=ctx;
  const data=register(ctx);
  const enough=centers(state).length>=2;
  const tools=(enough?btn(tr('إضافة توزيع'),'acc-pbudget-allocation','','primary','plus'):'')+
    (data.rows.length?btn(tr('تصدير التوزيعات'),'acc-cca-export','','small','download'):'')+
    link('cost-centers',tr('مراكز التكلفة'),{},'btn '+(enough?'small':'primary'));
  const top=panel(tr('توزيعات مراكز التكلفة')+' · '+data.rows.length,company(state)+' · '+data.asOf,
    data.docs.length?filters(ctx,data):'',tools);
  const empty='<div class="panel stax-start"><span>'+I('calculator')+'</span><div><h3>'+E(tr('توزيع مركز التكلفة'))+'</h3><p>'+
    E(enough?tr('حدّد المركز الرئيسي وتاريخ السريان، ثم وزّع المبلغ على المراكز المستفيدة بنسب مجموعها 100٪.'):
      tr('أضف مركزَي تكلفة فرعيين نشطين على الأقل لبدء التوزيع.'))+'</p></div></div>';
  return '<div class="stax-desk cca-desk">'+top+(!data.docs.length?empty:!data.rows.length?
    '<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<div class="stax-cards">'+data.rows.map(row=>card(ctx,row,data)).join('')+'</div>')+'</div>';
}

function exportRules(ctx) {
  const {csv,state,tr}=ctx;
  const {rows,name}=register(ctx);
  const columns=[tr('الرمز'),tr('الاسم'),tr('الشركة'),tr('الحالة'),tr('مركز التكلفة الرئيسي'),tr('يسري من'),tr('حتى'),
    tr('المركز المستفيد'),tr('النسبة المئوية'),tr('تعديل للتوزيع')];
  return csv('cost-center-allocations',columns,rows.flatMap(({doc,phase,until})=>doc.targets.map(t=>[
    doc.code,doc.name || '',company(state),statuses(tr)[phase],name(doc.source),doc.from,phase==='cancelled'?'':until,
    name(t.center),allocationPercent(t),doc.amendedFrom || '',
  ])));
}

function editor(ctx,doc={}) {
  const {tr,E,state,field,tf,sf,nf,df,defaultDate,dialog,I}=ctx;
  const live=documents(state).filter(r=>r.code!==doc.code && allocationStatus(r)==='submitted');
  const children=new Set(live.flatMap(r=>r.targets.map(t=>t.center)));
  const items=centers(state);
  const sources=items.filter(c=>!children.has(c.ref) || c.ref===doc.source);
  const source=doc.source || sources[0]?.ref || '';
  const top=field({...tf('company',tr('الشركة'),company(state),false),readOnly:true})+
    field({...tf('code',tr('الرمز'),doc.code,false,doc.code?'':tr('اتركه فارغًا للترقيم التلقائي.')),readOnly:!!doc.code,maxLength:50})+
    field(sf('source',tr('مركز التكلفة الرئيسي'),sources.map(c=>[c.ref,label(c)]),source))+
    field({...df('from',tr('يسري من'),doc.from || defaultDate(kind)),min:state.start})+
    field(tf('name',tr('الاسم'),doc.name,false))+
    field({...nf('preview',tr('مبلغ المعاينة')+' · '+baseCurrency(state),'1000',currencyStep(state),0),required:false});
  const button=(op,text)=>'<button type="button" class="btn small" data-cca-op="'+op+'">'+E(text)+'</button>';
  const title=doc.code?tr('تعديل المسودة')+' · '+doc.code:tr('إضافة توزيع');
  dialog(title,company(state),'<form id="acc-pbudget-allocation" class="stax-form cca-editor" data-code="'+
    E(doc.code || '')+'" data-version="'+(doc.version || 0)+'"><div class="form-grid">'+top+'</div>'+
    '<p class="callout" role="status" data-cca-warning hidden></p>'+
    '<div class="cca-head"><h3>'+E(tr('نسب التوزيع'))+'</h3><div class="actions">'+
    button('add',tr('إضافة مركز'))+button('equal',tr('التوزيع بالتساوي'))+button('balance',tr('إكمال النسبة المتبقية'))+'</div></div>'+
    '<div data-cca-lines></div><div class="cca-total" data-cca-total role="status"></div>'+
    '<p class="caption">'+E(tr('المعاينة توضح نصيب كل مركز من مبلغ واحد دون إنشاء قيد.'))+'</p>'+
    '<div class="form-error" role="alert"></div><div class="form-foot">'+
    '<button type="submit" class="btn primary">'+I('check')+E(tr('حفظ واعتماد'))+'</button>'+
    '<button type="button" class="btn" data-save-draft>'+E(tr('حفظ كمسودة'))+'</button>'+
    '<button type="button" class="btn ghost" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
  const form=document.getElementById('acc-pbudget-allocation');
  bindEditor(ctx,form,doc,items,live);
}

function bindEditor({tr,E,I,M,state,field,sf,nf},form,doc,items,live) {
  const f=form.elements;
  const list=form.querySelector('[data-cca-lines]');
  const total=form.querySelector('[data-cca-total]');
  const warning=form.querySelector('[data-cca-warning]');
  const byRef=new Map(items.map(c=>[c.ref,c]));
  const otherSources=new Set(live.map(r=>r.source));
  const available=()=>items.filter(c=>c.ref!==f.source.value && !otherSources.has(c.ref) && c.date<=f.from.value);
  const lines=()=>[...list.querySelectorAll('[data-cca-row]')];
  const read=()=>lines().map((_,i)=>({center:f['target'+(i+1)].value,percent:normalize(f['percent'+(i+1)].value)}));
  const initial=()=>{
    const choices=available();
    return choices.length?choices.slice(0,choices.length>3?1:choices.length).map(c=>({center:c.ref,percent:''})):[{}];
  };
  function draw(rows) {
    const action=(op,text,icon,disabled=false)=>'<button type="button" class="btn ghost small" data-cca-op="'+op+
      '" aria-label="'+E(text)+'" title="'+E(text)+'"'+(disabled?' disabled':'')+'>'+icon+'</button>';
    const options=items.filter(c=>!otherSources.has(c.ref) || rows.some(row=>row.center===c.ref)).map(c=>[c.ref,label(c)]);
    list.innerHTML=rows.map(({center,percent},i)=>{
      const n=i+1;
      return '<div class="cca-row" data-cca-row><span class="stax-index">'+n+'</span>'+
        field(sf('target'+n,tr('المركز المستفيد'),options,center))+
        field({...nf('percent'+n,tr('النسبة المئوية')+' (%)',percent || '','0.000001','0.000001'),max:100})+
        '<div class="cca-amount"><small>'+E(tr('المعاينة'))+'</small><output></output></div>'+
        '<div class="actions">'+action('up',tr('نقل لأعلى'),'↑',!i)+action('down',tr('نقل لأسفل'),'↓',n===rows.length)+
        action('remove',tr('حذف'),I('trash'),rows.length===1)+'</div></div>';
    }).join('');
    refresh();
  }
  const unavailable=tr('اختر مركز تكلفة متاحًا في تاريخ السريان.');
  const duplicate=tr('اختر مركزًا مستفيدًا مختلفًا لكل سطر.');
  const invalid=tr('يجب أن يكون مجموع نسب التوزيع 100٪.');
  const conflict=tr('يوجد توزيع معتمد لهذا المركز في تاريخ السريان نفسه.');
  function refresh() {
    const source=f.source.value,from=f.from.value;
    const overlap=live.find(r=>r.source===source && r.from===from);
    const {until,next}=allocationWindow(state.professional,{source,from,code:doc.code});
    const stale=source && (!byRef.has(source) || byRef.get(source).date>from);
    f.source.setCustomValidity(stale?unavailable:'');
    f.from.setCustomValidity(overlap?conflict:'');
    const messages=[stale?unavailable:'',overlap?conflict:''];
    if (source && from && next) messages.push(tr('يسري التوزيع حتى')+' '+until+' · '+tr('التوزيع التالي')+' '+next.code+' · '+next.from);
    const rows=read(),selected=new Set(rows.map(r=>r.center));
    const choices=new Set(available().map(c=>c.ref));
    const weights=rows.map(row=>({ppm:minorUnits(row.percent,6)}));
    const sum=weights.reduce((total,t)=>total+(t.ppm || 0),0);
    const balanced=sum===full && weights.every(t=>t.ppm>0);
    const amount=minorUnits(normalize(f.preview.value || '0'),currencyPrecision(state));
    const parts=balanced && amount!==null ? allocationAmounts(amount,weights) : [];
    const seen=new Set();
    lines().forEach((row,i)=>{
      const select=f['target'+(i+1)];
      const ref=select.value;
      const error=!ref?'':seen.has(ref)?duplicate:!choices.has(ref)?unavailable:'';
      if (error) messages.push(error);
      select.setCustomValidity(error);
      seen.add(ref);
      for (const option of select.options) {
        const disabled=!!option.value && option.value!==ref && (selected.has(option.value) || !choices.has(option.value));
        if (option.disabled!==disabled) option.disabled=disabled;
      }
      f['percent'+(i+1)].setCustomValidity(!balanced && rows.length===i+1?invalid:'');
      row.querySelector('output').innerHTML=M(parts[i]);
    });
    warning.textContent=[...new Set(messages.filter(Boolean))].join(' · ');
    warning.hidden=!warning.textContent;
    total.innerHTML='<strong>'+E(tr('مجموع النسب'))+' <bdi>'+decimal(sum)+'% / 100%</bdi></strong>'+
      (balanced?M(amount):'<span>'+E(sum>full?tr('الزيادة'):tr('المتبقي'))+' <bdi>'+decimal(Math.abs(full-sum))+'%</bdi></span>');
    total.classList.toggle('bad',!balanced);
    form.querySelector('[data-cca-op=add]').disabled=![...choices].some(code=>!selected.has(code));
    const previous=sum-(weights.at(-1).ppm || 0);
    form.querySelector('[data-cca-op=balance]').disabled=balanced || previous>=full || weights.slice(0,-1).some(t=>!t.ppm);
  }
  function sync(event) {
    if (['source','from'].includes(event.target.name) && read().every(row=>!row.percent)) draw(initial());
    else refresh();
  }
  form.addEventListener('input',sync);
  form.addEventListener('change',sync);
  form.addEventListener('draft-restored',refresh);
  form.addEventListener('click',e=>{
    const button=e.target.closest('[data-cca-op]');
    if (!button) return;
    const op=button.dataset.ccaOp,rows=read();
    let focus=0;
    if (op==='add') {
      const next=available().find(c=>!rows.some(row=>row.center===c.ref));
      if (!next) return;
      focus=rows.length;
      rows.push({center:next.ref});
    } else if (op==='equal') {
      let left=full;
      rows.forEach((r,i)=>{
        const share=Math.round(left/(rows.length-i));
        r.percent=decimal(share);
        left-=share;
      });
    } else if (op==='balance') {
      focus=rows.length-1;
      rows[focus].percent=decimal(full-rows.slice(0,-1).reduce((sum,r)=>sum+minorUnits(r.percent,6),0));
    } else {
      const index=lines().indexOf(button.closest('[data-cca-row]'));
      if (op==='remove') {
        rows.splice(index,1);
        focus=Math.min(index,rows.length-1);
      } else {
        focus=index+(op==='up'?-1:1);
        [rows[index],rows[focus]]=[rows[focus],rows[index]];
      }
    }
    draw(rows);
    f[(op==='equal'||op==='balance'?'percent':'target')+(focus+1)].focus();
  });
  form.querySelector('[data-save-draft]').addEventListener('click',()=>{
    form.dataset.savingDraft='yes';
    try {form.requestSubmit();} finally {delete form.dataset.savingDraft;}
  });
  draw(doc.targets?.map(t=>({center:t.center,percent:allocationPercent(t)})) ?? initial());
  form.allocationTargets=read;
}

export function payload(form,raw) {
  const {operation,version}=form.dataset;
  const values=operation?{action:operation}:{
    action:form.dataset.savingDraft==='yes'?'save':'submit',name:raw.name,source:raw.source,from:raw.from,targets:form.allocationTargets(),
  };
  if (operation==='rename') values.newCode=raw.newCode;
  return ['accounting/professional',{kind,code:form.dataset.code || raw.code || '',version:Number(version),values}];
}

export function open(ctx,id,value) {
  if (id==='acc-pbudget-allocation') return editor(ctx);
  if (id==='acc-cca-export') return exportRules(ctx);
  const {state,tr,E,field,tf,dialog}=ctx;
  const doc=documents(state).find(r=>r.code===value);
  if (!doc) return;
  const op=id.slice('acc-cca-'.length);
  if (op==='edit') return editor(ctx,doc);
  if (op==='copy') return editor(ctx,{...doc,code:'',version:0});
  if (op==='share') return shareDocument(ctx,tr('توزيع مركز التكلفة')+' · '+doc.code,
    new URL(ctx.url('budget',{section,ccTerm:doc.code}),location.href).href);
  if (op==='print') {
    const selected=[...document.querySelectorAll('[data-cca]')].find(el=>el.dataset.cca===value);
    if (!selected) return;
    selected.classList.add('cca-print');
    try {window.print();} finally {selected.classList.remove('cca-print');}
    return;
  }
  const [title,description]={
    rename:[tr('إعادة تسمية'),tr('الرمز الجديد')],
    delete:[tr('حذف المسودة'),tr('هل تريد حذف هذه المسودة؟')],
    cancel:[tr('إلغاء التوزيع'),tr('تبقى القيود السابقة بحصصها الأصلية. هل تريد إلغاء التوزيع؟')],
    amend:[tr('تعديل التوزيع الملغى'),tr('إنشاء مسودة مرتبطة بالتوزيع الملغى؟')],
  }[op];
  const content=op==='rename'?field({...tf('newCode',description,doc.code),maxLength:50}):'<p>'+E(description)+'</p>';
  dialog(title,value+' · '+company(state),'<form id="acc-cca-action" data-code="'+E(doc.code)+'" data-version="'+doc.version+
    '" data-operation="'+op+'">'+content+'<div class="form-error" role="alert"></div><div class="form-foot">'+
    '<button class="btn '+(op==='delete'||op==='cancel'?'danger':'primary')+'" type="submit">'+E(title)+'</button>'+
    '<button type="button" class="btn" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
}
