import {chequeFields,chequeFieldSize,chequeLayout,standardCheque} from '../../../../public/cheque-layout.js';
import {matchesSearch} from '../../../../public/search-text.js';

export function templateRows(state) {
  return state.chequeTemplates ?? state.banking.templates.map(template=>({
    ref:template.ref,template,version:0,dirty:true,
  }));
}

// The register supports existing unpublished templates. Payment Entry offers
// only explicitly published print formats, never pending edits.
export function printTemplates(state,publishedOnly=false) {
  return templateRows(state).filter(r=>!publishedOnly || r.format).map(r=>r.format?.template ?? r.template);
}

export const publishLabel=(tr,row)=>row.format ? tr('تحديث تنسيق الطباعة') : tr('إنشاء تنسيق الطباعة');
const status=r=>!r.format?'draft':r.dirty?'changed':'published';
const labels=tr=>({draft:tr('غير منشور'),published:tr('منشور'),changed:tr('تعديلات غير منشورة')});
const papers=tr=>({regular:tr('ورق شيكات'),A4:'A4'});
const paper=(tr,t)=>papers(tr)[t.paper || 'regular'];
const size=t=>t.width+' × '+t.height+' mm';

export function filteredTemplates(state,params) {
  const term=params.get('cpTerm'),stock=params.get('cpPaper'),key=params.get('cpStatus');
  const ref=params.get('cpRef');
  const rows=templateRows(state).filter(r=>(!ref || ref===r.ref) && (!key || key===status(r)) &&
    (!stock || stock===(r.template.paper || 'regular')) &&
    matchesSearch(term,r.ref,r.template.name,r.template.note,r.template.crossingText,r.format?.template.name));
  const order=params.get('cpOrder');
  if (order==='name') return rows.sort((a,b)=>a.template.name.localeCompare(b.template.name,undefined,{numeric:true}));
  return rows.sort((a,b)=>order==='old'?a.template.date.localeCompare(b.template.date):b.template.date.localeCompare(a.template.date));
}

function filters({tr,E,params,view,link}) {
  const select=(name,label,values,all=true)=>'<label>'+E(label)+'<select name="'+name+'">'+
    (all?'<option value="">'+E(tr('الكل'))+'</option>':'')+
    Object.entries(values).map(([key,text])=>'<option value="'+key+'"'+(params.get(name)===key?' selected':'')+'>'+
      E(text)+'</option>').join('')+'</select></label>';
  return '<form id="acc-cp-filters" class="cq-fields"><label>'+E(tr('بحث'))+
    '<input type="search" name="cpTerm" maxlength="160" value="'+E(params.get('cpTerm') || params.get('cpRef') || '')+'" placeholder="'+
    E(tr('اسم القالب أو المرجع'))+'"></label>'+
    select('cpPaper',tr('نوع الورق'),papers(tr))+select('cpStatus',tr('تنسيق الطباعة'),labels(tr))+
    select('cpOrder',tr('الترتيب'),{recent:tr('الأحدث أولًا'),old:tr('الأقدم أولًا'),name:tr('اسم القالب')},false)+
    '<div class="actions"><button type="submit" class="btn small">'+E(tr('تطبيق'))+'</button>'+
    link(view,tr('مسح الفلاتر'),{},'btn small ghost')+'</div></form>';
}

// A miniature of actual field positions, with no personal or bank data.
function diagram(template) {
  const t=chequeLayout(template);
  if (!t) return '';
  const fields=Object.keys(chequeFields).map(key=>{
    const x=t[key+'Left'],y=t[key+'Top'];
    if (x===undefined) return '';
    const [w,h]=chequeFieldSize(t,key);
    const line=(left,top,width)=>'<path d="M'+left+' '+top+'h'+width+'"/>';
    const mark=key==='amount'?'<rect width="'+w+'" height="'+h+'" rx="1.2"/>':
      key==='crossing'?line(0,0,w)+line(0,h,w):'';
    const rows=key==='words'?line(0,h*.75,w*.66):'';
    const text=key==='signature'?'<path d="M1 8Q15 -3 9 6T22 6T29 5L34 3M14 9L37 6"/>':
      line(2,key==='words'?h*.25:h/2,w*(key==='amount' ? .65 : .86));
    return '<g transform="translate('+x+' '+y+')" class="cp-map-'+key+'">'+mark+rows+text+'</g>';
  });
  return '<div class="cp-map" aria-hidden="true"><svg viewBox="0 0 '+t.width+' '+t.height+
    '" xmlns="http://www.w3.org/2000/svg">'+fields.join('')+'</svg></div>';
}

