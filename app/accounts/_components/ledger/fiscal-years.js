import { fiscalStart, fiscalEnd, fiscalYearName, isShortYear, nextFiscalDay, standardFiscalEnd } from '../../../../public/fiscal-year.js';
import { fiscalPeriodAt } from '../../../../public/budget-period.js';
import { matchesSearch } from '../../../../public/search-text.js';
import { invoiceCutoff } from '../parties/statements.js';
import { fiscalSummary, dayCount, range } from './fiscal-summary.js';
import { fiscalExport, fiscalImport, fiscalImportPayload } from './fiscal-transfer.js';
import { shareDocument } from './share-document.js';

const section='fiscal-year',edit='acc-pconfig-fiscal-year';
const years=state=>(state.professional ?? []).filter(row=>row.kind===section && !row.deleted);
const companyName=state=>state.professional.find(r=>r.kind==='company')?.name || state.name;

export function fiscalRows({state,params}) {
  const day=params.get('fyDay');
  const matches=(key,value)=>!params.get(key) || params.get(key)===value;
  return years(state).filter(r=>matches('fyStatus',r.disabled?'disabled':'active') &&
    matches('fyKind',isShortYear(r)?'custom':'standard') && matches('fySource',r.autoCreated?'auto':'manual') &&
    (!day || fiscalStart(r)<=day && day<=fiscalEnd(r)) &&
    matchesSearch(params.get('fyTerm'),r.name,r.code,fiscalStart(r),fiscalEnd(r)))
    .sort((a,b)=>b.name.localeCompare(a.name,'ar',{numeric:true}));
}

function filters({tr,E,params,link}) {
  const select=(key,title,list)=>'<label>'+E(title)+'<select name="'+key+'"><option value="">'+E(tr('الكل'))+
    '</option>'+list.map(([k,label])=>'<option value="'+k+'"'+(k===params.get(key)?' selected':'')+'>'+E(label)+'</option>').join('')+'</select></label>';
  return '<form id="acc-fy-filters" class="fy-filters"><label>'+E(tr('بحث'))+
    '<input type="search" name="fyTerm" maxlength="140" placeholder="'+E(tr('الرمز أو الاسم'))+
    '" value="'+E(params.get('fyTerm') || '')+'"></label><label>'+E(tr('تشمل تاريخ'))+
    '<input type="date" name="fyDay" min="2000-01-01" max="2099-12-31" value="'+E(params.get('fyDay') || '')+'"></label>'+
    select('fyStatus',tr('الحالة'),[['active',tr('نشط')],['disabled',tr('معطّل')]])+
    select('fyKind',tr('نوع السنة'),[['standard',tr('سنة عادية')],['custom',tr('سنة قصيرة أو طويلة')]])+
    select('fySource',tr('طريقة الإنشاء'),[['manual',tr('يدوي')],['auto',tr('تلقائي')]])+
    '<div class="actions"><button type="submit" class="btn small">'+E(tr('تطبيق'))+'</button>'+
    link('settings',tr('مسح الفلاتر'),{section},'btn small ghost')+'</div></form>';
}

export function fiscalYear(ctx) {
  const {state,tr,E,btn,params,link,pill,table,panel,isOwner}=ctx;
  const rows=fiscalRows(ctx);
  const current=fiscalPeriodAt(state,invoiceCutoff(ctx));
  const code=params.get('fyCode');
  const focused=code || ['fyTerm','fyDay','fyStatus','fyKind','fySource'].some(k=>params.has(k));
  const selected=code?rows.find(r=>r.code===code):rows.find(r=>r===current) || (focused?rows[0]:current);
  const actions=btn(tr('إضافة سنة مالية'),edit,'','primary','plus')+
    (isOwner?btn(tr('استيراد'),'acc-fy-import','','small'):'')+
    (rows.length?btn(tr('تصدير'),'acc-fy-export','','small','download'):'');
  const list=rows.length?table([tr('اسم السنة المالية'),tr('تاريخ البداية'),tr('تاريخ النهاية'),tr('نوع السنة'),
    tr('طريقة الإنشاء'),tr('الحالة')],rows.map(row=>[
      '<div class="fy-row'+(row===selected?' selected':'')+'">'+link('settings',row.name,{section,fyCode:row.code})+
        '<small>'+E(row.code)+'</small></div>','<bdi>'+fiscalStart(row)+'</bdi>','<bdi>'+fiscalEnd(row)+'</bdi>',
      E(isShortYear(row)?tr('سنة قصيرة أو طويلة'):tr('سنة عادية')),E(row.autoCreated?tr('تلقائي'):tr('يدوي')),
      pill(row.disabled?tr('معطّل'):tr('نشط'),row.disabled?'closed':'open')]),{mobileLabels:true}) :
    '<p class="fy-empty">'+E(focused?tr('لا توجد نتائج'):tr('تُستخدم السنة الميلادية عند عدم تحديد سنة مالية.'))+'</p>';
  const body=panel(tr('السنوات المالية')+' · '+rows.length,companyName(state)+' · '+tr('تسري السنة المالية على جميع فروع الشركة.'),
    filters(ctx)+list,actions);
  const detail=selected?fiscalSummary(ctx,selected.code?selected:{...selected,name:tr('السنة الميلادية')+' '+selected.from.slice(0,4)}):
    code?'<p role="status">'+E(tr('لا توجد نتائج'))+'</p>':'';
  return '<div class="fy-desk">'+(code?detail+body:body+detail)+'</div>';
}

