import { baseCurrency, moneyScale } from '../../../../public/base-currency.js';
import { chartBody } from './dashboard-charts.js';
import { dashboardData } from './dashboard-data.js';
import { fiscalSeries, intervalOptions, rangeOptions, timeline } from './dashboard-periods.js';
import { dashboardLayout, layoutControls } from './dashboard-layout.js';

const cardList = tr => [
  ['sales',tr('إجمالي الفواتير الصادرة'),'sale','sales-invoices'],
  ['purchases',tr('إجمالي الفواتير الواردة'),'stock','purchase-invoices'],
  ['received',tr('إجمالي الدفع الوارد'),'wallet','payments','ar'],
  ['paid',tr('إجمالي الدفع الصادر'),'cash','payments','ap'],
];
const titles = tr => ({
  profit:tr('الربح والخسارة'),
  purchases:tr('الفواتير الواردة (فاتورة شراء)'),
  sales:tr('الفواتير الصادرة (فاتورة مبيعات)'),
  ar:tr('أعمار الذمم المدينة'),
  ap:tr('أعمار الذمم الدائنة'),
  budget:tr('انحراف الميزانية'),
  bank:tr('الرصيد المصرفي'),
});

export function dashboardWidgets(tr) {
  return {cards:cardList(tr).map(([key,label])=>['card-'+key,label]),charts:Object.entries(titles(tr))};
}

function cards(ctx,data,layout) {
  const {tr,E,I,M,F,url,state} = ctx;
  return cardList(tr).map(([key,label,icon,view,side])=>{
    if (!layout.show('card-'+key)) return '';
    const value = data.totals[key], before = data.previous[key];
    const percent = before ? (value-before)/Math.abs(before)*100 : null;
    const change = percent===null ? '' : '<small class="dash-change"><bdi dir="ltr">'+
      (percent>0 ? '+' : '')+E(F(percent,1))+'%</bdi> '+E(tr('مقارنة بالشهر السابق'))+'</small>';
    const href = url(view,{period:'year',...(side && {side})});
    return '<a class="metric dash-card" data-dashboard-card="'+key+'" data-action="acc-link" href="'+E(href)+'">'+
      '<span class="metric-head">'+E(label)+'<span class="metric-icon">'+I(icon)+'</span></span>'+
      '<strong>'+M(value)+' <small>'+E(baseCurrency(state))+'</small></strong>'+change+'</a>';
  }).join('');
}

function chartModels(ctx,data) {
  const {tr} = ctx;
  const labels = titles(tr);
  const ageing = [tr('غير مستحق'),tr('0–30 يومًا'),tr('31–60 يومًا'),tr('61–90 يومًا'),tr('91–120 يومًا'),tr('أكثر من 120 يومًا')];
  const invoice = (id,view,icon,empty)=>{
    const series = timeline(ctx,data,id);
    return {id,...series,view,icon,empty,filters:{period:'all'},labels:[tr('الصافي قبل الضريبة')]};
  };
  const age = (id,view,empty)=>({id,age:true,icon:'clock',view,empty,labels:[tr('الباقي')],
    rows:data.ageing[id].map((amount,i)=>({label:ageing[i],values:[amount]}))});
  const bank = timeline(ctx,data,'bank');
  const wallet = data.bankAccount?.startsWith('fx:');
  return [
    {id:'profit',wide:true,icon:'chart',view:'profit-and-loss',filters:{plFrom:data.first,plTo:data.cutoff},
      labels:[tr('الإيرادات'),tr('المصروفات'),tr('صافي النتيجة')],
      ...fiscalSeries(ctx,data,'profit',['income','expense','result']),
      empty:tr('ستظهر هنا إيرادات السنة المالية ومصروفاتها وصافي الربح أو الخسارة.')},
    invoice('purchases','purchase-invoices','stock',tr('ستظهر هنا قيمة فواتير الموردين قبل الضريبة.')),
    invoice('sales','sales-invoices','sale',tr('ستظهر هنا قيمة فواتير العملاء قبل الضريبة.')),
    age('ar','receivables',tr('لا توجد فواتير عملاء مفتوحة في تاريخ التقرير.')),
    age('ap','payables',tr('لا توجد فواتير موردين مفتوحة في تاريخ التقرير.')),
    {id:'budget',wide:true,icon:'calculator',view:'budget',filters:{section:'budget-variance',...data.budgetRange},
      labels:[tr('الموازنة'),tr('المصروفات الفعلية')],...fiscalSeries(ctx,data,'budget',['budget','actual']),
      empty:data.hasBudget ? tr('لا توجد مصروفات أو مبالغ مخططة في الفترة.') : tr('أضف موازنة لمقارنة المصروفات الفعلية بالمبالغ المخططة.')},
    {id:'bank',wide:true,icon:'bank',view:wallet?'currency-ledger':'general-ledger',
      filters:wallet?{fxAccount:data.bankAccount.slice(3)}:{account:data.bankAccount,glFrom:bank.start,glTo:bank.end},
      labels:[tr('الرصيد المصرفي')],...bank,empty:tr('ستظهر هنا أرصدة الحساب في نهاية كل فترة.')},
  ].map(chart=>({...chart,title:labels[chart.id]}));
}

