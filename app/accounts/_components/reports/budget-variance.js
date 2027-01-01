import {baseCurrency,moneyScale} from '../../../../public/base-currency.js';
import {budgetVariance,matchingActuals} from '../../../../public/budget-variance.js';
import {varianceFilters} from '../../../../public/variance-filters.js';
import {commitmentSummary} from '../ledger/budget-commitments.js';
import {shareDocument} from '../ledger/share-document.js';
import {varianceChart} from './budget-variance-chart.js';
import {frequencies,varianceControls,varianceInput} from './variance-controls.js';

export {varianceURL} from './variance-controls.js';

const signed=(M,n)=>'<span class="'+(n<0?'bad':n>0?'good':'')+'">'+M(n)+'</span>';
const monthEnd=m=>new Date(Date.UTC(+m.slice(0,4),+m.slice(5),0)).toISOString().slice(0,10);
const headings=tr=>[tr('الميزانية'),tr('الفعلي'),tr('الانحراف')];
const accountName=(state,id)=>[id,state.accounts?.[id]?.[0]].filter(Boolean).join(' · ');
const targetName=(report,id)=>report.entries.get(id) || id;

export function varianceData(ctx) {
  const {monthName,tr}=ctx;
  const f=varianceFilters(ctx);
  const {options,source}=f;
  const results=f.error?{rows:[],periods:[],chart:[]}:budgetVariance(source,options);
  const labels=results.periods.map(({from,to,year})=>{
    if (options.period==='yearly') return year.name;
    return from===to?monthName(from):monthName(from)+' – '+monthName(to);
  });
  const totals=options.period!=='yearly';
  const columns=totals?[...labels,tr('الإجمالي')]:labels;
  const docs=[...new Set(results.rows.flatMap(row=>row.docs))]
    .filter(doc=>doc.from<=ctx.month && ctx.month<=doc.to);
  return {...f,...results,labels,columns,docs,totals};
}

function exportVariance({csv,tr,state},report) {
  const {columns,scopes,key,rows,totals,labels,options}=report;
  const scale=moneyScale(state);
  const headers=[scopes.get(key),tr('الحساب'),...columns.flatMap((label,i)=>headings(tr).map(text=>
    text+' · '+label+(options.cumulative && i<labels.length?' · '+tr('تراكمي'):'')))];
  return csv('budget-variance',headers,rows.map(row=>[
    targetName(report,row.target),accountName(state,row.account),
    ...(totals?[...row.values,row.total]:row.values).flatMap(value=>
      [value.budget/scale,value.actual/scale,value.variance/scale]),
  ]));
}

function span(report,index) {
  const period=report.periods[index];
  return {from:report.options.cumulative || !period ? report.from:period.from,to:period?.to || report.to};
}

// A report may run beyond the workspace month. Open the ledger for its
// own date range, leaving the report URL intact for Back and new tabs.
function ledgerLink(ctx,report,row,range,label,voucher) {
  const {E,tr,state,today}=ctx;
  const start=range.from+'-01',stop=monthEnd(range.to);
  const glFrom=state.start>start?state.start:start;
  const last=today?.() || stop;
  const glTo=stop>last?last:stop;
  if (glFrom>glTo) return E(label);
  const filters=new URLSearchParams({desk:'professional',account:row.account,from:glFrom.slice(0,7),glFrom,glTo,
    month:glTo.slice(0,7),groupBy:'none',glFlags:'defaultBook,noOpening,noCurrentClosing,noPriorClosing'});
  if (voucher) filters.set('voucher',voucher);
  if (report.key==='project') filters.set('glMulti',JSON.stringify({project:[row.target]}));
  else filters.set(report.key,row.target);
  return '<a class="acc-link" title="'+E(tr('دفتر الأستاذ العام'))+'" href="'+E('/accounts/general-ledger?'+filters)+'">'+E(label)+'</a>';
}

function matrix(ctx,r) {
  const {E,tr,M,state,link}=ctx;
  const axis=r.scopes.get(r.key);
  const heads=headings(tr);
  const head='<thead><tr><th scope="col" rowspan="2">'+E(axis)+'</th><th scope="col" rowspan="2">'+
    E(tr('الحساب'))+'</th>'+r.columns.map((label,i)=>'<th scope="colgroup" colspan="3"'+
      (i===r.labels.length?' class="bv-total"':'')+'>'+E(label)+'</th>').join('')+
    '</tr><tr>'+r.columns.map(()=>heads.map(text=>'<th scope="col">'+E(text)+'</th>').join('')).join('')+'</tr></thead>';
  const body=r.rows.map((row,index)=>{
    const target=targetName(r,row.target);
    const account=accountName(state,row.account);
    const budgetLinks=row.docs.filter(doc=>!r.docs.includes(doc)).map(doc=>link('budgets',doc.code,{bdTerm:doc.code})).join('، ');
    const targetLink=r.options.against==='center'?link('cost-centers',target,{}):
      r.options.against==='dimension'?link('settings',target,{section:'accounting-dimension'}):E(target);
    const cells=(r.totals?[...row.values,row.total]:row.values).map((v,i)=>{
      const label=tr('تفاصيل المبلغ الفعلي')+' · '+target+' · '+account+' · '+r.columns[i];
      return '<td class="bv-budget"><span class="bv-period">'+E(r.columns[i])+'</span>'+
        '<span class="bv-amount" data-label="'+E(heads[0])+'">'+M(v.budget)+'</span></td>'+
        '<td class="bv-actual" data-label="'+E(heads[1])+'">'+
        '<button type="button" data-action="acc-bv-actual" data-value="'+index+'-'+i+'" title="'+E(label)+
        '" aria-label="'+E(label)+'">'+M(v.actual)+'</button></td>'+
        '<td class="bv-variance" data-label="'+E(heads[2])+'">'+signed(M,v.variance)+'</td>';
    }).join('');
    return '<tr data-target="'+E(row.target)+'" data-account="'+E(row.account)+'"><th scope="row">'+
      targetLink+'<small>'+budgetLinks+'</small></th><td>'+ledgerLink(ctx,r,row,r,account)+'</td>'+cells+'</tr>';
  }).join('');
  return '<div class="bv-scroll" tabindex="0" role="region" aria-label="'+E(tr('انحراف الميزانية'))+'">'+
    '<table class="bv-matrix">'+head+'<tbody>'+body+'</tbody></table></div>';
}