function card(ctx,row,count,fields) {
  const {tr,E,btn,link,state,isOwner}=ctx;
  const {template:t,ref,format}=row;
  const action=(text,name,css='small')=>btn(text,'acc-banking-'+name,ref,css);
  const detail=(key,value)=>'<div><dt>'+E(key)+'</dt><dd><bdi>'+E(value)+'</bdi></dd></div>';
  const stamp=ts=>new Date(ts).toLocaleString(globalThis.document?.documentElement.lang || 'ar',{dateStyle:'medium',timeStyle:'short'});
  const metadata=format?detail(tr('تنسيق الطباعة'),format.template.name)+detail(tr('تاريخ الإنشاء'),stamp(format.creation))+
    detail(tr('آخر تعديل'),stamp(format.modified))+detail(tr('معرّف التنسيق'),format.id):'';
  const position=Object.entries(fields).filter(([key])=>t[key]!==undefined).map(([key,label])=>detail(label,t[key]+' mm')).join('');
  const printButton=isOwner?action(publishLabel(tr,row),'publish',row.dirty?'small primary':'small'):'';
  return '<article class="cp-card panel" data-cp-row="'+E(ref)+'"><header><div><h3>'+E(t.name)+'</h3>'+
    '<small><bdi>'+E(ref)+'</bdi> · <bdi>'+E(t.date)+'</bdi></small></div><span class="cp-state '+status(row)+'">'+
    E(labels(tr)[status(row)])+'</span></header><div class="cp-design">'+diagram(t)+
    '<div><strong>'+E(paper(tr,t))+'</strong><bdi dir="ltr">'+E(size(t))+'</bdi>'+
    (t.crossingText?'<span>'+E(t.crossingText)+'</span>':'')+
    (count?link('cheque-register',tr('سجل الشيكات')+' · '+count,{chTemplate:ref},'btn small ghost'):'')+'</div></div>'+
    '<div class="actions">'+action(tr('معاينة'),'sample')+action(tr('تعديل'),'edit')+printButton+
    (format?action(tr('معاينة التنسيق المنشور'),'format','small ghost'):'')+
    action(tr('تعديل كنسخة جديدة'),'template','small ghost')+'</div>'+
    '<details><summary>'+E(tr('التفاصيل'))+'</summary><dl>'+metadata+
    (t.note?detail(tr('ملاحظة / سبب الحركة'),t.note):'')+position+'</dl><div class="actions">'+
    link('cheque-templates',tr('رابط القالب'),{cpRef:ref},'btn small')+
    btn(tr('المستند الأصلي'),'detail',ref,'small')+
    (!count && t.date>(state.closedThrough || '')?btn(tr('إلغاء القالب'),'void',ref,'small danger'):'')+
    '</div></details></article>';
}

export function templateDesk(ctx,exporting,fields) {
  const {state,tr,E,view,panel,btn,link,csv,params=new URLSearchParams()}=ctx;
  const rows=filteredTemplates(state,params);
  const counts=new Map();
  for (const c of state.banking.cheques || []) counts.set(c.templateRef,(counts.get(c.templateRef) || 0)+1);
  if (exporting) return csv(view,[tr('المرجع'),tr('اسم القالب'),tr('نوع الورق'),...Object.values(fields),
    tr('عبارة التسطير'),tr('التاريخ'),tr('تنسيق الطباعة'),tr('معرّف التنسيق'),tr('تاريخ الإنشاء'),tr('آخر تعديل'),tr('سجل الشيكات')],
    rows.map(r=>[r.ref,r.template.name,paper(tr,r.template),...Object.keys(fields).map(k=>r.template[k] ?? ''),
      r.template.crossingText || '',r.template.date,labels(tr)[status(r)],r.format?.id || '',r.format?.creation || '',
      r.format?.modified || '',counts.get(r.ref) || 0]));
  const tools=btn(tr('إضافة قالب'),'acc-banking-template','','primary','plus')+
    link('cheque-register',tr('سجل الشيكات'),{},'btn small')+link('payments',tr('سندات القبض والصرف'),{},'btn small');
  const list=rows.map(row=>card(ctx,row,counts.get(row.ref),fields)).join('');
  const any=state.banking.templates.length>0;
  const intro=panel(tr('قوالب طباعة الشيكات')+(any?' · '+rows.length:''),
    tr('احفظ القالب وراجع المعاينة. ينشر المالك تنسيق الطباعة لاستخدامه في سندات القبض والصرف.'),
    any?filters({...ctx,params}):'',tools);
  const empty=any?'<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<section class="cp-start panel">'+diagram(standardCheque)+'<div><h3>'+E(tr('أضف قالبًا لتهيئة طباعة الشيكات.'))+
    '</h3><p>'+E(tr('حدّد مقاس الورق ومواضع الحقول، ثم اختبر المحاذاة على ورقة عادية.'))+'</p></div></section>';
  return '<div class="cp-desk">'+intro+(list?'<div class="cp-cards">'+list+'</div>':empty)+'</div>';
}
