import { fiscalStart, fiscalEnd, fiscalMonthEnd, isShortYear } from '../../../../public/fiscal-year.js';
import { invoiceCutoff } from '../parties/statements.js';
import { baseCurrency } from '../../../../public/base-currency.js';

export const dayCount=(first,last)=>1+(Date.parse(last)-Date.parse(first))/86400000;
export const range=(start,end)=>'<bdi dir="ltr">'+start+' – '+end+'</bdi>';

export function fiscalActivity(ctx,row) {
  const {state}=ctx;
  const first=[fiscalStart(row),state.start].sort().at(-1);
  const last=[fiscalEnd(row),invoiceCutoff(ctx)].sort()[0];
  const months=new Map(),closing=[];
  for (const r of state.history) {
    if (r.month<first.slice(0,7) || r.month>last.slice(0,7) || first>last) continue;
    const from=[first,r.month+'-01'].sort().at(-1),to=[last,fiscalMonthEnd(r.month)].sort()[0];
    months.set(r.month,{month:r.month,from,to,income:0,expense:0});
  }
  // A calendar month can be shared by two fiscal years. Use its individual
  // entries and exclude closing vouchers exactly as in the operating report.
  for (const entry of state.journal) {
    if (entry.date<first || entry.date>last || entry.voided || entry.cancelled) continue;
    if (entry.periodClosing) {closing.push(entry); continue;}
    const period=months.get(entry.date.slice(0,7));
    if (!period) continue;
    for (const line of entry.lines) {
      const group=state.accounts[line.account]?.[1];
      if (group==='income') period.income+=line.credit-line.debit;
      if (group==='expense') period.expense+=line.debit-line.credit;
    }
  }
  return {first,last,months:[...months.values()],closing};
}

function connections(ctx,row,closing) {
  const {state,tr,link,E,btn,panel}=ctx;
  const records=state.professional.filter(d=>!d.deleted);
  const budgets=records.filter(d=>['annual-budget','budget-document'].includes(d.kind) && d.from<=row.to && d.to>=row.from);
  const docs=records.filter(d=>d.kind==='distribution' && d.fiscalYear===row.code);
  const targets=records.filter(d=>d.kind==='distribution-target' && d.fiscalYear===row.code);
  const targetList=(key,title)=>{
    const selected=targets.filter(t=>t.scope===key);
    const items=[...new Set(selected.map(t=>t.distribution))].map(code=>
      btn(code,'acc-mdtarget-list-'+key,code,'small ghost'));
    return [title,selected.length,items];
  };
  const groups=[
    [link('budgets',tr('الميزانيات'),{bdYear:row.from}),budgets.length,
      budgets.map(d=>d.kind==='budget-document'?link('budgets',d.code,{bdTerm:d.code}):E(d.code))],
    [link('period-closing',tr('إقفال الشهر')),closing.length,closing.map(d=>btn(d.ref,'detail',d.ref,'small ghost'))],
    [link('budget',tr('التوزيع الشهري'),{section:'monthly-distribution',mdYear:row.code}),docs.length,
      docs.map(d=>link('budget',d.name,{section:'monthly-distribution',mdCode:d.code}))],
    targetList('salesPerson',E(tr('مندوب المبيعات'))),targetList('salesPartner',E(tr('شريك المبيعات'))),
    targetList('territory',E(tr('المنطقة'))),
  ];
  return panel(tr('المستندات المرتبطة'),row.name,'<div class="fy-links">'+groups.map(([label,n,items])=>
    '<div><div><strong>'+label+'</strong><b>'+n+'</b></div>'+(n?'<details><summary>'+E(tr('عرض التفاصيل'))+
      '</summary><div class="actions">'+items.join(' ')+'</div></details>':'')+'</div>').join('')+'</div>');
}

function activityPanel(ctx,row,report) {
  const {tr,state,E,M,link,panel,pill,monthName,table}=ctx;
  const {first,last,months}=report;
  if (!months.length) return panel(tr('الحركات'),row.name,'<p class="caption">'+
    E(tr('لا توجد حركات في الفترة'))+'</p>',link('period-closing',tr('إقفال الشهر'),{},'btn small'));
  const income=months.reduce((total,m)=>total+m.income,0),expense=months.reduce((total,m)=>total+m.expense,0);
  const rows=months.map(m=>[link('general-ledger',monthName(m.month),{glFrom:m.from,glTo:m.to}),range(m.from,m.to),
    state.closedThrough>=m.to?pill(tr('مقفل'),'closed'):pill(tr('لم يتم الإقفال'),'open'),
    M(m.income),M(m.expense),M(m.income-m.expense)]);
  rows.push(['<strong>'+E(tr('الإجمالي'))+'</strong>','','',M(income),M(expense),M(income-expense)]);
  return panel(tr('نتيجة النشاط'),row.name+' · '+baseCurrency(state),
    table([tr('الشهر'),tr('الفترة'),tr('الحالة'),tr('الإيرادات'),tr('المصروفات'),tr('النتيجة')],rows,{mobileLabels:true}),
    link('profit-and-loss',tr('الأرباح والخسائر'),{plFrom:first,plTo:last},'btn small')+
    link('trial-balance',tr('ميزان المراجعة'),{tbFrom:first,tbTo:last},'btn small')+
    link('general-ledger',tr('دفتر الأستاذ العام'),{glFrom:first,glTo:last},'btn small'));
}

export function fiscalSummary(ctx,row) {
  const {state,tr,E,btn,link,isOwner}=ctx;
  const start=fiscalStart(row),end=fiscalEnd(row);
  const company=state.professional.find(r=>r.kind==='company');
  const tools=row.code?btn(tr('تعديل'),'acc-pconfig-fiscal-year',row.code,'primary small','edit')+
    btn(tr('نسخ'),'acc-fy-copy',row.code,'small')+btn(tr('مشاركة'),'acc-fy-share',row.code,'small')+
    btn(tr('طباعة'),'acc-fy-print',row.code,'small')+
    (isOwner?btn(tr('حذف'),'acc-fy-delete',row.code,'small ghost fy-danger'):''):'';
  const report=fiscalActivity(ctx,row);
  const top='<section class="panel fy-summary"><div class="fy-name"><div><p>'+
    link('settings',company?.name || state.name,{section:'company'})+'</p><h2>'+E(row.name)+'</h2></div>'+
    '<div class="actions">'+tools+'</div></div><div class="fy-facts"><div><span>'+E(tr('الفترة'))+
    '</span>'+range(start,end)+'</div><div><span>'+E(tr('عدد الأيام'))+'</span>'+dayCount(start,end)+'</div>'+
    '<div><span>'+E(tr('نوع السنة'))+'</span>'+E(isShortYear(row)?tr('سنة قصيرة أو طويلة'):tr('سنة عادية'))+
    '</div><div><span>'+E(tr('الحالة'))+'</span>'+E(!row.code?tr('تلقائي'):row.disabled?tr('معطّل'):tr('نشط'))+
    '</div></div></section>';
  return '<div class="fy-focus">'+top+(row.code?connections(ctx,row,report.closing):'')+activityPanel(ctx,row,report)+'</div>';
}
