import { baseCurrency } from '../../../../public/base-currency.js';
import { invoiceDocuments } from '../parties/invoice-documents.js';
import { invoiceCutoff } from '../parties/statements.js';
import { chartBody } from '../reports/dashboard-charts.js';

const dateUTC=(year,month,day)=>new Date(Date.UTC(year,month-1,day)).toISOString().slice(0,10);

// ERPNext's sales goal uses each posted invoice's base grand total, including
// tax. Notes and returns affect their own month, never the originating month.
export function companySales(ctx) {
  const {state,month}=ctx;
  const until=invoiceCutoff(ctx);
  const [y,m,d]=until.split('-').map(Number);
  const lastDay=+dateUTC(y-1,m+1,0).slice(8);
  const since=dateUTC(y-1,m,Math.min(lastDay,d)+1);
  const [year,n]=month.split('-').map(Number);
  const months=new Map();
  for(let k=n-11;k<=n;k++) {
    const key=dateUTC(year,k,1).slice(0,7);
    if(key>=state.start.slice(0,7)) months.set(key,{month:key,sales:0,count:0});
  }
  const days=new Map(),orders=new Map();
  function mark(date,kind) {
    if(date<since || date>until) return;
    if(!days.has(date)) days.set(date,{date,posted:0,draft:0,cancelled:0,delivery:0,total:0});
    const row=days.get(date);
    row[kind]++;
    row.total++;
  }
  for(const doc of invoiceDocuments(state,since.slice(0,7),true)) {
    if(!doc.sale || doc.date>until || doc.event.voided || doc.event.opening) continue;
    const row=months.get(doc.month);
    if(row) {
      row.sales+=doc.total;
      row.count++;
    }
    mark(doc.date,'posted');
    const {customerOrder,party,partyKey}=doc.event;
    if(doc.date>=since && doc.type==='sale' && customerOrder) {
      const id=JSON.stringify([partyKey || party,customerOrder]);
      if(!orders.has(id)) orders.set(id,{customerOrder,party,refs:[]});
      orders.get(id).refs.push(doc.ref);
    }
  }
  // Activity counts documents regardless of status. A delivery covering
  // multiple invoices still counts as one transaction and adds no sales.
  for(const doc of state.salesDrafts ?? []) mark(doc.date,'draft');
  for(const doc of state.cancelledSales ?? []) mark(doc.date,'cancelled');
  for(const doc of state.salesDeliveries ?? []) mark(doc.date,'delivery');
  const projects=new Set();
  for(const entry of state.journal ?? []) {
    if(entry.date<since || entry.date>until || entry.cancelled || entry.periodClosing) continue;
    for(const line of entry.lines) {
      const project=line.project || entry.project || line.dimensions?.PROJECT || entry.dimensions?.PROJECT;
      if(project) projects.add(project);
    }
  }
  const daily=[...days.values()].sort((a,b)=>b.date.localeCompare(a.date));
  return {since,until,months:[...months.values()],current:months.get(month)?.sales ?? 0,daily,
    count:daily.reduce((sum,row)=>sum+row.total,0),projects:[...projects].sort(),orders:[...orders.values()]};
}

function goal(ctx,report,target) {
  const {tr,monthName,month,E,F,M,table,panel,link,state}=ctx;
  const {months,current}=report;
  const percent=target ? current/target*100 : 0;
  const sales=tr('إجمالي المبيعات الشهرية'),plan=tr('هدف المبيعات الشهري');
  const labels=target?[sales,plan]:[sales];
  const rows=months.map(row=>{
    const label=monthName(row.month);
    return {label:row.month,start:label,end:label,values:target?[row.sales,target]:[row.sales]};
  });
  const metrics=[[sales,M(current)],[plan,target?M(target):'—'],
    [tr('نسبة الإنجاز'),target?'<bdi dir="ltr">'+E(F(percent,1))+'%</bdi>':'—']];
  const summary='<div class="company-goal">'+metrics.map(([label,value])=>
    '<div><span>'+E(label)+'</span><strong>'+value+'</strong></div>').join('')+'</div>';
  const progress=target?'<progress aria-label="'+E(plan)+'" max="100" value="'+Math.min(100,Math.max(0,percent))+'"></progress>':'';
  const graph=chartBody(ctx,{id:'sales',labels,rows,icon:'sale',empty:tr('لا توجد فواتير مبيعات معتمدة خلال الفترة.')});
  const details='<details class="dash-table"><summary>'+E(tr('عرض البيانات'))+'</summary>'+
    table([tr('الشهر'),tr('عدد الفواتير'),sales],months.map(row=>
      [E(monthName(row.month)),E(F(row.count)),M(row.sales)]),{compact:true})+'</details>';
  const sub=[monthName(month),baseCurrency(state),tr('تشمل المبيعات الضريبة وتُخصم المرتجعات في شهر ترحيلها.')].join(' · ');
  return panel(tr('المبيعات'),sub,summary+progress+graph+details,
    link('sales-invoices',tr('فواتير المبيعات'),{period:'month',status:'posted'},'btn small'));
}

