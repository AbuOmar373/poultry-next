import {companyAccountOptions} from '../../../public/company-accounts.js';
import {dimensionPreview} from '../../../public/stock-inventory-dimensions.js';
import {moneyScale} from '../../../public/base-currency.js';
import {stockControls} from './shared.js';

const kind='stock-dimension-posting',prefix='stock-inventory-dimension-';
const title=tr=>tr('الترحيل التلقائي لفروق التقييم');

export function createDimensionPosting(ui) {
  const {model,format:{E,M,F,today},i18n:{tr},fields,permissions:{owner}}=ui;
  const {btn,panel,table,itemName,locName,csv}=ui.widgets;
  const {rows,attrs,asOf,matches}=stockControls(ui);
  const policies=()=>rows('dimension-posting').sort((a,b)=>a.date.localeCompare(b.date));
  const active=()=>policies().find(r=>!r.stopDate);
  const axes=()=>rows('inventory-dimension');
  const axisName=id=>axes().find(r=>r.code===id)?.name || id;
  const accountName=code=>code+' · '+(model.state.accounts[code]?.[0] ?? '');
  const phases=()=>({start:tr('تسوية الافتتاح'),stop:tr('عكس الرصيد'),movement:tr('حركة مخزون')});

  function controls(axis) {
    const current=active();
    if (current) {
      const text=[title(tr),axisName(current.dimension),current.date,accountName(current.account)].join(' · ');
      return '<span class="caption">'+E(text)+'</span>'+
        (owner() && !current.futureActivity?btn(tr('إيقاف الترحيل'),prefix+'stop',current.code,'small danger'):'');
    }
    return owner() && !axis.disabled?(axis.validateNegative?
      btn(title(tr),prefix+'start',axis.code,'small'):
      '<span class="caption">'+E(tr('فعّل منع الرصيد السالب قبل الترحيل التلقائي.'))+'</span>'):'';
  }

  function history(axis,params,from,to,exporting) {
    const {state}=model;
    const name=code=>axis.options.find(o=>o.code===code)?.name || code || tr('بدون');
    const accounts=policies().filter(p=>p.dimension===axis.code);
    const data=state.journal.flatMap(r=>r.dimensionPosting?[r.dimensionPosting]:[]).filter(p=>
      p.dimension===axis.code && from<=p.date && p.date<=to &&
      (!params.get('item') || p.item===params.get('item')) && (!params.get('location') || p.location===params.get('location')) &&
      (!params.get('tag') || (p.tag || ':none')===params.get('tag')) && params.get('source')!=='rejected' &&
      matches(params,p.ref,p.policy,p.item,itemName(p.item),locName(p.location),name(p.tag),p.account));
    const heads=[tr('التاريخ'),tr('المرجع'),tr('العملية'),tr('الصنف'),tr('المستودع'),axis.name,
      tr('حساب المخزون'),tr('حساب التسوية'),tr('مدين المخزون'),tr('دائن المخزون')];
    if (exporting) return csv('dimension-postings-'+axis.code,heads,data.map(p=>[p.date,p.ref,
      phases()[p.boundary || 'movement'],p.item,p.location,name(p.tag),p.stock,p.account,
      Math.max(0,p.amount)/moneyScale(state),Math.max(0,-p.amount)/moneyScale(state)]));
    const periods=accounts.map(p=>[E(p.code),E(p.date),E(p.stopDate || '—'),E(accountName(p.account)),
      E(p.startedBy),E(p.note || '—'),E(p.stoppedBy || '—'),E(p.reason || '—')]);
    return panel(tr('قيود فروق الأبعاد')+' · '+F(data.length),tr('صافي تسوية المخزون')+' · '+M(data.reduce((n,p)=>n+p.amount,0)),
      table(heads,data.map(p=>[E(p.date),ui.stock.link('stock-ledger',p.ref,{item:p.item,ref:p.ref,from,to},'stock-text'),
        E(phases()[p.boundary || 'movement']),E(itemName(p.item)),E(locName(p.location)),E(name(p.tag)),
        E(accountName(p.stock)),E(accountName(p.account)),M(Math.max(0,p.amount)),M(Math.max(0,-p.amount))]),
      {mobileLabels:true,empty:tr('لا توجد تسويات في الفترة المحددة')}),btn(tr('تصدير CSV'),prefix+'export','','small','download')+
      btn(tr('طباعة'),'stock-print','','small','print'))+
      panel(title(tr),axis.name,table([tr('المرجع'),tr('تاريخ البدء'),tr('تاريخ الإيقاف'),tr('حساب التسوية'),
        tr('المستخدم'),tr('الملاحظة'),tr('أوقفه'),tr('السبب')],periods,{mobileLabels:true,empty:tr('لم يُفعّل الترحيل لهذا البُعد.')}));
  }

  function dialog(id,key) {
    if (!owner()) return;
    const stopping=id===prefix+'stop',policy=active();
    const axis=axes().find(r=>r.code===(stopping?policy?.dimension:key));
    if (!axis || stopping && (policy?.code!==key || policy.futureActivity) || !stopping && policy) return;
    const {state}=model;
    const account=state.professional.find(r=>r.kind==='company')?.stockAdjustmentAccount || '515';
    const day=asOf()<today()?asOf():today();
    const choices=companyAccountOptions(state,'stockAdjustmentAccount');
    const inputs=[{...fields.df('date',tr('تاريخ السريان'),day),min:state.start,max:day},
      ...(stopping?[]:[fields.sf('account',tr('حساب التسوية'),choices,account)]),
      {...fields.tf(stopping?'reason':'note',stopping?tr('السبب'):tr('الملاحظة'),'',stopping),full:true,maxLength:500}];
    const hint=stopping?tr('يُعكس الفرق المتبقي في تاريخ الإيقاف وتبقى القيود السابقة محفوظة.'):
      tr('يسري الترحيل على جميع الأصناف والمستودعات لبُعد واحد. تُسوّى الفروق القائمة في بداية التاريخ المحدد، ثم مع كل حركة.');
    fields.dialog((stopping?tr('إيقاف الترحيل'):title(tr))+' · '+axis.name,axis.code,
      fields.formHTML(id,inputs,'<div class="stock-order-preview"><p>'+E(hint)+'</p><div data-dimension-preview aria-live="polite"></div></div>',
        attrs(stopping?policy:null)));
    const form=document.getElementById(id);
    form.postingAxis=axis;
    form.previousPolicy=policies().at(-1)?.code ?? '';
    const input=form.elements.date;
    const preview=event=>{
      if (event && event.type!=='draft-restored' && event.target!==input) return;
      const target=form.querySelector('[data-dimension-preview]');
      input.setCustomValidity('');
      const valid=input.value && (!stopping || input.value>policy.date) && input.value<=asOf() &&
        (!state.closedThrough || input.value>state.closedThrough);
      if (!valid) {
        const message=tr('اختر تاريخًا مفتوحًا ضمن الفترة المعروضة وبعد بدء الترحيل عند إيقافه.');
        input.setCustomValidity(message);
        target.textContent=message;
        return;
      }
      form.postingPreview=dimensionPreview(state,{dimension:axis.code,date:input.value,through:asOf(),stop:stopping});
      const {opening,debit,credit,through}=form.postingPreview;
      target.innerHTML=ui.widgets.list([[stopping?tr('عكس الرصيد'):tr('تسوية الافتتاح'),M(opening)],
        [tr('مدين المخزون'),M(debit)],[tr('دائن المخزون'),M(credit)],
        [tr('صافي الأثر حتى')+' '+E(through),M(debit-credit)+' '+E(state.baseCurrency)]]);
    };
    for (const event of ['input','change','draft-restored']) form.addEventListener(event,preview);
    preview();
  }

  function submit(form,raw) {
    if (!owner()) return;
    const stopping=form.id===prefix+'stop';
    const axis=form.postingAxis;
    const values=stopping?{action:'stop',date:raw.date,reason:raw.reason}:
      {action:'start',dimension:axis.code,dimensionVersion:axis.version,date:raw.date,account:raw.account,
        previous:form.previousPolicy,note:raw.note};
    return ui.stock.save({kind,code:stopping?form.dataset.original:fields.newRef('DVP'),
      version:Number(form.dataset.version),values:{...values,preview:form.postingPreview}});
  }
  return {controls,history,dialog,submit};
}
