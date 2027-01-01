import { matchesSearch } from '../../../../public/search-text.js';
import { budgetYear } from '../../../../public/budget-period.js';
import { compatibleDistribution, distributionLinks, percentageText, periodWeights } from '../../../../public/monthly-distribution.js';
import { budgetFromTemplate } from './budget-documents.js';
import { targetLinks } from './distribution-target.js';
import { editor, payload as editorPayload } from './monthly-editor.js';
import { open as annualEditor, openMonths } from './professional-budget.js';
import { shareDocument } from './share-document.js';

const section='monthly-distribution';
const documents=state=>(state.professional ?? []).filter(row=>row.kind==='distribution' && !row.deleted);
const frequencies=tr=>({monthly:tr('شهري'),quarterly:tr('ربع سنوي'),'half-yearly':tr('نصف سنوي'),yearly:tr('سنوي')});
const status=(tr,doc)=>doc.disabled?tr('معطّل'):tr('نشط');

function register({state,params,month,tr}) {
  const docs=documents(state);
  const years=(state.professional ?? []).filter(row=>row.kind==='fiscal-year' && !row.deleted)
    .sort((a,b)=>b.from.localeCompare(a.from));
  const byYear=new Map(years.map(year=>[year.code,year]));
  const term=params.get('mdTerm'),code=params.get('mdCode'),year=params.get('mdYear'),filter=params.get('mdStatus');
  const period=params.get('mdPeriod') || 'monthly';
  const current=budgetYear(state,month);
  const rows=docs.filter(doc=>(!code || doc.code===code) &&
    (!year || (doc.fiscalYear || '*')===year) &&
    (!filter || filter===(doc.disabled?'disabled':'active')) &&
    matchesSearch(term,doc.name,doc.code,doc.fiscalYear,byYear.get(doc.fiscalYear)?.name))
    .sort((a,b)=>(b.createdAt || '').localeCompare(a.createdAt || '') || a.code.localeCompare(b.code))
    .map(doc=>{
      const assigned=byYear.get(doc.fiscalYear);
      const range=assigned || current;
      return {doc,range,year:assigned?.name || doc.fiscalYear || tr('جميع السنوات المالية'),
        periods:periodWeights(doc,range.from,range.to,period)};
    });
  return {rows,years,current,period};
}

