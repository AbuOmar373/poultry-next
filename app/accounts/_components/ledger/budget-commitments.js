import { baseCurrency, moneyScale } from '../../../../public/base-currency.js';
import { commitmentPrice, projectedCommitments } from '../../../../public/budget-commitments.js';
import { budgetUsageIndex } from '../../../../public/budget-controls.js';

const policy=state=>state.professional?.find(row=>row.kind==='budget-policy');
const roles=tr=>[['',tr('بدون استثناء')],['owner',tr('المالك')],['accountant',tr('المحاسب')]];
const types=tr=>({request:tr('طلب مواد'),order:tr('أمر شراء')});
const commitments=state=>projectedCommitments(state).filter(row=>row.kind==='budget-commitment' && row.date.slice(0,7)<=state.month);

export function commitmentPanel(ctx) {
  const {state,isOwner,tr,E,panel,table,M,btn,month,monthName,link}=ctx;
  const role=policy(state)?.exceptionRole || '';
  const tools=(isOwner?btn(tr('صلاحية التجاوز'),'acc-bcommit-policy','','small'):'')+
    link('budget',tr('الأهداف الشهرية'),{section:'budget-plan'},'btn small');
  const list=commitments(state).sort((a,b)=>b.date.localeCompare(a.date));
  const rows=list.map(row=>{
    const closed=row.closed && row.closedDate.slice(0,7)<=month;
    const source=row.rateRef || (row.qty && Number(row.qty)!==1)
      ? '<br><small><bdi>'+E(row.qty+' × '+row.price+' '+row.currency+(row.rateRef?' · '+row.fxRate:''))+'</bdi></small>' : '';
    return [E(row.date),link('budgets',row.budget,{bdTerm:row.budget}),E(types(tr)[row.type]),E(row.reference),M(row.amount)+source,
      M(row.fulfilled),M(row.remaining),closed?E(tr('مغلق')):!row.remaining?E(tr('مكتمل')):
        row.closed?E(row.closedDate):btn(tr('إغلاق المتبقي'),'acc-bcommit-close',row.code,'small ghost')];
  });
  const content=rows.length?table([tr('التاريخ'),tr('الميزانية'),tr('النوع'),tr('المرجع'),tr('المبلغ'),tr('المنفذ'),
    tr('المتبقي'),tr('الحالة')],rows):'<p class="muted">'+E(tr('فعّل رقابة الطلبات أو الأوامر ثم أضف الالتزام من الميزانية المعتمدة.'))+'</p>';
  const info=monthName(month)+' · '+tr('صلاحية التجاوز')+' · '+roles(tr).find(([key])=>key===role)[1];
  return panel(tr('التزامات الشراء'),info,content,tools);
}

export function variancePanel(ctx,exporting) {
  const {state,tr,E,M,month,monthName,link,panel,table,csv}=ctx;
  const docs=(state.professional ?? []).filter(row=>row.kind==='budget-document' && row.status==='submitted' &&
    row.from<=month && row.to>=month);
  if (!docs.length) return '';
  const usage=budgetUsageIndex(state,docs);
  const headers=[tr('الميزانية'),tr('الحساب'),tr('الميزانية حسب'),tr('المخصص حتى الشهر'),tr('الفعلي'),
    tr('طلبات المواد'),tr('أوامر الشراء'),tr('الانحراف'),tr('المتبقي بعد الالتزامات')];
  const rows=docs.map(doc=>{
    const {allocated,actual,combined,requested,ordered}=usage(doc,month);
    const income=state.accounts[doc.account][1]==='income';
    const amounts=[allocated,actual,requested,ordered,income?actual-allocated:allocated-actual,allocated-combined];
    const target=[doc.dimension || (doc.against==='center'?tr('مركز التكلفة'):tr('المشروع')),doc.target].join(' · ');
    if (exporting) return [doc.code,doc.account,target,...amounts.map(n=>n/moneyScale(state))];
    return [link('budgets',doc.code,{bdTerm:doc.code}),E(doc.account),E(target),...amounts.map(n=>M(n))];
  });
  if (exporting) return csv('budget-variance',headers,rows) ?? true;
  return panel(tr('انحراف الميزانية'),monthName(month)+' · '+baseCurrency(state),table(headers,rows),
    link('budgets',tr('الميزانيات'),{},'btn small'));
}

