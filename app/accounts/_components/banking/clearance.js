import {clearanceRows,clearanceSnapshot} from '../../../../public/bank-clearance.js';
import {referencePeriod} from '../../../../public/bank-filters.js';
import {matchesSearch} from '../../../../public/search-text.js';
import {bankMoney} from './review.js';
import {lineLabel} from './distribution.js';

const action='acc-br-dates';
const selections=()=>[...document.querySelectorAll('[data-br-date-select]')];
const title=tr=>tr('تحديث تواريخ المطابقة');
const rowName=(tr,row)=>lineLabel(tr,row.transactionRef,row.lineNo);

export function render(ctx,f,exporting) {
  const {tr,E,state,params,btn,panel,table}=ctx;
  const c=f.selected;
  if (!c) return exporting?ctx.toast(tr('اختر الحساب المصرفي'),true):
    panel(title(tr),'',E(tr('اختر الحساب المصرفي')));
  const dates=referencePeriod(params);
  const scope={...c.fxAccount?{fxAccount:c.fxAccount}:{cashAccount:c.cashAccount},currency:c.currency,
    precision:c.precision,from:dates?.referenceFrom || f.from,to:dates?.referenceTo || f.to,
    basis:params.get('brBasis')==='reference'?'reference':'posting',
    includeCleared:params.get('brCleared')==='1',includeInvoices:params.get('brInvoices')==='1'};
  const term=params.get('brTerm') || params.get('bfTerm');
  const rows=clearanceRows(state,scope).filter(r=>matchesSearch(term,r.transactionRef,r.header,r.party,r.number,r.clearanceRef));
  const heads=[tr('تاريخ الترحيل'),tr('نوع المستند'),tr('المرجع'),tr('الطرف'),tr('الرقم المرجعي'),
    tr('تاريخ المرجع'),tr('مدين'),tr('دائن'),tr('تاريخ المطابقة')];
  const type=r=>ctx.TYPE[r.type] || r.type;
  if (exporting) return ctx.csv('bank-clearance',[...heads,tr('رمز العملة'),tr('مرجع المطابقة')],
    rows.map(r=>[r.postingDate,type(r),rowName(tr,r),r.party,r.number,r.referenceDate,
      Math.max(0,r.amount)/10**c.precision,Math.max(0,-r.amount)/10**c.precision,r.previousDate || '',c.currency,r.clearanceRef || '']));
  const closed=state.closedThrough || '';
  const limit=state.mode==='live'?ctx.today():'2099-12-31';
  let editable=0;
  const lines=rows.map((r,i)=>{
    const locked=c.disabled?tr('معطّل'):r.allocated?tr('افصل المطابقات أولًا'):
      r.previousDate && r.previousDate<=closed?tr('فترة مقفلة'):!r.previousDate && r.earliest>limit?tr('لم يحن الاستحقاق'):'';
    const choose=locked?'':'<input type="checkbox" data-br-date-select="'+i+'" aria-label="'+E(rowName(tr,r))+
      '" value="'+E(JSON.stringify(r))+'">';
    if (!locked) editable++;
    return [choose,E(r.postingDate),E(type(r)),btn(rowName(tr,r),'detail',r.transactionRef,'small ghost'),
      E(r.party || '—'),E(r.number || '—'),E(r.referenceDate || '—'),bankMoney(ctx,c,Math.max(0,r.amount)),
      bankMoney(ctx,c,Math.max(0,-r.amount)),E(r.previousDate || '—'),
      locked?E(locked):btn(tr('تعديل'),action,String(i),'small')];
  });
  const tools=editable?btn(tr('تحديد الكل'),action,'all','small')+btn(title(tr),action,'','small primary'):'';
  return panel(title(tr),[c.label,tr('الحركات')+' · '+rows.length].join(' · '),
    '<div data-br-dates="'+E(JSON.stringify(scope))+'">'+table(['',...heads,''],lines,
      {empty:tr('لا توجد حركات في الفترة')})+'</div>',tools);
}