// Keep all columns in CSV. Fold wide reports by period for paper.
function paper({E,tr,M,state},r) {
  if (r.columns.length<=2) return '';
  const heads=[r.scopes.get(r.key),tr('الحساب'),tr('الفترة'),...headings(tr)];
  return '<table class="bv-paper"><thead><tr>'+heads.map(h=>'<th>'+E(h)+'</th>').join('')+'</tr></thead><tbody>'+
    r.rows.map(row=>(r.totals?[...row.values,row.total]:row.values).map((v,i)=>
      '<tr><td>'+E(targetName(r,row.target))+'</td><td>'+E(accountName(state,row.account))+'</td><td>'+E(r.columns[i])+
      '</td><td>'+M(v.budget)+'</td><td>'+M(v.actual)+'</td><td>'+signed(M,v.variance)+'</td></tr>').join('')).join('')+
    '</tbody></table>';
}

export function varianceReport(ctx,exporting=false) {
  const {tr,E,M,panel,btn,link,state}=ctx;
  const r=varianceData(ctx);
  if (exporting) {
    if (r.error) return ctx.toast?.(r.error,true);
    return exportVariance(ctx,r);
  }
  const prefix='<div class="bv-report">'+varianceControls(ctx,r);
  const tools=link('budgets',tr('الميزانيات'),{},'btn small')+
    link('budget',tr('الأهداف الشهرية'),{section:'budget-plan'},'btn small')+
    btn(tr('مشاركة'),'acc-bv-share','','small');
  if (r.error || !r.rows.length) return prefix+
    panel(tr('انحراف الميزانية'),'',r.error?'<p role="alert" class="bad">'+E(r.error)+'</p>':
      '<p class="bv-empty">'+E(tr('لا توجد ميزانيات معتمدة ضمن الفترة والأبعاد المحددة.'))+'</p>',tools)+'</div>';
  const {options,scopes,key,rows}=r;
  const note=[scopes.get(key),frequencies(tr)[options.period],options.cumulative && tr('تراكمي'),
    options.targets.map(id=>r.entries.get(id)).join('، '),baseCurrency(state)].filter(Boolean).join(' · ');
  const budget=rows.reduce((sum,row)=>sum+row.total.budget,0);
  const actual=rows.reduce((sum,row)=>sum+row.total.actual,0);
  const metrics='<div class="bv-summary">'+[[tr('إجمالي الميزانية'),M(budget)],[tr('إجمالي الفعلي'),M(actual)],
    [tr('إجمالي الانحراف'),signed(M,budget-actual)]].map(([label,value])=>'<div><span>'+E(label)+
      '</span><strong>'+value+'</strong></div>').join('')+'</div>';
  const summary=panel(tr('مقارنة الفترات'),note,metrics,tools);
  const explanation=tr('الانحراف يساوي الميزانية ناقص الفعلي. اضغط المبلغ الفعلي لمراجعة قيوده.');
  const table=panel(tr('انحراف الميزانية')+' · '+rows.length,explanation,matrix(ctx,r)+paper(ctx,r));
  return prefix+summary+varianceChart(ctx,r.labels,r.chart)+table+commitmentSummary(ctx,r.docs)+'</div>';
}

export function varianceAction(ctx,action,button,value) {
  const {state,E,tr,M,dialog,table}=ctx;
  if (action==='acc-bv-selected' || action==='acc-bv-clear') {
    const picker=button.closest('.bv-picker');
    if (action==='acc-bv-clear') {
      for (const input of picker.querySelectorAll('[name=bvTarget]')) input.checked=false;
      const search=picker.querySelector('input[type=search]');
      search.value='';
      varianceInput(search,ctx);
    }
    picker.open=false;
    picker.querySelector('summary').focus();
    return;
  }
  if (action==='acc-bv-share') return shareDocument(ctx,tr('انحراف الميزانية'),location.href);
  const r=varianceData(ctx);
  if (action==='acc-bv-commitments') return commitmentSummary(ctx,r.docs,true);
  if (action!=='acc-bv-actual') return;
  const [index,column]=value.split('-').map(Number);
  const row=r.rows[index];
  if (!row || !r.columns[column]) return;
  const range=span(r,column);
  const lines=matchingActuals(r.source,r.options,row.target,row.account,range.from,range.to);
  const records=lines.map(line=>[E(line.date),ledgerLink(ctx,r,row,{from:line.date.slice(0,7),to:line.date.slice(0,7)},line.ref,line.ref),
    E(line.center || '—'),E(line.book || '—'),M(line.amount)]);
  const dates=range.from===range.to?ctx.monthName(range.from):ctx.monthName(range.from)+' – '+ctx.monthName(range.to);
  dialog(tr('تفاصيل المبلغ الفعلي'),[targetName(r,row.target),accountName(state,row.account),dates].join(' · '),
    '<div class="bv-detail">'+table([tr('التاريخ'),tr('المرجع'),tr('مركز التكلفة'),tr('الدفتر المالي'),tr('الفعلي')],records,
      {total:[E(tr('الإجمالي')),'','','',M(lines.reduce((sum,line)=>sum+line.amount,0))]})+'</div>');
}