export function open(ctx,id,value) {
  const {state,tr,E,tf,nf,df,sf,defaultDate,formHTML,dialog,M}=ctx;
  let title,help,fields,record;
  if (id==='acc-bcommit-policy') {
    record=policy(state);
    title=tr('صلاحية التجاوز');
    help=tr('يتلقى صاحب الدور المحدد تحذيرًا عند التجاوز ويمكنه إتمام العملية.');
    fields=[{...sf('exceptionRole',tr('الدور'),roles(tr).slice(1),record?.exceptionRole || '',false),emptyLabel:tr('بدون استثناء')}];
  } else if (id==='acc-bcommit-close') {
    record=commitments(state).find(row=>row.code===value);
    title=tr('إغلاق المتبقي');
    help=record.reference+' · '+tr('المتبقي')+' '+M(record.remaining);
    fields=[df('date',tr('تاريخ الإغلاق'),defaultDate('expense'))];
  } else {
    const doc=state.professional.find(row=>row.kind==='budget-document' && row.code===value);
    const options=Object.entries(types(tr)).filter(([key])=>doc.controls[key]);
    const requests=commitments(state).filter(row=>row.type==='request' && row.remaining && !row.closed &&
      row.account===doc.account && row.against===doc.against && row.target===doc.target && row.dimension===doc.dimension);
    title=tr('إضافة التزام');
    help=tr('استخدم مرجع أمر الشراء نفسه في فاتورة الشراء أو رقم مستند المصروف لخصم المنفذ تلقائيًا.');
    fields=[sf('type',tr('النوع'),options,options[0][0]),
      df('date',tr('التاريخ'),defaultDate('expense')),
      {...tf('reference',tr('المرجع'),'',false),maxLength:80},
      nf('qty',tr('الكمية'),'1','0.001',0.001),nf('amount',tr('سعر الوحدة'),'','0.0001',0.0001)];
    const rates=(state.fx?.rates ?? []).filter(r=>['market','buy'].includes(r.purpose)).sort((a,b)=>b.date.localeCompare(a.date));
    if (rates.length) fields.push({...sf('rateRef',tr('سعر الصرف'),rates.map(r=>[r.ref,
      r.currency+' · '+r.fxRate+' · '+r.date+' · '+r.ref]),'',false),emptyLabel:baseCurrency(state)});
    if (requests.length) fields.push({...sf('request',tr('طلب مواد'),
      requests.map(r=>[r.code,r.reference+' · '+M(r.remaining)]),'',false),emptyLabel:tr('بدون')});
  }
  const attrs='data-code="'+E(record?.code || '')+'" data-budget="'+E(value || '')+'" data-version="'+(record?.version || 0)+'"';
  const extra='<div class="callout">'+E(help)+'</div>'+(id==='acc-bcommit-new'?'<output data-commitment-total aria-live="polite"></output>':'');
  dialog(title,state.name+' · '+(value || baseCurrency(state)),formHTML(id,fields,extra,attrs));
  const form=document.getElementById(id);
  if (id==='acc-bcommit-new') {
    const sync=()=>{
      const f=form.elements;
      if (f.request) f.request.disabled=f.type.value!=='order';
      const value=commitmentPrice(state,Object.fromEntries(new FormData(form)));
      const output=form.querySelector('[data-commitment-total]');
      output.textContent=tr('المبلغ')+' · '+baseCurrency(state)+' · '+(value?M(value.amount):'—');
    };
    form.addEventListener('input',sync);
    form.addEventListener('change',sync);
    form.addEventListener('draft-restored',sync);
    sync();
  }
}

export function payload(form,raw) {
  const {version,code,budget}=form.dataset;
  const policy=form.id==='acc-bcommit-policy';
  const kind=policy?'budget-policy':'budget-commitment';
  const values=policy?{exceptionRole:raw.exceptionRole}:form.id==='acc-bcommit-close'?{action:'close',date:raw.date}:
    {budget,date:raw.date,reference:raw.reference,type:raw.type,amount:raw.amount,qty:raw.qty,rateRef:raw.rateRef,request:raw.type==='order'?raw.request:''};
  return ['accounting/professional',{kind,code:policy?kind:code,version:Number(version),values}];
}