function filters({tr,E,params,link},{years,period}) {
  const select=(key,title,items,value=params.get(key))=>'<label>'+E(title)+'<select name="'+key+'">'+
    items.map(([id,text])=>'<option value="'+E(id)+'"'+(value===id?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  const all=['',tr('الكل')];
  return '<form class="stax-filters" id="acc-md-filters"><label>'+E(tr('بحث'))+
    '<input name="mdTerm" type="search" maxlength="160" placeholder="'+E(tr('الرمز أو الاسم'))+'" value="'+
    E(params.get('mdTerm') || params.get('mdCode') || '')+'"></label>'+
    select('mdYear',tr('السنة المالية'),[all,['*',tr('دون تخصيص سنة')],...years.map(y=>[y.code,y.name])])+
    select('mdStatus',tr('الحالة'),[all,['active',tr('نشط')],['disabled',tr('معطّل')]])+
    select('mdPeriod',tr('عرض النسب'),Object.entries(frequencies(tr)),period)+
    '<div class="actions"><button class="btn small" type="submit">'+E(tr('تطبيق'))+'</button>'+
    link('budget',tr('مسح الفلاتر'),{section},'btn small ghost')+'</div></form>';
}

function card(ctx,{doc,range:yearRange,year,periods},current,available) {
  const {state,tr,E,btn,monthName,link}=ctx;
  const action=(key,label,style='small')=>btn(label,'acc-md-'+key,doc.code,style);
  const references=distributionLinks(state,doc.code);
  const used=references.filter(row=>row.kind!=='distribution-target');
  const range=periods[0].from+' – '+periods.at(-1).to;
  const tools=[btn(tr('تعديل'),'acc-pbudget-distribution',doc.code,'small primary','edit'),
    action('copy',tr('نسخ')),action('print',tr('طباعة')),action('share',tr('مشاركة'))];
  if (!references.length) tools.push(action('delete',tr('حذف'),'small ghost md-danger'));
  const canUse=compatibleDistribution(doc,current) && available;
  const canBudget=!yearRange.disabled && compatibleDistribution(doc,yearRange) &&
    yearRange.to>=(state.start || '').slice(0,7) && yearRange.to>(state.closedThrough || '').slice(0,7);
  const label=({from,to})=>from===to?monthName(from).replace(/\p{Nd}+/gu,'').trim():monthName(from)+' – '+monthName(to);
  const total=periods.reduce((sum,period)=>sum+period.weight,0);
  return '<article class="panel stax-card md-card" data-md="'+E(doc.code)+'"><header><div><h3>'+E(doc.name)+
    '</h3><small><bdi>'+E(doc.code)+'</bdi> · '+E(year)+'</small></div><span class="stax-badge'+(doc.disabled?' disabled':'')+'">'+
    E(status(tr,doc))+'</span></header><div class="md-range"><bdi>'+E(range)+'</bdi><strong>'+
    E(tr('مجموع النسب'))+' <bdi>'+Math.round(total/10000)/100+'%</bdi></strong></div>'+
    '<div class="md-periods'+(periods.length>6?' md-calendar':'')+'">'+periods.map(row=>
      '<div class="md-period"><span>'+E(label(row))+'</span><progress aria-label="'+E(label(row))+
      '" value="'+row.weight+'" max="100000000"></progress><bdi>'+percentageText(row.weight)+'%</bdi></div>').join('')+
    '</div><div class="actions md-actions">'+tools.join('')+'</div>'+
    '<div class="md-links"><strong>'+E(tr('تفاصيل الأهداف'))+'</strong>'+targetLinks(ctx,doc)+
    '<div class="actions">'+(canUse?action('use',tr('توزيع هدف سنوي')):'')+
    (canBudget?action('budget',tr('إضافة ميزانية')):'')+'</div></div>'+
    (used.length?'<p class="caption">'+E(tr('الميزانيات والأهداف المرتبطة'))+' · '+
      used.map(row=>link('budgets',row.code,row.kind==='budget-document'?{bdTerm:row.code}:{})).join('، ')+'</p>':'')+
    '</article>';
}

export function distributionPanel(ctx) {
  const {state,tr,E,btn,panel,link,month,I}=ctx;
  const data=register(ctx);
  const available=openMonths(state,month).length>0;
  const tools=btn(tr('قالب توزيع جديد'),'acc-pbudget-distribution','','primary','plus')+
    (data.rows.length?btn(tr('تصدير القوالب'),'acc-md-export','','small','download'):'')+
    link('settings',tr('السنة المالية'),{section:'fiscal-year'},'btn small');
  const top=panel(tr('قوالب التوزيع الشهري')+' · '+data.rows.length,
    tr('تحتفظ الميزانيات بنسبها عند الحفظ، وتتبع حصص أهداف المبيعات آخر تعديل للقالب.'),filters(ctx,data),tools);
  const empty=documents(state).length?'<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<div class="panel stax-start"><span>'+I('calculator')+'</span><div><h3>'+E(tr('التوزيع الشهري'))+'</h3><p>'+
      E(tr('ابدأ بتقسيم متساوٍ أو خصّص نسب الأشهر حسب مواسم الإنتاج والمبيعات.'))+'</p></div></div>';
  return '<div class="stax-desk md-desk">'+top+(data.rows.length?'<div class="stax-cards">'+
    data.rows.map(row=>card(ctx,row,data.current,available)).join('')+'</div>':empty)+'</div>';
}

function exportTemplates(ctx) {
  const {csv,tr}=ctx;
  const {rows,period}=register(ctx);
  const heads=[tr('الرمز'),tr('اسم التوزيع'),tr('السنة المالية'),tr('الحالة'),tr('عرض النسب'),tr('من'),tr('إلى'),tr('النسبة المئوية')];
  return csv('monthly-distributions',heads,rows.flatMap(({doc,year,periods})=>
    periods.map(row=>[doc.code,doc.name,year,status(tr,doc),frequencies(tr)[period],row.from,row.to,percentageText(row.weight)])));
}

export function open(ctx,id,value) {
  const {state,tr,E,url,dialog}=ctx;
  if (id==='acc-md-export') return exportTemplates(ctx);
  const doc=documents(state).find(row=>row.code===value);
  if (id==='acc-pbudget-distribution') return editor(ctx,doc);
  if (!doc) return;
  if (id==='acc-md-copy') return editor(ctx,{...doc,name:'',code:'',version:0});
  if (id==='acc-md-use') return annualEditor(ctx,'acc-pbudget-annual-budget','',doc.code);
  if (id==='acc-md-budget') {
    const year=doc.fiscalYear ? state.professional.find(r=>r.kind==='fiscal-year' && r.code===doc.fiscalYear)
      : budgetYear(state,ctx.month);
    if (year && !year.disabled && compatibleDistribution(doc,year)) return budgetFromTemplate(ctx,doc,year);
    return;
  }
  if (id==='acc-md-share') return shareDocument(ctx,tr('التوزيع الشهري')+' · '+doc.name,
    new URL(url('budget',{section,mdCode:doc.code,mdPeriod:ctx.params.get('mdPeriod') || 'monthly'}),location.href).href);
  if (id==='acc-md-print') {
    const selected=[...document.querySelectorAll('.md-card')].find(el=>el.dataset.md===value);
    if (!selected) return;
    selected.classList.add('md-print');
    try {window.print();} finally {selected.classList.remove('md-print');}
    return;
  }
  if (id==='acc-md-delete') dialog(tr('حذف قالب التوزيع'),doc.name,
    '<form id="acc-md-delete" data-code="'+E(doc.code)+'" data-version="'+doc.version+'"><p>'+
    E(tr('هل تريد حذف قالب التوزيع الشهري؟'))+'</p><div class="form-error" role="alert"></div><div class="form-foot">'+
    '<button type="submit" class="btn danger">'+E(tr('حذف'))+'</button><button type="button" class="btn ghost" data-action="close-dialog">'+
    E(tr('رجوع'))+'</button></div></form>');
}

export function payload(form,raw) {
  if (form.id==='acc-md-delete') return ['accounting/professional',{kind:'distribution',code:form.dataset.code,
    version:Number(form.dataset.version),values:{action:'delete'}}];
  return editorPayload(form,raw);
}
