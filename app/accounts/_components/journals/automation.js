import {baseCurrency,currencyStep,moneyScale} from '../../../../public/base-currency.js';
import {accountLabel} from '../ledger/account-scope.js';

const frequency = tr=>({
  daily:tr('يوميًا'),weekly:tr('أسبوعيًا'),fortnightly:tr('كل أسبوعين'),monthly:tr('شهريًا'),
  quarterly:tr('كل ثلاثة أشهر'),half_yearly:tr('كل ستة أشهر'),yearly:tr('سنويًا'),
});
const outputs = tr=>({save:tr('حفظ كمسودة'),submit:tr('اعتماد تلقائي')});
const targets = state=>state.journalAutomation?.targets ?? [];
const label = company=>[company.label,company.id,company.currency].join(' · ');
const later = day=>new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const scheduleState = (tr,r)=>r.failed ? tr('تعذر التنفيذ') : !r.next ? tr('مكتمل') : r.enabled ? tr('نشط') : tr('متوقف');
const chooseTarget = ({state,tr,sf},current,required=false)=>{
  const choices=targets(state).map(r=>[r.id,label(r)]);
  if (current && !choices.some(([id])=>id===current)) choices.push([current,current+' · '+tr('غير متاح')]);
  return {...sf('otherCompany',tr('الشركة المقابلة'),choices,current,required),full:true,
    emptyLabel:required?tr('— اختر —'):tr('اختيار الشركة بعد الاعتماد')};
};

export function companyField(ctx,source) {
  const {tr,field,E}=ctx;
  return '<div class="je-company" hidden>'+field(chooseTarget(ctx,source.target))+
    '<p class="caption">'+E(tr('عند تحديد شركة، يُرحّل القيد المقابل تلقائيًا عند الاعتماد وفق تفويض الشركة المستقبلة.'))+'</p></div>';
}

export function automationDetails(ctx,r) {
  const {tr,E,btn,state}=ctx;
  if (!r.manual || r.kind!=='posted' || r.reversedBy) return '';
  if (r.pair) return '<p class="je-connection">'+E(r.pair.direction==='sent'?tr('أُرسل القيد المقابل'):tr('قيد وارد من شركة أخرى'))+
    ' · '+E(r.pair.company)+' · '+E(r.pair.otherRef)+'</p>';
  const action=(text,key)=>btn(text,'acc-journals-'+key,r.ref,'small');
  if (r.voucherType==='intercompany')
    return targets(state).length ? action(tr('إنشاء القيد المقابل'),'pair') :
      '<p class="caption">'+E(tr('يلزم تفويض من مالك الشركة المستقبلة لرمز مزرعتك.'))+' '+E(ctx.tenant)+'</p>';
  if (!['journal','cash','bank','card','contra','excise','exchange_gain_loss','deferred_revenue','deferred_expense'].includes(r.voucherType)) return '';
  return '<div class="actions">'+action(tr('التكرار المجدول'),'repeat')+
    (r.rule ? '<strong>'+E(scheduleState(tr,r.rule))+' · '+E(r.rule.next || r.rule.lastDate)+'</strong>'+switches(ctx,r.rule):'')+'</div>';
}

function switches({tr,btn},r) {
  if (!r.next) return '';
  const toggle=(text,action)=>btn(text,'acc-journals-'+action,r.source,'small');
  return (r.enabled?toggle(tr('إيقاف التكرار'),'pause'):'')+
    (r.failed || !r.enabled?toggle(r.failed?tr('إعادة المحاولة'):tr('استئناف التكرار'),'resume'):'');
}

function dashboard(ctx) {
  const {tr,E,state,dialog,tenant,table,btn,M,isOwner}=ctx;
  const {grants=[],pairs=[],repeats=[],targets=[]}=state.journalAutomation ?? {};
  const part=(name,cols,rows)=>'<h3>'+E(name)+'</h3>'+table(cols,rows,{compact:true});
  const rows=repeats.map(r=>[E(r.source),E(frequency(tr)[r.frequency]),E(outputs(tr)[r.output]),
    E(r.next || '—'),E(r.lastRef || '—'),E(r.count),E(scheduleState(tr,r)),
    btn(tr('تعديل'),'acc-journals-repeat',r.source,'small')+switches(ctx,r)]);
  const receiving=grants.map(g=>[E(g.sender),E(g.debit),E(g.credit),M(g.limit),E(g.expires),
    E(g.enabled && g.expires>=ctx.today()?tr('نشط'):tr('متوقف')),
    btn(tr('تعديل'),'acc-journals-grant',g.sender,'small')+
      (g.enabled?btn(tr('إيقاف التفويض'),'acc-journals-revoke',g.sender,'small danger'):'')]);
  dialog(tr('التكرار والقيود بين الشركات'),tr('رمز المزرعة')+' · '+tenant,
    part(tr('التكرار المجدول'),[tr('المرجع'),tr('التكرار'),tr('الإجراء'),tr('الموعد التالي'),tr('آخر قيد'),
      tr('عدد القيود'),tr('الحالة'),''],rows)+
    '<p class="caption">'+E(tr('لإعداد التكرار، افتح بيان قيد معتمد واختر التكرار المجدول.'))+'</p>'+
    '<h3>'+E(tr('الشركات المستقبلة'))+'</h3><p>'+E(targets.map(label).join('، ') || tr('لا يوجد تفويض ساري.'))+'</p>'+
    (isOwner?btn(tr('تفويض شركة مرسلة'),'acc-journals-grant','','primary','plus')+
      part(tr('تفويضات الاستقبال'),[tr('الشركة المرسلة'),tr('مدين'),tr('دائن'),tr('الحد اليومي'),tr('ينتهي في'),tr('الحالة'),''],receiving):'')+
    (pairs.length?part(tr('القيود بين الشركات'),[tr('التاريخ'),tr('المرجع'),tr('الشركة المقابلة'),tr('القيد المقابل')],
      pairs.map(p=>[E(p.date),E(p.ref),E(p.company),E(p.otherRef)])):''));
}