export function open(ctx,key,source) {
  if (key!==action) return;
  const {tr,E,state,dialog,formHTML,df,tf,table}=ctx;
  const inputs=selections();
  if (source==='all') {
    const reset=inputs.some(i=>i.checked);
    inputs.forEach((i,index)=>{i.checked=!reset && index<100;});
    if (!reset && inputs.length>100) ctx.toast(tr('اختر من حركة واحدة إلى 100 حركة للمطابقة.'),true);
    return;
  }
  const rows=inputs.filter(i=>source?i.dataset.brDateSelect===source:i.checked).map(i=>JSON.parse(i.value));
  if (!rows.length || rows.length>100) return ctx.toast(tr('اختر من حركة واحدة إلى 100 حركة للمطابقة.'),true);
  const scope=JSON.parse(document.querySelector('[data-br-dates]').dataset.brDates);
  const after=state.closedThrough?new Date(Date.parse(state.closedThrough)+86400000).toISOString().slice(0,10):state.start;
  const limit=state.mode==='live'?ctx.today():'2099-12-31';
  const common=rows.map(r=>r.earliest).concat(after,scope.to).sort().at(-1);
  const fields=[{...df('date',tr('تاريخ موحّد'),common>limit?limit:common,false),min:after,max:limit},
    {...tf('reason',tr('سبب التعديل أو الإلغاء'),'',false),maxLength:500}];
  const buttons='<div class="actions"><button type="button" class="btn small" data-br-apply>'+E(tr('تطبيق التاريخ'))+
    '</button><button type="button" class="btn small" data-br-unset>'+E(tr('مسح التواريخ'))+'</button></div>';
  const list=table([tr('المرجع'),tr('تاريخ الترحيل'),tr('تاريخ المرجع'),tr('المبلغ'),tr('تاريخ المطابقة'),tr('التاريخ الجديد')],
    rows.map((r,i)=>[E(rowName(tr,r)),E(r.postingDate),E(r.referenceDate || '—'),bankMoney(ctx,scope,r.amount),
      E(r.previousDate || '—'),'<input type="date" aria-label="'+E(rowName(tr,r))+'" data-br-date name="day'+i+
      '" min="'+E(after>r.earliest?after:r.earliest)+'" max="'+E(limit)+'" value="'+E(r.previousDate || '')+'">']));
  const hint=tr('طبّق تاريخًا موحّدًا أو عدّل كل صف. مسح تاريخ سابق يلغي مطابقته عند الحفظ.');
  const attrs='data-scope="'+E(JSON.stringify(scope))+'" data-items="'+E(JSON.stringify(rows.map(clearanceSnapshot)))+'"';
  dialog(title(tr),scope.currency+' · '+rows.length,formHTML(action,fields,buttons+'<p class="caption">'+E(hint)+'</p>'+list,attrs));
  const form=document.getElementById(action);
  const controls=[...form.querySelectorAll('[data-br-date]')];
  const refresh=()=>{
    const changed=payload(form,{})[1].entries;
    const reason=form.elements.reason;
    reason.required=changed.some(e=>e.previousDate);
    reason.closest('.field').hidden=!reason.required;
    form.querySelector('[type=submit]').disabled=!changed.length;
  };
  form.querySelector('[data-br-apply]').addEventListener('click',()=>{
    const date=form.elements.date;
    if (!date.value || !date.reportValidity()) return;
    for (const input of controls) input.value=date.value;
    refresh();
  });
  form.querySelector('[data-br-unset]').addEventListener('click',()=>{
    for (const input of controls) input.value='';
    refresh();
  });
  form.addEventListener('input',refresh);
  refresh();
}

export function payload(form,raw) {
  const scope=JSON.parse(form.dataset.scope);
  const rows=JSON.parse(form.dataset.items);
  const entries=rows.map((snapshot,i)=>({...snapshot,date:form.elements['day'+i].value || null}))
    .filter(e=>e.date!==e.previousDate);
  return ['accounting/bank-clearance',{...scope,entries,reason:raw.reason}];
}
