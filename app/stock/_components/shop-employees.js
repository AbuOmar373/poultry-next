import { stockControls } from './shared.js';
import { minorUnits } from '../../../public/invoice-currency.js';
import { employeeRefs as memberCodes } from '../../../public/stock-schedule.js';

const belongs=(row,id)=>memberCodes(row).includes(id);
const logMinutes=entries=>entries.reduce((sum,{log})=>sum+(log.minutes || 0),0);

export function shopEmployees(ui,{cards,link,button,print,csvButton,dateTime,minutes,cardLink}) {
  const {model,fields,widgets,format:{E,F,Q},i18n:{tr}}=ui;
  const {header,panel,table,pill,list,csv}=widgets;
  const {field,tf,df,sf,flag,formHTML,newRef,noteField}=fields;
  const {rows,attrs,filters,matches,asOf}=stockControls(ui);
  const records=()=>rows('employee').sort((a,b)=>a.name.localeCompare(b.name) || a.code.localeCompare(b.code));
  const find=id=>rows('employee').find(e=>e.code===id);
  const inactive=e=>!e || e.disabled || e.username && !model.state.shopUsers?.some(u=>u.username===e.username);
  const matchesCard=(c,id)=>!id || belongs(c,id) || c.logs.some(l=>belongs(l,id));
  const assignment=row=>{
    const codes=memberCodes(row);
    if (!codes.length) return E(row?.employee || '—');
    return codes.map((id,i)=>link('employee',row.employeeNames?.[i] || id,{ref:id},'stock-text')).join('، ');
  };

  // Keep pre-directory assignments readable. New selections always carry
  // stable identifiers, including for two employees with identical names.
  function picker(row,key='',required=false) {
    const selected=memberCodes(row);
    const people=records().filter(e=>!inactive(e) || selected.includes(e.code));
    const legacy=!selected.length && row?.employee;
    if (!people.length) return field(tf('employee'+key,tr('الموظف'),legacy || '',required));
    const boxes=people.map(e=>`<label><input type="checkbox" name="crew${key}_${E(e.code)}"
      value="${E(e.code)}" ${selected.includes(e.code)?'checked':''}>
      <span>${E(e.name)} <small>${E([e.code,e.department,e.designation,inactive(e) && tr('معطّل')].filter(Boolean).join(' · '))}</small></span></label>`).join('');
    return `<fieldset class="shop-team" data-team="${key}" ${required?'data-team-required':''}>
      <legend>${E(tr('فريق العمل'))}${required?' *':''}</legend>
      ${legacy?field(tf('employee'+key,tr('الموظف'),legacy,false,tr('يحلّ اختيار الموظفين محل الاسم السابق.'))):''}
      <div>${boxes}</div>
      <small>${E(tr('يمكن اختيار أكثر من موظف. تُحتسب الكمية ووقت المحطة مرة واحدة.'))}</small>
    </fieldset>`;
  }

  function read(form,key='',validate=true) {
    const name=form.elements.namedItem('employee'+key)?.value.trim();
    const team=form.querySelector('[data-team="'+key+'"]');
    if (!team) return {employee:name ?? ''};
    const employeeCodes=[...team.querySelectorAll('input:checked')].map(input=>input.value);
    if (validate && employeeCodes.length>50) throw Error(tr('اختر 50 موظفًا على الأكثر.'));
    if (employeeCodes.length) return {employeeCodes};
    if (name) return {employee:name};
    if (validate && team.hasAttribute('data-team-required')) throw Error(tr('اختر موظفًا واحدًا على الأقل.'));
    return {employeeCodes:[]};
  }

  const statuses=()=>({active:tr('نشط'),future:tr('لم يباشر بعد'),left:tr('انتهت الخدمة'),disabled:tr('معطّل')});
  const status=e=>inactive(e)?'disabled':e.joiningDate>asOf()?'future':e.relievingDate && e.relievingDate<asOf()?'left':'active';
  const badge=e=>pill(statuses()[status(e)],status(e)==='active'?'closed':'neutral');
  const dates=e=>[e.joiningDate || '—',e.relievingDate || '—'];
  const details=e=>link('employee',e.code,{ref:e.code},'stock-text');
  const jobs=e=>link('job-card',tr('بطاقات العمل'),{employee:e.code});
  const payroll=e=>ui.permissions.finance()?link('payroll',tr('تكامل الرواتب'),e?{employee:e.code}:{}):'';
  const edit=e=>button('employee',tr('تعديل'),e.code);
  const history=()=>cards().filter(c=>!c.cancelled)
    .flatMap(card=>card.logs.filter(l=>l.start.startsWith(model.month)).map(log=>({card,log})))
    .sort((a,b)=>b.log.start.localeCompare(a.log.start));

  function employeeDetails(e,download) {
    const entries=history().filter(({log})=>belongs(log,e.code));
    const heads=[tr('بطاقة العمل'),tr('أمر التصنيع'),tr('العملية'),tr('البداية'),tr('النهاية'),tr('المدة بالدقائق'),tr('الكمية المنجزة')];
    if (download) return csv('employee-'+e.code+'-'+model.month,heads,entries.map(({card,log})=>
      [card.code,card.order,card.operation,log.start,log.end,log.minutes,log.qty]));
    const facts=[[tr('الاسم'),E(e.name)],[tr('الحالة'),badge(e)],[tr('القسم'),E(e.department || '—')],
      [tr('المسمى الوظيفي'),E(e.designation || '—')],[tr('اسم المستخدم'),E(e.username || '—')],
      [tr('معرّف الموظف في نظام الرواتب'),E(e.payrollId || '—')],
      [tr('تاريخ المباشرة'),E(dates(e)[0])],[tr('آخر يوم عمل'),E(dates(e)[1])],
      [tr('العطلات'),E((e.holidays ?? []).join('، ') || '—')],[tr('الوقت الفعلي بالدقائق'),F(logMinutes(entries))]];
    return header(e.name,e.code+' · '+model.state.name,link('employee',tr('رجوع'))+edit(e)+jobs(e)+payroll(e)+csvButton()+print())+
      panel(tr('بيانات الموظف'),e.note,list(facts))+
      panel(tr('سجل وقت العمل'),model.month,table(heads,entries.map(({card,log})=>[
        cardLink(card),link('work-order',card.order,{ref:card.order},'stock-text'),
        E(card.operation)+(card.correctiveFor?'<small>'+E(tr('بطاقة تصحيحية'))+'</small>':''),
        dateTime(log.start),log.end?dateTime(log.end):pill(tr('جارٍ'),'open'),log.end?F(log.minutes):'—',
        log.end?Q(minorUnits(log.qty,3))+' '+E(card.unit):'—']),{mobileLabels:true,empty:tr('لا توجد فترات عمل مسجلة')}));
  }

  function render(p,download=false) {
    const focused=find(p.get('ref'));
    if (focused) return employeeDetails(focused,download);
    const totals=new Map();
    for (const {log} of history()) for (const code of memberCodes(log))
      totals.set(code,(totals.get(code) || 0)+(log.minutes || 0));
    const chosen=records().filter(e=>(!p.get('status') || status(e)===p.get('status')) &&
      matches(p,e.code,e.name,e.username,e.payrollId,e.department,e.designation,e.note));
    const heads=[tr('المرجع'),tr('الموظف'),tr('القسم'),tr('المسمى الوظيفي'),tr('اسم المستخدم'),
      tr('معرّف الرواتب'),tr('الوقت الفعلي بالدقائق'),tr('الحالة')];
    if (download) return csv('employees-'+model.month,[...heads,tr('تاريخ المباشرة'),tr('آخر يوم عمل')],
      chosen.map(e=>[e.code,e.name,e.department,e.designation,e.username,e.payrollId,totals.get(e.code) ?? 0,statuses()[status(e)],...dates(e)]));
    return header(tr('سجلات الموظفين'),model.state.name+' · '+model.month,
      button('employee',tr('موظف جديد'),'','primary')+link('job-card',tr('بطاقات العمل'))+link('workstation',tr('محطات التشغيل'))+payroll()+
      (chosen.length?csvButton()+print():''))+
      filters(p,statuses())+
      panel(tr('سجلات الموظفين')+' · '+F(chosen.length),tr('يعرض وقت العمل الفترات المسجّلة خلال الشهر المحدد.'),
        table([...heads,tr('الإجراءات')],chosen.map(e=>[details(e),E(e.name),E(e.department || '—'),E(e.designation || '—'),
          E(e.username || '—'),E(e.payrollId || '—'),minutes(totals.get(e.code) ?? 0),badge(e),edit(e)+jobs(e)]),{mobileLabels:true,
          empty:tr('لا توجد سجلات موظفين مطابقة'),hint:tr('أضف موظفًا لربط مواعيده وبطاقات عمله بسجله.')}));
  }

  function editor(e,periods,mountPeriods) {
    const id='stock-shop-employee';
    const used=new Set(records().filter(person=>person.code!==e?.code).map(person=>person.username));
    const candidates=(model.state.shopUsers ?? []).filter(u=>!used.has(u.username));
    const accounts=candidates.map(u=>[u.username,[u.username,u.name].filter(Boolean).join(' · ')]);
    if (e?.username && !candidates.some(u=>u.username===e.username)) accounts.push([e.username,e.username+' · '+tr('معطّل')]);
    const controls=[{...tf('code',tr('المرجع'),e?.code || newRef('EMP')),readOnly:!!e,maxLength:50},
      tf('name',tr('الاسم'),e?.name),sf('username',tr('اسم المستخدم'),accounts,e?.username,false,
        tr('الربط بحساب المزرعة اختياري ولا يغيّر صلاحياته.')),
      {...tf('payrollId',tr('معرّف الموظف في نظام الرواتب'),e?.payrollId,false,
        tr('مطلوب لإرسال ساعات العمل إلى نظام الرواتب الخارجي.')),maxLength:80},
      tf('department',tr('القسم'),e?.department,false),tf('designation',tr('المسمى الوظيفي'),e?.designation,false),
      flag('disabled',tr('تعطيل الموظف'),e?.disabled?'yes':'no'),
      df('joiningDate',tr('تاريخ المباشرة'),e?.joiningDate,false),df('relievingDate',tr('آخر يوم عمل'),e?.relievingDate,false)];
    fields.dialog(e?tr('تعديل بيانات الموظف'):tr('موظف جديد'),model.state.name,formHTML(id,controls,
      periods('holiday',tr('العطلات'),tr('إضافة عطلة'))+field({...noteField(),value:e?.note}),attrs(e)));
    const form=document.getElementById(id);
    mountPeriods(form,'holiday',e?.holidays ?? []);
    const update=event=>{
      const {joiningDate,relievingDate,username}=form.elements;
      relievingDate.min=joiningDate.value;
      joiningDate.max=relievingDate.value;
      if (event?.target===username && !form.elements.namedItem('name').value.trim())
        form.elements.namedItem('name').value=candidates.find(u=>u.username===username.value)?.name ?? '';
    };
    for (const event of ['input','draft-restored']) form.addEventListener(event,update);
    update();
  }
  function preview(form) {
    const crew=read(form,'',false),employees=records();
    return {...crew,employees,employeeNames:crew.employeeCodes?.map(code=>employees.find(e=>e.code===code)?.name || code)};
  }
  return {records,find,inactive,matchesCard,assignment,picker,read,preview,render,editor};
}