export const automationActions=['automation','repeat','pause','resume','grant','revoke'];
export function openAutomation(ctx,name,ref,row) {
  const {state,tr,E,tf,nf,df,sf,formHTML,dialog,today}=ctx;
  const {grants=[],repeats=[]}=state.journalAutomation ?? {};
  if (name==='automation') return dashboard(ctx);
  const id='acc-journals-'+name;
  function show(title,caption,fields,data,hint='') {
    dialog(title,caption,formHTML(id,fields,hint?'<p class="caption">'+E(hint)+'</p>':''));
    const f=document.getElementById(id);
    f.jeCommand=data;
    return f;
  }
  if (name==='pair') return show(tr('إنشاء القيد المقابل'),ref,[chooseTarget(ctx,'',true)],
    {action:'pair',originalRef:ref,targets:targets(state)},tr('يُنشأ قيد معتمد في دفاتر الشركة المقابلة وفق تفويضها.'));
  if (name==='grant' || name==='revoke') {
    const g=grants.find(item=>item.sender===ref);
    const data={action:'grant',sender:ref,enabled:name==='grant',version:g?.version ?? 0};
    if (name==='revoke') return show(tr('إيقاف التفويض'),ref,[],data,tr('تتوقف القيود الجديدة وتبقى القيود السابقة في الدفتر.'));
    const accounts=state.chartOfAccounts.filter(a=>a.manual && !a.disabled && !a.frozen && !a.isGroup)
      .map(a=>[a.code,accountLabel(a)]);
    const rates=(state.fx?.rates ?? []).map(r=>[r.ref,[r.currency,r.fxRate,r.date,r.ref].join(' · ')]);
    const min=currencyStep(state);
    const fields=[{...tf('sender',tr('رمز المزرعة المرسلة'),g?.sender),readOnly:!!g,maxLength:40},
      {...df('expires',tr('ينتهي في'),g?.expires),min:today()},
      sf('debit',tr('الحساب المدين'),accounts,g?.debit),sf('credit',tr('الحساب الدائن'),accounts,g?.credit),
      nf('limit',tr('الحد اليومي')+' · '+baseCurrency(state),g?g.limit/moneyScale(state):'',min,Number(min)),
      {...sf('rateRef',tr('سعر صرف عملة الشركة المرسلة'),rates,g?.rateRef,false),emptyLabel:tr('نفس العملة')}];
    const f=show(tr('تفويض شركة مرسلة'),state.name,fields,data,
      tr('يسمح التفويض بترحيل قيود تلقائية إلى الحسابين المحددين في مزرعتك. يسري الحد على إجمالي كل تاريخ ترحيل.'));
    f.querySelector('[type=submit]').textContent=tr('تفعيل التفويض');
    return;
  }
  const rule=repeats.find(r=>r.source===ref);
  const command={action:'repeat',originalRef:ref,operation:name==='repeat'?'configure':name,version:rule?.version ?? 0};
  if (name!=='repeat') return show(name==='pause'?tr('إيقاف التكرار'):tr('استئناف التكرار'),ref,[],command,
    name==='pause'?tr('تبقى القيود السابقة دون تغيير.'):tr('تُنفّذ المواعيد الفائتة بدءًا من الموعد التالي.')+' '+rule.next);
  const doc=state.events.find(e=>e.ref===ref);
  const min=[later(rule?.lastDate || doc?.date || state.start),state.mode==='live'?today():''].sort().at(-1);
  const start=rule?.next && rule.next>=min?rule.next:min;
  const form=show(tr('التكرار المجدول'),ref,[
    sf('frequency',tr('التكرار'),Object.entries(frequency(tr)),rule?.frequency || 'monthly'),
    sf('output',tr('الإجراء'),Object.entries(outputs(tr)),rule?.output || 'save'),
    {...df('start',tr('أول موعد'),start),min},
    {...df('end',tr('آخر موعد'),rule?.end>=start?rule.end:'',false),min:start},
    sf('lastDay',tr('آخر يوم في الشهر'),[['no',tr('لا')],['yes',tr('نعم')]],rule?.lastDay?'yes':'no'),
  ],command,tr('يفحص الخادم المواعيد كل 15 دقيقة بتوقيت الرياض. يُنشئ مستندًا جديدًا لكل موعد دون نسخ روابط الفواتير أو أرقام الشيكات.'));
  const refresh=()=>{
    form.elements.end.min=form.elements.start.value;
    form.elements.lastDay.disabled=['daily','weekly','fortnightly'].includes(form.elements.frequency.value);
  };
  form.addEventListener('change',refresh);
  form.addEventListener('draft-restored',refresh);
  refresh();
}

export function automationPayload(form,raw) {
  const {targets,...body}=form.jeCommand;
  if (body.action==='grant' && body.enabled) {
    const {sender,debit,credit,limit,expires,rateRef}=raw;
    Object.assign(body,{sender,debit,credit,limit,expires,rateRef});
  }
  if (body.action==='pair') {
    body.target=raw.otherCompany;
    body.grantVersion=targets.find(r=>r.id===body.target)?.version;
  }
  if (body.operation==='configure') {
    const {start,end,frequency,output,lastDay}=raw;
    Object.assign(body,{start,end,frequency,output,lastDay:lastDay==='yes'});
  }
  return ['accounting/journal-entry',body];
}