function activity(ctx,report) {
  const {tr,E,F,table,panel}=ctx;
  const {daily,since,until,count}=report;
  const byDate=new Map(daily.map(day=>[day.date,day.total]));
  const maximum=Math.max(1,...byDate.values());
  const from=Date.parse(since),to=Date.parse(until);
  const cells=[];
  for(let time=from;time<=to;time+=86400000) {
    const date=new Date(time).toISOString().slice(0,10);
    const n=byDate.get(date) || 0;
    const label=E(date+' · '+F(n));
    cells.push('<span data-level="'+Math.ceil(4*n/maximum)+'" title="'+label+'"'+
      (n?' tabindex="0" role="img" aria-label="'+label+'"':' aria-hidden="true"')+'></span>');
  }
  const map='<div class="company-heat" dir="ltr" style="--first-day:'+(new Date(from).getUTCDay()+1)+'">'+cells.join('')+'</div>';
  const details=daily.length?'<details class="dash-table"><summary>'+E(tr('الحركات اليومية'))+'</summary>'+
    table([tr('التاريخ'),tr('معتمدة'),tr('مسودة'),tr('ملغاة'),tr('إشعارات التسليم'),tr('الإجمالي')],
      daily.map(row=>['<bdi>'+E(row.date)+'</bdi>',...[row.posted,row.draft,row.cancelled,row.delivery,row.total].map(n=>E(F(n)))]),
      {compact:true})+'</details>':'';
  return panel(tr('نشاط المبيعات خلال سنة')+' · '+F(count),ctx.monthName(since.slice(0,7))+' – '+ctx.monthName(until.slice(0,7)),
    map+'<p class="caption">'+E(tr('كل مربع يمثّل يومًا. يزداد اللون قتامة بزيادة عدد الفواتير وإشعارات التسليم.'))+'</p>'+details);
}

function related(ctx,report) {
  const {tr,E,link,btn,table,panel,state,F}=ctx;
  const {orders,projects,since,until}=report;
  const links=[['sales-invoices',tr('فواتير المبيعات'),{status:'posted'}],
    ['sales-invoices',tr('المسودات'),{status:'draft'}],['sales-invoices',tr('تم التسليم'),{status:'delivered'}],
    ['cost-centers',tr('دليل مراكز التكلفة')],['chart-of-accounts',tr('الشجرة المحاسبية')],
    ['tax-templates',tr('قالب ضريبة المبيعات'),{section:'sales-tax-template'}],
    ['tax-templates',tr('قالب ضريبة المشتريات'),{section:'purchase-tax-template'}]];
  const actions='<div class="company-links">'+links.map(([view,title,filters])=>link(view,title,filters,'btn small')).join('')+'</div>';
  const orderRows=orders.length?'<details class="dash-table"><summary>'+E(tr('طلبات العملاء')+' · '+F(orders.length))+'</summary>'+
    table([tr('رقم طلب العميل'),tr('العميل'),tr('فواتير المبيعات')],orders.map(row=>
      [E(row.customerOrder),E(row.party),row.refs.map(ref=>btn(ref,'acc-invoice',ref,'small ghost')).join(' ')]))+'</details>':'';
  const glFrom=since<state.start?state.start:since;
  const projectRows=projects.length?'<details class="dash-table"><summary>'+E(tr('المشاريع')+' · '+F(projects.length))+'</summary>'+
    '<div class="company-links">'+projects.map(id=>link('general-ledger',id,
      {glFrom,glTo:until,from:glFrom.slice(0,7),glMulti:JSON.stringify({project:[id]})},'btn small')).join('')+'</div></details>':'';
  return panel(tr('المستندات المرتبطة'),'',actions+orderRows+projectRows);
}

export function companyDashboard(ctx,profile={}) {
  const report=companySales(ctx);
  return '<div class="company-dashboard">'+goal(ctx,report,profile?.monthlySalesTarget || 0)+
    related(ctx,report)+activity(ctx,report)+'</div>';
}