function controls(ctx,data,chart) {
  const {E,tr} = ctx;
  const {id,interval,range} = chart;
  const select = (key,label,choices,value)=>'<select class="select-top" data-acc-filter="'+key+
    '" aria-label="'+E(chart.title+' · '+label)+'">'+choices.map(([v,text])=>
      '<option value="'+E(v)+'"'+(value===v?' selected':'')+'>'+E(text)+'</option>').join('')+'</select>';
  const account = id!=='bank' ? '' : select('account',tr('الحساب'),data.bankAccounts.map(a=>
    [a.code,a.code.replace(/^fx:/,'')+' · '+a.name]),data.bankAccount);
  if (!interval) return '';
  const periods = Object.entries(intervalOptions(tr)).filter(([v])=>range || !['daily','weekly'].includes(v));
  return account+(range ? select(id+'Range',tr('الفترة'),Object.entries(rangeOptions(tr)),range) : '')+
    select(id+'Interval',tr('تجميع حسب'),periods,interval);
}

function dates({tr,E},chart) {
  if (chart.range!=='custom') return '';
  const field = (key,label,value,min,max)=>'<label>'+E(label)+'<input type="date" class="select-top" data-acc-filter="'+
    chart.id+key+'" value="'+value+'" min="'+min+'" max="'+max+'" required></label>';
  return '<div class="dash-dates">'+field('Start',tr('من تاريخ'),chart.start,chart.min,chart.end)+
    field('End',tr('إلى تاريخ'),chart.end,chart.start,chart.max)+'</div>';
}

function chartMenu(ctx,chart) {
  const {btn,tr,E,link} = ctx;
  return '<details data-dash-menu><summary class="btn small" aria-label="'+E(tr('خيارات الرسم')+' · '+chart.title)+'">•••</summary>'+
    '<div>'+link(chart.view,tr('فتح التفاصيل'),chart.filters,'btn small')+
    btn(tr('تحديث'),'acc-dash-refresh',chart.id,'small','refresh')+
    (chart.interval?btn(tr('إعادة ضبط'),'acc-dash-reset',chart.id,'small','back'):'')+
    btn(tr('تصدير التقرير'),'acc-dash-export',chart.id,'small','download')+'</div></details>';
}

function drawChart(ctx,data,chart) {
  const {tr,link,E,table,M} = ctx;
  const period = chart.age ? data.cutoff : chart.range ? chart.start+' – '+chart.end : data.first+' – '+data.cutoff;
  const tabular = chart.rows.length && chart.rows.some(r=>r.values.some(n=>n!==0)) ?
    '<details class="dash-table"><summary>'+E(tr('عرض البيانات'))+'</summary>'+
    table([tr('الفترة'),...chart.labels],chart.rows.map(r=>[E(r.label),...r.values.map(M)]),{compact:true})+'</details>' : '';
  return '<section class="panel'+(chart.wide?' dash-wide':'')+'" data-dashboard-chart="'+chart.id+'">'+
    '<div class="panel-header"><div><h2>'+link(chart.view,chart.title,chart.filters)+'</h2>'+
    '<p><bdi dir="ltr">'+E(period)+'</bdi> · '+E(baseCurrency(ctx.state))+'</p></div>'+
    '<div class="actions">'+controls(ctx,data,chart)+chartMenu(ctx,chart)+'</div></div>'+
    dates(ctx,chart)+chartBody(ctx,chart)+tabular+'</section>';
}

export function accountingDashboard(ctx,exporting=false) {
  const {state,tr,E,btn,header,csv} = ctx;
  const data = dashboardData(ctx);
  const layout = dashboardLayout(ctx);
  const charts = chartModels(ctx,data).filter(c=>layout.show(c.id));
  if (exporting) {
    const scale = moneyScale(state);
    const chart = charts.find(c=>c.id===exporting);
    if (chart) return csv('dashboard-'+chart.id,[tr('الفترة'),...chart.labels,tr('رمز العملة')],
      chart.rows.map(r=>[r.label,...r.values.map(n=>n/scale),baseCurrency(state)]));
    const rows = cardList(tr).filter(([key])=>layout.show('card-'+key))
      .map(([key,label])=>[label,data.first,data.cutoff,label,data.totals[key]/scale,baseCurrency(state)]);
    for (const c of charts) for (const r of c.rows) r.values.forEach((n,i)=>{
      rows.push([c.title,r.start ?? data.cutoff,r.end ?? data.cutoff,c.age?r.label:c.labels[i],n/scale,baseCurrency(state)]);
    });
    return csv('dashboard',[tr('لوحة القيادة'),tr('من تاريخ'),tr('إلى تاريخ'),tr('البيان'),tr('المبلغ'),tr('رمز العملة')],rows);
  }
  const subtitle = [tr('السنة المالية'),data.fy.name,data.first+' – '+data.cutoff,baseCurrency(state)].filter(Boolean).join(' · ');
  const tools = layoutControls(ctx,layout)+btn(tr('تحديث الكل'),'acc-dash-refresh','','small primary','refresh')+
    btn(tr('تصدير التقرير'),'acc-export','','small','download')+btn(tr('طباعة'),'acc-print','','small');
  return '<div class="accounting acc-dashboard">'+header(tr('لوحة القيادة'),subtitle,tools)+
    '<div class="metrics">'+cards(ctx,data,layout)+'</div><div class="dash-grid">'+
    charts.map(c=>drawChart(ctx,data,c)).join('')+'</div></div>';
}
