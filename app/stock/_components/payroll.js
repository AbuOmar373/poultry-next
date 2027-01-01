import { payrollPreview } from '../../../public/stock-payroll.js';
import { stockControls } from './shared.js';

const prefix='stock-payroll-';
const hours=n=>Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
const total=lines=>lines.reduce((sum,l)=>sum+l.minutes,0);
const count=lines=>new Set(lines.map(l=>l.employeeCode)).size;

function groupEmployees(lines) {
  const map=new Map();
  for (const line of lines) {
    if (!map.has(line.employeeCode)) map.set(line.employeeCode,{...line,regular:0,repair:0,periods:0});
    const person=map.get(line.employeeCode);
    person[line.corrective?'repair':'regular']+=line.minutes;
    person.periods++;
  }
  return [...map.values()].sort((a,b)=>a.employeeName.localeCompare(b.employeeName) || a.employeeCode.localeCompare(b.employeeCode));
}

export function createPayroll(ui) {
  const {model,fields,permissions:{finance},format:{E,F},i18n:{tr}}=ui;
  const {header,btn,table,panel,pill,csv,toast}=ui.widgets;
  const {tf,sf,field,formHTML,newRef}=fields;
  const {rows,attrs}=stockControls(ui);
  const config=()=>model.state.payroll ?? {provider:'csv'};
  const batch=code=>rows('payroll').find(b=>b.code===code);
  const preview=employee=>payrollPreview(model.state.stockRecords,model.month,employee);
  const link=(...args)=>ui.stock.link(...args);
  const record=(type,code,text=code)=>link(type,text,{ref:code},'stock-text');
  const button=(op,text,value='',style='small')=>btn(text,prefix+op,value,style);
  const title=()=>tr('تكامل الرواتب');
  const stamp=s=>`<bdi dir="ltr">${E(s.replace('T',' '))}</bdi>`;
  const duration=n=>`<bdi dir="ltr">${hours(n)}</bdi>`;
  const activity=l=>l.corrective?tr('بطاقة تصحيحية'):tr('بطاقة عمل عادية');
  const statuses=()=>({prepared:tr('بانتظار المراجعة'),sent:tr('تم الإرسال'),sending:tr('جارٍ الإرسال'),
    failed:tr('تعذّر الإرسال'),cancelled:tr('ملغاة'),exported:tr('تم التصدير')});
  const status=b=>pill(statuses()[b.status],['sent','exported'].includes(b.status)?'closed':
    ['failed','sending'].includes(b.status)?'open':'neutral');
  const labels=()=>({prepare:tr('إعداد دفعة الرواتب'),send:tr('إرسال إلى نظام الرواتب'),retry:tr('إعادة الإرسال'),
    export:tr('تصدير CSV'),cancel:tr('إلغاء الدفعة'),download:tr('تنزيل CSV مجددًا')});
  const destination=b=>b.provider==='csv'?tr('ملف CSV محلي'):
    [b.provider==='erpnext'?'ERPNext':'JSON',b.company,b.environment==='test'?tr('بيئة اختبار'):tr('بيئة الإنتاج')].filter(Boolean).join(' · ');
  const erpHint=()=>tr('ينشئ الإرسال مسودة سجل وقت لكل موظف في ERPNext لمراجعتها واعتمادها هناك.');

  function connection() {
    const current=config();
    const caption=current.provider==='csv'?tr('نزّل ملف الساعات لاستيراده يدويًا في نظام الرواتب.'):
      tr('راجع الدفعة قبل الإرسال. تتلقّى الجهة الخارجية بيانات الموظفين وساعات العمل حتى في بيئة الاختبار.');
    return `<details class="payroll-connection">
      <summary><strong>${E(destination(current))}</strong><span>${E(caption)}</span></summary>
      <p>${E(tr('لربط المزرعة بخدمة ERPNext أو JSON، يضبط مدير النظام متغيّر البيئة على الخادم.'))}
        <code dir="ltr">FARM_PAYROLL_CONNECTIONS</code></p>
      <p>${E(tr('أدخل معرّف كل موظف في نظام الرواتب ضمن سجله. يستخدم ملف CSV مرجع الموظف عند غياب المعرّف.'))}</p>
    </details>`;
  }

  function employeeTable(lines,provider) {
    const people=groupEmployees(lines);
    const repair=total(lines.filter(l=>l.corrective)),sum=total(lines);
    const row=(normal,corrective)=>[duration(normal),duration(corrective),'<strong>'+duration(normal+corrective)+'</strong>'];
    const missing=provider!=='csv' && people.some(p=>!p.payrollId);
    const id=p=>p.payrollId?E(p.payrollId):provider==='csv'?E(p.employeeCode):
      btn(tr('ربط المعرّف'),'stock-shop-employee',p.employeeCode,'small');
    return (missing?`<p class="callout warning">${E(tr('أكمل معرّفات الرواتب للموظفين أدناه أو اختر موظفًا مرتبطًا.'))}</p>`:'')+
      table([tr('الموظف'),tr('معرّف الرواتب'),tr('القسم'),tr('فترات العمل'),tr('عمل عادي'),tr('عمل تصحيحي'),tr('الإجمالي')],
        people.map(p=>[record('employee',p.employeeCode,p.employeeName)+'<small>'+E(p.employeeCode)+'</small>',id(p),
          E(p.department || '—'),F(p.periods),...row(p.regular,p.repair)]),
        {mobileLabels:true,empty:tr('لا توجد ساعات جديدة لهذه الفترة'),
          hint:tr('تظهر هنا فترات العمل المنتهية المرتبطة بموظف ولم تُضمّ إلى دفعة أخرى.'),
          total:[tr('الإجمالي')+' · '+F(people.length),'','',F(lines.length),...row(sum-repair,repair)]});
  }

  function logs(lines,open=false) {
    if (!lines.length) return '';
    const details=table([tr('الموظف'),tr('بطاقة العمل'),tr('أمر التصنيع'),tr('العملية'),tr('محطة التشغيل'),
      tr('البداية'),tr('النهاية'),tr('المدة بالدقائق')],lines.map(l=>[
        record('employee',l.employeeCode,l.employeeName),record('job-card',l.card)+'<small>'+E(activity(l))+'</small>',
        record('work-order',l.order),E(l.operation),E(l.station),stamp(l.start),stamp(l.end),F(l.minutes),
      ]),{compact:true,mobileLabels:true});
    return `<details class="payroll-logs" ${open?'open':''}>
      <summary>${E(tr('سجل وقت العمل'))} · ${F(lines.length)}</summary>${details}</details>`;
  }

  function excluded({running,unlinked}) {
    const skipped=[...running.map(l=>[l,tr('جارٍ')]),...unlinked.map(l=>[l,tr('غير مرتبط بموظف')])];
    if (!skipped.length) return '';
    return `<details class="payroll-logs">
      <summary>${E(tr('فترات مستبعدة'))} · ${F(skipped.length)}</summary>${
        table([tr('بطاقة العمل'),tr('البداية'),tr('السبب')],skipped.map(([l,reason])=>[
          record('job-card',l.card),stamp(l.start),E(reason)]),{compact:true,mobileLabels:true})}</details>`;
  }

  function history(employee) {
    const batches=rows('payroll').filter(b=>b.month===model.month && (!employee || b.lines.some(l=>l.employeeCode===employee)))
      .sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
    if (!batches.length) return '';
    const sub=employee?tr('تظهر إجماليات كل دفعة شارك فيها الموظف المحدد.'):model.month;
    return panel(tr('دفعات الرواتب'),sub,table([tr('المرجع'),tr('الحالة'),tr('الوجهة'),tr('عدد الموظفين'),
      tr('الساعات والدقائق'),tr('آخر تحديث')],batches.map(b=>[
        link('payroll',b.code,{ref:b.code,employee},'stock-text'),status(b),E(destination(b)),F(count(b.lines)),
        duration(b.totalMinutes),stamp(b.updatedAt.slice(0,16)+' UTC')]),{mobileLabels:true}));
  }

  function overview(employee) {
    const options=rows('employee').map(e=>[e.code,e.name+' · '+e.code]).sort((a,b)=>a[1].localeCompare(b[1]));
    const select={...sf('employee',tr('الموظف'),options,employee,false),emptyLabel:tr('الكل'),id:'filter-employee'};
    const filter=`<form id="stock-filters" class="stock-filters">${field(select)}
      <button type="submit" class="btn">${E(tr('تطبيق'))}</button>
      ${link('payroll',tr('مسح عوامل التصفية'),{},'btn ghost')}</form>`;
    const data=preview(employee);
    const {lines}=data,{provider}=config();
    const ready=lines.length && (provider==='csv' || lines.every(l=>l.payrollId));
    return header(title(),model.state.name+' · '+model.month,link('employee',tr('سجلات الموظفين'))+
      link('job-card',tr('بطاقات العمل'),{employee})+btn(tr('تحديث'),'stock-refresh','','small'))+
      connection()+filter+panel(tr('ساعات العمل المتاحة'),tr('الساعات والدقائق'),
        employeeTable(lines,provider)+logs(lines)+excluded(data),
        ready?button('prepare',labels().prepare,employee,'primary'):'')+history(employee);
  }

  function canSend(b) {
    const provider=config();
    if (model.state.mode!=='live' || b.provider==='csv' || b.provider!==provider.provider ||
      b.environment!==provider.environment || b.company!==provider.company) return false;
    return b.status==='prepared' || b.status==='failed' ||
      (b.status==='sending' && Date.now()-Date.parse(b.updatedAt)>=180000);
  }

  function details(b,employee) {
    let actions=link('payroll',tr('رجوع'),{employee});
    if (canSend(b)) actions+=button('send',b.status==='prepared'?labels().send:labels().retry,b.code,'primary');
    if (b.status==='prepared') actions+=button('export',labels().export,b.code,b.provider==='csv'?'primary':'small')+
      button('cancel',labels().cancel,b.code,'small danger');
    if (b.status==='exported') actions+=button('download',labels().download,b.code,'primary');
    if (b.status==='sending') actions+=btn(tr('تحديث'),'stock-refresh','','small');
    actions+=btn(tr('طباعة'),'stock-print','','small','print');
    let message='';
    if (b.status==='failed') message=tr('راجع إعدادات الربط ثم أعد إرسال الدفعة نفسها. يحتفظ النظام بمراجع الاستلام السابقة.');
    if (b.status==='sending') message=tr('حدّث الصفحة للتحقق من النتيجة. تتاح إعادة المحاولة بعد ثلاث دقائق إذا استمر الإرسال.');
    if (b.status==='cancelled') message=tr('سبب الإلغاء')+' · '+b.reason;
    if (b.status==='prepared' && b.provider!=='csv' && !canSend(b))
      message=tr('تغيّرت وجهة الربط. راجع الإعدادات مع مدير النظام.');
    const receipts=b.receipts?.length?panel(tr('مراجع الاستلام'),F(b.receipts.length),
      table([tr('الموظف'),tr('المرجع')],b.receipts.map(r=>[r.employeeCode?record('employee',r.employeeCode):tr('الكل'),
        E(r.ref)]),{mobileLabels:true})):'';
    return header(title()+' · '+b.code,model.state.name+' · '+b.month+' · '+destination(b),actions)+
      (b.provider==='erpnext' && !['cancelled','exported'].includes(b.status)?'<p class="callout">'+E(erpHint())+'</p>':'')+
      (message?`<p class="callout warning">${E(message)}</p>`:'')+
      panel(tr('الساعات والدقائق'),[b.updatedBy,b.updatedAt.slice(0,16).replace('T',' ')+' UTC'].filter(Boolean).join(' · '),
        employeeTable(b.lines,b.provider)+logs(b.lines,true),status(b))+receipts;
  }

  function render(view,p) {
    if (!finance()) return '';
    const employee=p.get('employee') || '';
    const selected=batch(p.get('ref'));
    return `<div class="stock-payroll">${selected?details(selected,employee):overview(employee)}</div>`;
  }

  function download(b) {
    // Keep stable import headers across languages. csv() also quotes embedded commas and quotes.
    const safe=v=>typeof v==='string' && /^[\s\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(v)?"'"+v:v;
    csv('payroll-'+b.code,['batch','month','employee_code','payroll_id','employee_name','department','job_card','work_order',
      'operation','station','start','end','minutes','corrective'],b.lines.map(l=>[
        b.code,b.month,l.employeeCode,l.payrollId || l.employeeCode,l.employeeName,l.department,l.card,l.order,
        l.operation,l.station,l.start,l.end,l.minutes,l.corrective?1:0,
      ].map(safe)));
  }

  function dialog(name,id) {
    if (!finance()) return;
    const op=name.slice(prefix.length);
    const preparing=op==='prepare',b=preparing?null:batch(id);
    if (!preparing && (!b || (op==='send'?!canSend(b):!['cancel','export'].includes(op) || b.status!=='prepared'))) return;
    const target=b ?? config(),lines=preparing?preview(id).lines:b.lines;
    if (!lines.length || (preparing && target.provider!=='csv' && lines.some(l=>!l.payrollId))) return;
    const controls=[];
    const caption=op==='send' && b.status!=='prepared'?labels().retry:labels()[op];
    let help='';
    if (preparing) {
      controls.push({...tf('code',tr('المرجع'),newRef('PAY')),maxLength:50,full:true});
      help=tr('ستُحجز الساعات للمراجعة. يتطلّب الإرسال أو التصدير تأكيدًا منفصلًا.');
    } else if (op==='cancel') {
      controls.push({...tf('reason',tr('سبب الإلغاء')),maxLength:500,full:true});
      help=tr('تعود الساعات إلى قائمة الفترات المتاحة.');
    } else if (op==='export') {
      help=tr('أؤكد تصدير الملف. لن يمكن إلغاء الدفعة أو إرسالها إلكترونيًا بعد ذلك.');
    } else help=tr('راجعت الساعات والوجهة وأؤكد إرسال بيانات الموظفين إلى نظام الرواتب الخارجي.');
    const confirm=['export','send'].includes(op);
    const summary=`<div class="payroll-review"><strong>${E(destination(target))}</strong>
      <span>${E(tr('عدد الموظفين'))} · ${F(count(lines))}</span>
      <span>${E(tr('الساعات والدقائق'))} · ${duration(total(lines))}</span>
      ${preparing && id?`<span>${E(lines[0].employeeName)} · ${E(id)}</span>`:''}
      ${confirm?`<label><input type="checkbox" name="confirm" value="yes" required>${E(help)}</label>`:`<p>${E(help)}</p>`}</div>`;
    const data=preparing?`data-version="0" data-employee="${E(id)}" data-month="${E(model.month)}" data-provider="${E(target.provider)}"`:attrs(b);
    fields.dialog(caption,[model.state.name,b?.month || model.month,b?.code].filter(Boolean).join(' · '),
      formHTML(name,controls,summary,data));
    document.getElementById(name).querySelector('button[type=submit]').textContent=caption;
  }

  function action(name,id) {
    if (!finance()) return;
    if (name===prefix+'download') {
      const b=batch(id);
      if (b?.status==='exported') download(b);
      return;
    }
    return ui.dialogs.openDialog(name,id);
  }

  async function submit(form,raw) {
    if (!finance() || form.dataset.stale) return;
    const action=form.id.slice(prefix.length);
    const {employee,month,provider,original,version}=form.dataset;
    if (['send','export'].includes(action) && raw.confirm!=='yes') return;
    const request=action==='prepare'?{action,code:raw.code,version:0,month,employee:employee || undefined,provider}:
      {action,code:original,version:Number(version),reason:raw.reason,confirm:true};
    const result=await ui.stock.payroll(request);
    form.closest('dialog')?.close();
    if (action==='export' && result.status==='exported') download(result);
    const filter=employee || new URLSearchParams(model.stockPath.split('?')[1]).get('employee') || '';
    await ui.workspace.refresh();
    if (model.page==='stock' && ui.stock.active()==='payroll') ui.stock.go('payroll',{ref:result.code,employee:filter});
    toast(statuses()[result.status],result.status==='failed');
  }

  return {render,dialog,submit,action};
}