function editor(ctx,row,source) {
  const {tr,E,tf,sf,formHTML,dialog,state,month}=ctx;
  const records=years(state);
  const last=records.map(fiscalEnd).sort().at(-1);
  const start=row?fiscalStart(row):last && last<'2099-01-01'?nextFiscalDay(last):month.slice(0,4)+'-01-01';
  const end=row?fiscalEnd(row):standardFiscalEnd(start);
  const toggle=(key,label,value,help)=>sf(key,label,[['no',tr('لا')],['yes',tr('نعم')]],value?'yes':'no',true,help);
  const day=(key,label,value)=>({...tf(key,label,value),type:'date',min:'2000-01-01',max:'2099-12-31',readOnly:!!row});
  const fields=[{...tf('name',tr('اسم السنة المالية'),row?.name || fiscalYearName(start,end)),maxLength:140},
    {...tf('code',tr('الرمز'),row?.code || 'FY-'+start),readOnly:!!row,maxLength:50},
    day('startDate',tr('تاريخ البداية'),start),day('endDate',tr('تاريخ النهاية'),end),
    {...toggle('isShortYear',tr('سنة قصيرة أو طويلة'),(row || source) && isShortYear(row || source)),disabled:!!row},
    toggle('disabled',tr('تعطيل السنة المالية'),(row || source)?.disabled,tr('يُمنع تسجيل حركات جديدة في السنة المعطّلة.'))];
  const info='<div class="fy-note"><strong data-fy-length></strong><p>'+
    E(tr('تُثبّت تواريخ السنة ونوعها بعد الحفظ.'))+'</p><p data-fy-auto>'+
    E(tr('تُنشأ السنة التالية تلقائيًا قبل نهاية السنة العادية بثلاثة أيام، وتَرِث حالة التفعيل.'))+'</p></div>';
  dialog(row?tr('تعديل')+' · '+row.name:tr('إضافة سنة مالية'),companyName(state),formHTML(edit,fields,info,
    'data-version="'+(row?.version || 0)+'" data-code="'+E(row?.code || '')+'"'));
  const form=globalThis.document?.getElementById(edit);
  if (!form) return;
  const {startDate,endDate,isShortYear:custom,code,name}=form.elements;
  let autoName=!row,autoCode=!row;
  function update(event) {
    if (event?.type==='draft-restored') {
      autoName=name.value===fiscalYearName(startDate.value,endDate.value);
      autoCode=code.value==='FY-'+startDate.value;
    }
    if (event?.target===name) autoName=false;
    if (event?.target===code) autoCode=false;
    const first=startDate.value;
    const automatic=custom.value!=='yes';
    endDate.readOnly=!!row || automatic;
    form.querySelector('[data-fy-auto]').hidden=!automatic;
    if (automatic && !row) endDate.value=first?standardFiscalEnd(first):'';
    const last=endDate.value;
    endDate.min=first || '2000-01-01';
    if (first && last && autoName) name.value=fiscalYearName(first,last);
    if (first && autoCode) code.value='FY-'+first;
    const valid=!!first && !!last && last>=first && last<='2099-12-31';
    const conflict=valid && records.some(r=>r!==row && first<=fiscalEnd(r) && last>=fiscalStart(r));
    const message=conflict?tr('تتداخل الفترة مع سنة مالية أخرى.'):valid?'':tr('راجع تاريخي البداية والنهاية.');
    const output=form.querySelector('[data-fy-length]');
    output.textContent=message || tr('عدد الأيام')+' · '+dayCount(first,last);
    output.classList.toggle('bad',!!message);
    if (!row) startDate.setCustomValidity(message);
  }
  form.addEventListener('input',update);
  form.addEventListener('draft-restored',update);
  update();
}

export function open(ctx,id,value) {
  const {state,tr,E,url,dialog,isOwner}=ctx;
  if (id==='acc-fy-export') return fiscalExport(ctx,fiscalRows(ctx));
  if (id==='acc-fy-import' && isOwner) return fiscalImport(ctx);
  const row=years(state).find(r=>r.code===value);
  if (id===edit && (!value || row)) return editor(ctx,row);
  if (!row) return;
  if (id==='acc-fy-copy') return editor(ctx,undefined,row);
  if (id==='acc-fy-share') return shareDocument(ctx,tr('السنة المالية')+' · '+row.name,
    new URL(url('settings',{section,fyCode:row.code}),location.href).href);
  if (id==='acc-fy-print') {
    const panel=document.querySelector('.fy-desk');
    panel.classList.add('fy-print');
    try {window.print();} finally {panel.classList.remove('fy-print');}
    return;
  }
  if (id==='acc-fy-delete' && isOwner) dialog(tr('حذف السنة المالية'),row.name,
    '<form id="acc-fy-delete" data-version="'+row.version+'" data-code="'+E(row.code)+'">'+
    range(fiscalStart(row),fiscalEnd(row))+'<p>'+E(tr('هل تريد حذف هذه السنة المالية؟ لا يمكن حذف سنة مرتبطة بمستندات.'))+
    '</p><div class="form-error" role="alert"></div><div class="form-foot"><button type="submit" class="btn danger">'+
    E(tr('حذف'))+'</button><button type="button" class="btn" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
}

export function payload(form,raw) {
  if (form.id==='acc-fy-import') return fiscalImportPayload(form);
  const values=form.id==='acc-fy-delete'?{action:'delete'}:{name:raw.name,startDate:raw.startDate,endDate:raw.endDate,
    ...(raw.isShortYear!==undefined && {isShortYear:raw.isShortYear==='yes'}),disabled:raw.disabled==='yes'};
  return ['accounting/professional',{kind:section,code:form.dataset.code || raw.code,version:Number(form.dataset.version),values}];
}
