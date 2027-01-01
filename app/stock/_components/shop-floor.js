import { stockControls } from './shared.js';
import { shopEmployees } from './shop-employees.js';
import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
import { minorUnits } from '../../../public/invoice-currency.js';
import { correctiveAvailable, inShift, logFits, scheduleMinute, scheduleRoute, scheduleSlots } from '../../../public/stock-schedule.js';

const prefix='stock-shop-';
const qty=v=>minorUnits(v,3) ?? 0;
const working=o=>o && !o.futureActivity && ['submitted','in_progress'].includes(o.status);
const beforeReceipt=o=>working(o) && !qty(o.processed ?? o.produced);
const active=c=>!c.cancelled && c.status!=='cancelled';
const started=c=>c.logs.at(-1) && !c.logs.at(-1).end;
const clock=value=>value.slice(11,16);
const at=stamp=>Number(stamp.slice(0,2))*60+Number(stamp.slice(3,5));
const changeDay=(day,n)=>new Date(Date.parse(day+'T00:00Z')+n*86400000).toISOString().slice(0,10);
const nowTime=()=>new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Riyadh',hourCycle:'h23'}).format(new Date());
const workOptions=rows=>rows.map(r=>[r.code,[r.code,r.name].join(' · ')]);

export function createShopFloor(ui) {
  const {model,widgets,fields,permissions:{finance},format:{E,F,Q,M,today},i18n:{tr}}=ui;
  const {header,panel,btn,table,pill,itemName,list,csv}=widgets;
  const {tf,df,nf,sf,flag,noteField,newRef,formHTML,field}=fields;
  const {attrs,rows,asOf,filters,matches}=stockControls(ui);
  const stations=()=>rows('workstation'),orders=()=>rows('work-order'),cards=()=>rows('job-card');
  const routes=()=>rows('routing');
  const eligible=()=>{
    const assigned=new Set(cards().filter(active).map(c=>c.order));
    return orders().filter(o=>beforeReceipt(o) && !assigned.has(o.code));
  };
  const station=id=>stations().find(r=>r.code===id),order=id=>orders().find(r=>r.code===id);
  const label=id=>station(id)?.name ?? id;
  const params=()=>new URLSearchParams(model.stockPath.split('?')[1]);
  const link=(...args)=>ui.stock.link(...args);
  const button=(action,title,id='',style='small')=>btn(title,prefix+action,id,style);
  const print=()=>btn(tr('طباعة'),'stock-print','','small','print');
  const csvButton=()=>button('export',tr('تصدير CSV'));
  const days=()=>[tr('الأحد'),tr('الاثنين'),tr('الثلاثاء'),tr('الأربعاء'),tr('الخميس'),tr('الجمعة'),tr('السبت')];
  const status=()=>({scheduled:tr('مجدولة'),in_progress:tr('قيد التنفيذ'),on_hold:tr('متوقفة مؤقتًا'),
    completed:tr('مكتمل'),cancelled:tr('ملغاة')});
  const actions=()=>({start:tr('بدء العمل'),pause:tr('إيقاف مؤقت'),resume:tr('استئناف العمل'),complete:tr('إتمام العمل'),
    log:tr('تسجيل فترة عمل'),undo:tr('عكس آخر فترة'),abort:tr('إلغاء الفترة الجارية'),cancel:tr('إلغاء البطاقة')});
  const money=v=>M(minorUnits(v ?? '0',currencyPrecision(model.state)));
  const minutes=n=>F(n)+' '+E(tr('دقيقة'));
  const dateTime=value=>value?`<bdi dir="ltr">${E(value.replace('T',' '))}</bdi>`:'—';
  const state=c=>pill(status()[c.status],c.status==='completed'?'closed':c.status==='in_progress'?'open':'neutral');
  const progress=c=>`<div class="stock-order-progress"><span>${Q(qty(c.completed))} / ${Q(qty(c.qty))} ${E(c.unit)}</span>
    <progress aria-label="${E(tr('نسبة الإنجاز'))}" max="${qty(c.qty)}" value="${qty(c.completed)}"></progress></div>`;
  const orderLink=code=>link('work-order',code,{ref:code},'stock-text');
  const cardLink=(c,text=c.code)=>link('job-card',text,{ref:c.code},'stock-text');
  const calendarLink=c=>link('workstation',label(c.station),{station:c.station,from:c.start.slice(0,10)},'stock-text');
  const employees=shopEmployees(ui,{cards,link,button,print,csvButton,dateTime,minutes,cardLink});
  const corrections=c=>cards().filter(job=>job.correctiveFor===c.code);
  const correctionLabel=c=>c.correctiveFor?'<small>'+E(tr('بطاقة تصحيحية'))+' · '+cardLink({code:c.correctiveFor})+'</small>':'';
  const receivedAfter=(c,parent)=>parent.operations?.slice(c.operationIndex)
    .some(op=>op.action==='receive' && !op.cancelled);

  // All positions are local minutes since midnight. Show separate bars for
  // the planned periods and the work actually recorded on that same day.
  function timeline(stationsOnPage,day) {
    const dayIndex=new Date(day+'T00:00Z').getUTCDay();
    const bar=(start,end,type)=>{
      const left=at(start)/14.4,width=(at(end)-at(start))/14.4;
      return `<i class="${type}" style="left:${left}%;width:${width}%" title="${E(start+' – '+end)}"></i>`;
    };
    const summary=slots=>slots.map(s=>`<bdi dir="ltr">${E(clock(s.start))} – ${s.end?E(clock(s.end)):E(tr('جارٍ'))}</bdi>`).join(' · ');
    const jobs=cards().filter(active);
    const calendar=stationsOnPage.map(s=>{
      const open=!s.disabled && s.days.includes(dayIndex) && !s.holidays.includes(day);
      const daily=jobs.filter(c=>c.station===s.code).map(c=>({
        card:c,plan:c.slots.filter(p=>p.start.startsWith(day)),logs:c.logs.filter(p=>p.start.startsWith(day)),
      })).filter(r=>r.plan.length || r.logs.length).sort((a,b)=>a.card.start.localeCompare(b.card.start));
      const shifts=open?s.shifts:[];
      const capacity=shifts.reduce((n,r)=>n+at(r.end)-at(r.start),0)*s.capacity;
      const booked=daily.reduce((n,row)=>n+row.plan.reduce((sum,p)=>sum+at(clock(p.end))-at(clock(p.start)),0),0);
      const machine=`<div class="shop-calendar-row shop-machine">
        <div><strong>${E(s.name)}</strong> <small>${E(s.code)} · ${E(tr('الطاقة المتزامنة'))} ${F(s.capacity)}</small></div>
        <div class="shop-timeline" dir="ltr">${shifts.map(r=>bar(r.start,r.end,'shift')).join('')}</div>
        <span>${!open?pill(s.disabled?tr('معطّلة'):tr('عطلة')):minutes(booked)+' / '+minutes(capacity)}</span></div>`;
      return machine+daily.map(({card,plan,logs})=>{
        const ranges=[...plan.map(p=>bar(clock(p.start),clock(p.end),'planned')),
          ...logs.filter(p=>p.end).map(p=>bar(clock(p.start),clock(p.end),'actual'))];
        return `<div class="shop-calendar-row"><div>${cardLink(card,card.operation)}
          <small>${E(card.code)} · ${E(card.order)} ${employees.assignment(card)}</small>${correctionLabel(card)}</div>
          <div class="shop-timeline" dir="ltr">${ranges.join('')}</div>
          <span>${summary(plan)}${logs.length?'<small>'+E(tr('فعلي'))+' '+summary(logs)+'</small>':''}</span></div>`;
      }).join('');
    }).join('');
    return `<div class="shop-calendar">
      <div class="shop-calendar-row shop-hours"><strong>${E(days()[dayIndex])} · ${E(day)}</strong>
        <div dir="ltr">${['00','04','08','12','16','20','24'].map(n=>'<span>'+n+'</span>').join('')}</div>
        <span>${E(tr('المحجوز / الطاقة اليومية'))}</span></div>${calendar}</div>`;
  }

  function workstationPage(p,download) {
    const day=p.get('from') || asOf();
    const selected=stations().filter(s=>(!p.get('station') || p.get('station')===s.code) &&
      matches(p,s.code,s.name,s.note)).sort((a,b)=>a.code.localeCompare(b.code));
    const heads=[tr('محطة التشغيل'),tr('أيام العمل'),tr('فترات العمل'),tr('الطاقة المتزامنة'),tr('تكلفة الساعة'),tr('الحالة')];
    const stationRows=selected.map(s=>[s.name+' · '+s.code,s.days.map(d=>days()[d]).join('، '),
      s.shifts.map(w=>w.start+' – '+w.end).join('، '),s.capacity,s.rate,s.disabled?tr('معطّلة'):tr('مفعّلة')]);
    if (download) return csv('workstations-'+day,heads,stationRows);
    const calendarDay=n=>link('workstation',n<0?tr('اليوم السابق'):tr('اليوم التالي'),{...Object.fromEntries(p),from:changeDay(day,n)});
    const selector=[sf('station',tr('محطة التشغيل'),workOptions(stations()),p.get('station'),false),
      df('from',tr('يوم الجدول'),day)];
    const board=selected.length?panel(tr('جدول محطات التشغيل'),tr('تظهر الفترات المخططة بالذهبي وفترات العمل الفعلية بالأخضر.'),
      timeline(selected,day),calendarDay(-1)+calendarDay(1)):'';
    return header(tr('محطات التشغيل'),model.state.name+' · '+model.month,
      button('station',tr('محطة تشغيل جديدة'),'','primary')+link('job-card',tr('بطاقات العمل'),p.get('station')?{station:p.get('station')}:{})+
      (selected.length?csvButton()+print():''))+
      filters(p,null,selector)+board+
      panel(tr('محطات التشغيل')+' · '+F(selected.length),model.state.baseCurrency,
        table([...heads,tr('الإجراءات')],selected.map((s,i)=>{
          const [title,week,shifts,capacity,rate,enabled]=stationRows[i];
          return [E(title),E(week),'<bdi dir="ltr">'+E(shifts)+'</bdi>',F(capacity),E(rate),pill(enabled,s.disabled?'neutral':'closed'),
            button('station',tr('تعديل'),s.code)+link('job-card',tr('بطاقات العمل'),{station:s.code})];
        }),{mobileLabels:true,empty:tr('لا توجد محطات مطابقة'),hint:tr('أضف محطة وحدد أيام العمل وفتراته لتبدأ الجدولة.')}));
  }

  function commands(c,all=false) {
    const parent=order(c.order);
    if (!active(c) || !parent || parent.futureActivity || c.futureActivity) return '';
    const names=actions(),out=[];
    const act=(op,style='small')=>out.push(button(op,names[op],c.code,style));
    if (working(parent)) {
      if (started(c)) {
        act('pause','small primary');
        act('complete');
        if (all) act('abort','small danger');
        return out.join('');
      }
      if (c.status!=='completed') {
        act(c.logs.length?'resume':'start','small primary');
        act('log');
      }
      if (!c.correctiveFor && correctiveAvailable(parent,c,cards())>0)
        out.push(button('corrective',tr('بطاقة تصحيحية'),c.code));
      const canUndo=c.correctiveFor?!receivedAfter(c,parent):!corrections(c).some(active);
      if (all && c.logs.length && canUndo) act('undo','small danger');
      if (all && (beforeReceipt(parent) || c.correctiveFor) && !c.logs.length)
        out.push(button('card',tr('تعديل الجدولة'),c.code));
    }
    if (all && !c.logs.length && (working(parent) || parent.status==='stopped')) act('cancel','small danger');
    return out.join('');
  }

  function cardPage(p,download) {
    const machines=stations(),work=orders(),target=p.get('order'),people=employees.records();
    const types={normal:tr('بطاقة عمل'),corrective:tr('بطاقة تصحيحية')};
    const type=c=>c.correctiveFor?'corrective':'normal';
    const selected=cards().filter(c=>(!target || c.order===target) && (!p.get('station') || c.station===p.get('station')) &&
      (!p.get('status') || c.status===p.get('status')) &&
      (!p.get('type') || p.get('type')===type(c)) && employees.matchesCard(c,p.get('employee')) &&
      matches(p,c.code,c.order,c.item,itemName(c.item),c.operation,c.employee,c.station,label(c.station),c.note,
        c.correctiveFor,c.correctionReason,...c.logs.map(l=>l.employee)))
      .sort((a,b)=>a.order.localeCompare(b.order) || a.sequence-b.sequence || a.start.localeCompare(b.start));
    const heads=[tr('بطاقة العمل'),tr('أمر التصنيع'),tr('العملية'),tr('محطة التشغيل'),tr('البداية المخططة'),tr('النهاية المخططة')];
    if (download) return csv('job-cards-'+asOf(),[...heads,tr('الموظف'),tr('الكمية'),tr('المنجز'),tr('المدة المخططة بالدقائق'),
      tr('الوقت الفعلي بالدقائق'),tr('التكلفة المخططة'),tr('التكلفة الفعلية'),tr('الحالة'),tr('نوع البطاقة'),
      tr('البطاقة الأصلية'),tr('سبب التصحيح'),tr('تحميل تكلفة التصحيح على الإنتاج')],selected.map(c=>
      [c.code,c.order,c.operation,c.station,c.start,c.end,c.employee,c.qty,c.completed,c.minutes,c.actualMinutes,c.plannedCost,c.actualCost,
        status()[c.status],types[type(c)],c.correctiveFor,c.correctionReason,c.correctiveFor?(c.includeCost?tr('نعم'):tr('لا')):'']));
    const canSchedule=machines.some(s=>!s.disabled) && work.some(o=>beforeReceipt(o) && (!target || o.code===target));
    const actions=(canSchedule?button('card',tr('بطاقة عمل جديدة'),'','primary'):'')+
      link('workstation',tr('محطات التشغيل'))+link('employee',tr('سجلات الموظفين'))+
      link('work-order',tr('أوامر التصنيع'))+(selected.length?csvButton()+print():'');
    return header(tr('بطاقات العمل'),model.state.name+' · '+model.month,actions)+
      filters(p,status(),[sf('order',tr('أمر التصنيع'),work.filter(o=>o.status!=='draft').map(o=>[o.code,o.code+' · '+itemName(o.item)]),target,false),
        sf('station',tr('محطة التشغيل'),workOptions(machines),p.get('station'),false),
        sf('type',tr('نوع البطاقة'),Object.entries(types),p.get('type'),false),
        ...(people.length?[sf('employee',tr('الموظف'),workOptions(people),p.get('employee'),false)]:[])])+
      panel(tr('بطاقات العمل')+' · '+F(selected.length),tr('رتّب العمليات حسب تسلسل التنفيذ. يمكن جدولة عمليات بالتوازي ضمن التسلسل نفسه.'),
        table([...heads,tr('المنجز'),tr('الحالة'),tr('الإجراءات')],selected.map(c=>[
          cardLink(c)+correctionLabel(c),orderLink(c.order)+'<small>'+E(itemName(c.item))+'</small>',F(c.sequence)+' · '+E(c.operation),
          calendarLink(c)+'<small>'+employees.assignment(c)+'</small>',dateTime(c.start),dateTime(c.end),progress(c),state(c),
          link('job-card',tr('التفاصيل'),{ref:c.code})+commands(c),
        ]),{mobileLabels:true,empty:tr('لا توجد بطاقات عمل مطابقة'),
          hint:canSchedule?tr('أضف بطاقة لكل عملية في أمر التصنيع.'):tr('تتطلب الجدولة محطة مفعّلة وأمر تصنيع معتمدًا قبل أول استلام.')}))+
      routeList(target);
  }

  function routeList(target) {
    const ready=eligible().some(o=>!target || o.code===target);
    const create=stations().some(s=>!s.disabled)?button('route',tr('مسار تشغيل جديد')):link('workstation',tr('محطات التشغيل'));
    const tableRows=routes().map(r=>{
      const disabled=r.disabled || r.operations.some(o=>station(o.station)?.disabled ||
        o.employeeCodes?.some(code=>employees.inactive(employees.find(code))));
      const operations=r.operations.map(o=>F(o.sequence)+' · '+E(o.operation)+' · '+E(label(o.station))+
        (o.employee?' · '+employees.assignment(o):'')).join('<br>');
      const runs=(r.runs ?? []).map(run=>orderLink(run.order)+' · '+link('job-card',run.prefix,{order:run.order},'stock-text'));
      return [E(r.name)+'<small>'+E(r.code)+'</small>',operations,minutes(r.operations.reduce((n,o)=>n+Number(o.minutes),0)),
        runs.join('<br>') || '—',disabled?pill(tr('معطّل')):pill(tr('مفعّل'),'closed'),
        (ready && !disabled?button('route-plan',tr('إنشاء بطاقات العمل'),r.code,'primary small'):'')+
        button('route',tr('تعديل'),r.code)];
    });
    return panel(tr('مسارات التشغيل'),tr('أنشئ بطاقات جميع العمليات لأمر تصنيع لم تُجدول له بطاقات بعد.'),
      table([tr('مسار التشغيل'),tr('العمليات'),tr('المدة بالدقائق'),tr('أوامر التصنيع'),tr('الحالة'),tr('الإجراءات')],
        tableRows,{mobileLabels:true,empty:tr('لا توجد مسارات تشغيل'),hint:tr('احفظ تسلسل العمليات ومددها لاستخدامه في أوامر أخرى.')}),create);
  }


  function detail(c) {
    const fact=[[tr('أمر التصنيع'),orderLink(c.order)],[tr('الصنف'),E(itemName(c.item))],
      [tr('محطة التشغيل'),calendarLink(c)],[tr('العملية'),F(c.sequence)+' · '+E(c.operation)],
      [tr('الحالة'),state(c)],[c.correctiveFor?tr('الكمية المصحّحة'):tr('المنجز'),progress(c)],[tr('فريق العمل'),employees.assignment(c)],
      [tr('تكلفة الساعة'),E(c.rate)+' '+E(c.currency)],[tr('المدة المخططة بالدقائق'),F(c.minutes)],
      [tr('الوقت الفعلي بالدقائق'),F(c.actualMinutes)],[tr('التكلفة المخططة'),money(c.plannedCost)],
      [tr('التكلفة الفعلية'),money(c.actualCost)]];
    const message=c.futureActivity?tr('انتقل إلى شهر آخر حركة لفتح إجراءات المستند.'):c.reason || c.note;
    if (c.routing) fact.push([tr('مسار التشغيل'),E(c.routing)+' · '+F(c.routingVersion)]);
    if (c.correctiveFor) fact.push([tr('البطاقة الأصلية'),cardLink({code:c.correctiveFor})],
      [tr('العملية الأصلية'),E(c.forOperation)],[tr('سبب التصحيح'),E(c.correctionReason)],
      [tr('تحميل تكلفة التصحيح على الإنتاج'),E(c.includeCost?tr('نعم'):tr('لا'))]);
    const repairs=corrections(c);
    const title=c.correctiveFor?tr('بطاقة تصحيحية'):tr('بطاقة العمل');
    const history=(entries,reversed=false)=>table([tr('الموظف'),tr('البداية'),tr('النهاية'),tr('المدة بالدقائق'),tr('المنجز'),
        ...(reversed?[tr('السبب'),tr('المستخدم')]:[tr('ملاحظة')])],entries.map(l=>[
        employees.assignment(l),dateTime(l.start),l.end?dateTime(l.end):'—',l.end?F(l.minutes):'—',l.end?Q(qty(l.qty)):'—',
        ...(reversed?[E(l.reason),E(l.cancelledBy)]:[E(l.note)])]),{mobileLabels:true,
          empty:tr('لا توجد فترات عمل مسجلة'),hint:tr('ابدأ العمل أو سجّل فترة مكتملة.')});
    return header(c.code,title+' · '+c.operation,
      link('job-card',tr('رجوع'),{order:c.order})+commands(c,true)+print())+
      panel(title,message,list(fact))+
      (repairs.length?panel(tr('بطاقات العمل التصحيحية'),tr('التصحيح لا يزيد كمية الإنتاج.'),
        table([tr('بطاقة العمل'),tr('عملية التصحيح'),tr('الكمية المصحّحة'),tr('التكلفة الفعلية'),tr('الحالة')],
          repairs.map(r=>[cardLink(r),E(r.operation),progress(r),money(r.actualCost),state(r)]),{mobileLabels:true})): '')+
      panel(tr('سجل وقت العمل'),c.unit,history(c.logs))+
      panel(tr('المواعيد المخططة'),label(c.station),slotsTable(c.slots))+
      (c.reversals?.length?panel(tr('الفترات المعكوسة'),'',history(c.reversals,true)):'');
  }
  function slotsTable(slots) {
    return table([tr('البداية'),tr('النهاية'),tr('المدة بالدقائق')],slots.map(s=>[
      dateTime(s.start),dateTime(s.end),F(scheduleMinute(s.end)-scheduleMinute(s.start))]),{mobileLabels:true,compact:true});
  }
  function render(view,p) {
    if (!finance()) return '';
    if (view==='workstation') return workstationPage(p);
    if (view==='employee') return employees.render(p);
    const c=cards().find(c=>c.code===p.get('ref'));
    return c?detail(c):cardPage(p);
  }

  const codeField=(row,key)=>({...tf('code',tr('المرجع'),row?.code || newRef(key)),readOnly:!!row,maxLength:50});
  const notes=row=>({...noteField(),value:row?.note});
  const dateField=(name,label,value,min,max)=>({...tf(name,label,value),type:'datetime-local',min,max});
  const section=(key,name,action)=>`<fieldset class="shop-periods"><legend>${E(name)}</legend>
    <div data-shop-rows="${key}"></div><button type="button" class="btn small" data-shop-add="${key}">${E(action)}</button></fieldset>`;
  function stationEditor(s) {
    const id=prefix+'station';
    const weekdays=days().map((name,i)=>`<label><input type="checkbox" name="day${i}"
      ${(s?.days ?? [0,1,2,3,4]).includes(i)?'checked':''}>${E(name)}</label>`).join('');
    const extra=`<fieldset class="shop-days"><legend>${E(tr('أيام العمل'))}</legend>${weekdays}</fieldset>
      ${section('shift',tr('فترات العمل'),tr('إضافة فترة'))}
      ${section('holiday',tr('العطلات'),tr('إضافة عطلة'))}${field(notes(s))}`;
    fields.dialog(s?tr('تعديل المحطة'):tr('محطة تشغيل جديدة'),model.state.name,formHTML(id,[
      codeField(s,'WS'),tf('name',tr('اسم المحطة'),s?.name),
      {...nf('capacity',tr('الطاقة المتزامنة'),s?.capacity ?? 1,'1','1',tr('عدد العمليات التي يمكن تشغيلها في الوقت نفسه.')),max:999},
      nf('rate',tr('تكلفة الساعة')+' · '+model.state.baseCurrency,s?.rate ?? 0,'0.0001'),
      flag('disabled',tr('تعطيل المحطة'),s?.disabled?'yes':'no')],extra,attrs(s)));
    const form=document.getElementById(id);
    mountPeriods(form,'shift',s?.shifts ?? [{start:'08:00',end:'16:00'}]);
    mountPeriods(form,'holiday',s?.holidays ?? []);
  }
  function mountPeriods(form,key,values) {
    const host=form.querySelector('[data-shop-rows="'+key+'"]'),add=form.querySelector('[data-shop-add="'+key+'"]'),shift=key==='shift';
    let i=0;
    function sync() {
      add.disabled=host.childElementCount>=(shift?14:366);
      for (const remove of host.querySelectorAll('button')) remove.disabled=shift && host.childElementCount===1;
    }
    function append(value,index=i++) {
      i=Math.max(i,index+1);
      const row=document.createElement('div');
      row.className='shop-period';
      row.dataset.index=index;
      const time=(part,title)=>field({...tf(part+index,title,value?.[part]),type:'time'});
      row.innerHTML=(shift?time('start',tr('البداية'))+time('end',tr('النهاية')):
        field({...df('holiday'+index,tr('تاريخ العطلة'),value),min:'2000-01-01',max:'2099-12-31'}))+
        `<button type="button" class="btn small danger ghost">${E(tr('حذف'))}</button>`;
      row.querySelector('button').onclick=()=>{row.remove();sync();};
      host.append(row);
      sync();
    }
    for (const value of values) append(value);
    add.onclick=()=>append();
    host.restore=prev=>{
      host.replaceChildren();
      for (const row of prev.children) append(undefined,Number(row.dataset.index));
      sync();
    };
  }
  function restore(form,previous) {
    for (const host of form.querySelectorAll('[data-shop-rows]'))
      host.restore(previous.querySelector('[data-shop-rows="'+host.dataset.shopRows+'"]'));
    if (form.dataset.sourceVersion!==previous.dataset.sourceVersion) previous.dataset.stale='yes';
  }

  function routeEditor(route) {
    const id=prefix+'route',all=stations();
    const extra=`<div data-shop-rows="operations"></div>
      <button type="button" class="btn small" data-shop-op>${E(tr('إضافة عملية'))}</button>${field(notes(route))}`;
    const controls=[codeField(route,'RT'),tf('name',tr('اسم المسار'),route?.name),
      flag('disabled',tr('تعطيل المسار'),route?.disabled?'yes':'no')];
    fields.dialog(route?tr('تعديل مسار التشغيل'):tr('مسار تشغيل جديد'),model.state.name,
      formHTML(id,controls,extra,attrs(route)));
    const form=document.getElementById(id),host=form.querySelector('[data-shop-rows]'),add=form.querySelector('[data-shop-op]');
    let serial=0;
    function sync() {
      add.disabled=host.childElementCount>=50;
      [...host.children].forEach((group,i)=>{
        group.querySelector('legend').textContent=tr('العملية')+' '+F(i+1);
        group.querySelector('[data-remove]').disabled=host.childElementCount===1;
      });
    }
    function append(op={},index=serial++) {
      serial=Math.max(serial,index+1);
      const row=document.createElement('fieldset');
      row.className='shop-periods';
      row.dataset.index=index;
      const last=host.lastElementChild?.querySelector('[name^=sequence]');
      const available=all.filter(s=>!s.disabled || s.code===op.station);
      const fieldsForRow=[
        tf('operation'+index,tr('العملية'),op.operation),
        sf('station'+index,tr('محطة التشغيل'),workOptions(available),op.station ?? available[0]?.code),
        {...nf('sequence'+index,tr('تسلسل العملية'),op.sequence ?? Number(last?.value || 0)+1,'1','1'),max:999},
        {...nf('minutes'+index,tr('المدة المخططة بالدقائق'),op.minutes ?? 60,'1','1'),max:525600}];
      row.innerHTML=`<legend></legend><div class="form-grid">${fieldsForRow.map(field).join('')}</div>${employees.picker(op,index)}
        <button type="button" class="btn small ghost danger" data-remove>${E(tr('حذف'))}</button>`;
      row.querySelector('[data-remove]').onclick=()=>{row.remove();sync();};
      host.append(row);
      sync();
    }
    for (const op of route?.operations ?? [{}]) append(op);
    add.onclick=()=>append();
    host.restore=previous=>{
      host.replaceChildren();
      for (const group of previous.children) append(route?.operations[Number(group.dataset.index)],Number(group.dataset.index));
    };
  }
  function planRoute(route) {
    const id=prefix+'route-plan',ready=eligible(),all=stations(),jobs=cards();
    const chosen=ready.find(o=>o.code===params().get('order')) ?? ready[0];
    if (!chosen) return;
    const initial=o=>{
      const min=minimumDate(o);
      return (o.plannedStart && o.plannedStart>min?o.plannedStart:min)+'T'+station(route.operations[0].station).shifts[0].start;
    };
    const controls=[sf('order',tr('أمر التصنيع'),ready.map(o=>[o.code,o.code+' · '+itemName(o.item)]),chosen.code),
      {...tf('prefix',tr('بادئة أرقام البطاقات'),newRef('JC')),maxLength:40},
      dateField('start',tr('البداية المخططة'),initial(chosen)),flag('auto',tr('الجدولة التلقائية'),'yes')];
    fields.dialog(tr('إنشاء بطاقات العمل'),route.name,
      formHTML(id,controls,'<section class="shop-preview" aria-live="polite"></section>',attrs(route)));
    const form=document.getElementById(id),area=form.querySelector('.shop-preview');
    function update(e) {
      const {order:choice,start,auto}=form.elements;
      const target=order(choice.value);
      start.setCustomValidity('');
      if (!target) {area.textContent='';return;}
      if (e?.target===choice) start.value=initial(target);
      start.min=minimumDate(target)+'T00:00';
      const earliest=target.dependencyEnd>start.value?target.dependencyEnd:start.value;
      const schedule=(auto.value==='yes' || start.value===earliest) &&
        scheduleRoute(route.operations,all,jobs,earliest,auto.value==='yes',employees.records());
      if (!schedule) {
        const warning=tr('لا تتسع الفترات المتاحة لهذه العملية. راجع مواعيد المحطة وتسلسل العمليات.');
        start.setCustomValidity(warning);
        area.textContent=warning;
        return;
      }
      area.innerHTML=`<strong>${E(itemName(target.item))} · ${Q(qty(target.qty))} ${E(target.unit)}</strong>`+
        table([tr('العملية'),tr('محطة التشغيل'),tr('البداية'),tr('النهاية'),tr('التكلفة المخططة')],
          schedule.map(o=>[E(o.operation),E(label(o.station)),dateTime(o.start),dateTime(o.end),
            price(station(o.station).rate,o.minutes)]),{mobileLabels:true,compact:true});
    }
    for (const ev of ['input','draft-restored']) form.addEventListener(ev,update);
    update();
  }

  const price=(rate,duration)=>{
    const minor=minorUnits(rate,4);
    if (minor==null || !Number.isSafeInteger(duration)) return '—';
    return M(Number((BigInt(minor)*BigInt(duration)*BigInt(moneyScale(model.state))+300000n)/600000n));
  };
  const minimumDate=o=>model.state.closedThrough && model.state.closedThrough>=o.date?
    changeDay(model.state.closedThrough,1):o.date;
  function scheduleEditor(row,source) {
    const id=prefix+(source && !row?'corrective':'card'),p=params();
    const ready=orders().filter(o=>source?working(o) && o.code===source.order:beforeReceipt(o)),available=stations().filter(s=>!s.disabled);
    if (!ready.length || !available.length) return;
    const chosen=ready.find(o=>o.code===(row?.order || p.get('order'))) ?? ready[0];
    const machine=available.find(s=>s.code===(row?.station || source?.station || p.get('station'))) ?? available[0];
    const peers=code=>cards().filter(c=>active(c) && !c.correctiveFor && c.order===code && c.code!==row?.code);
    const next=code=>Math.max(0,...peers(code).map(c=>c.sequence))+1;
    const initial=(o,s)=>{
      const min=minimumDate(o);
      const date=o.plannedStart && o.plannedStart>min?o.plannedStart:min;
      return date+'T'+s.shifts[0].start;
    };
    const max=source?correctiveAvailable(chosen,source,cards().filter(c=>c.code!==row?.code))/1000:0;
    if (source && !max) return;
    const step=model.state.items.find(i=>i.code===chosen.item)?.wholeUnit?'1':'0.001';
    const earliest=source?.logs.at(-1)?.end;
    const controls=[codeField(row,source?'FIX':'JC'),
      {...sf('order',tr('أمر التصنيع'),ready.map(o=>[o.code,o.code+' · '+itemName(o.item)]),chosen.code),disabled:!!row || !!source},
      tf('operation',source?tr('عملية التصحيح'):tr('العملية'),row?.operation),
      ...(source?[
        {...nf('qty',tr('الكمية المطلوب تصحيحها')+' · '+chosen.unit,row?.qty ?? max,step,step),max},
        {...tf('reason',tr('سبب التصحيح'),row?.correctionReason),maxLength:500,full:true},
        flag('includeCost',tr('تحميل تكلفة التصحيح على الإنتاج'),row?.includeCost?'yes':'no'),
        {...nf('rate',tr('تكلفة الساعة')+' · '+model.state.baseCurrency,row?.rate ?? '','0.0001'),required:false},
      ]:[{...nf('sequence',tr('تسلسل العملية'),row?.sequence ?? next(chosen.code),'1','1'),readOnly:!!row,max:999}]),
      sf('station',tr('محطة التشغيل'),workOptions(available),machine.code),
      dateField('start',tr('البداية المخططة'),row?.start ?? earliest ?? initial(chosen,machine)),
      {...nf('minutes',tr('المدة المخططة بالدقائق'),row?.minutes ?? 60,'1','1'),max:525600},
      {...flag('auto',tr('الجدولة التلقائية'),row?.auto===false?'no':'yes'),full:true,
        help:tr('توزّع الجدولة التلقائية وقت العملية على الفترات المتاحة وتتجاوز العطلات والتعارضات.')},notes(row)];
    const selected=employees.find(p.get('employee'));
    const crew=row ?? source ?? (!employees.inactive(selected)?{employeeCode:selected.code}:null);
    const extra=employees.picker(crew)+'<section class="shop-preview" aria-live="polite"></section>';
    const sourceAttrs=source?` data-source="${E(source.code)}" data-source-version="${source.version}"`:'';
    fields.dialog(row?tr('تعديل الجدولة'):source?tr('بطاقة تصحيحية'):tr('بطاقة عمل جديدة'),
      source?[source.code,source.operation,tr('التصحيح لا يزيد كمية الإنتاج.')].join(' · '):model.state.name,
      formHTML(id,controls,extra,attrs(row)+sourceAttrs));
    const form=document.getElementById(id),preview=form.querySelector('.shop-preview');
    function update(e) {
      const {order:orderInput,station:chosenStation,minutes:duration,start,sequence,auto,rate}=form.elements;
      const s=station(chosenStation.value),parent=order(orderInput.value);
      start.setCustomValidity('');
      if (!s || !parent) {preview.textContent='';return;}
      if (!source && e?.target===orderInput) {
        sequence.value=String(next(parent.code));
        start.value=initial(parent,s);
      }
      start.min=minimumDate(parent)+'T00:00';
      if (rate) rate.placeholder=s.rate;
      const other=source?[]:peers(parent.code);
      let first=start.value;
      if (!first || !duration.value) {preview.textContent='';return;}
      if (earliest>first) first=earliest;
      if (parent.dependencyEnd>first) first=parent.dependencyEnd;
      for (const c of other) if (c.sequence<Number(sequence.value) && c.end>first) first=c.end;
      const automatic=auto.value==='yes';
      const result=(automatic || first===start.value) &&
        scheduleSlots(s,first,duration.value,cards(),automatic,row?.code,employees.preview(form));
      if (!result || other.some(c=>c.sequence>Number(sequence.value) && c.start<result.at(-1).end)) {
        const warning=tr('لا تتسع الفترات المتاحة لهذه العملية. راجع مواعيد المحطة وتسلسل العمليات.');
        start.setCustomValidity(warning);
        preview.textContent=warning;
        return;
      }
      const amount=source?form.elements.qty.value:parent.qty;
      preview.innerHTML=`<div class="shop-preview-head"><strong>${E(itemName(parent.item))} · ${Q(qty(amount))} ${E(parent.unit)}</strong>
        <span>${E(tr('التكلفة المخططة'))} ${price(rate?.value || s.rate,Number(duration.value))} ${E(model.state.baseCurrency)}</span></div>`+
        slotsTable(result.slice(0,12))+(result.length>12?`<p class="caption">${E(tr('عدد الفترات'))} · ${F(result.length)} · ${dateTime(result.at(-1).end)}</p>`:'');
    }
    for (const ev of ['input','draft-restored']) form.addEventListener(ev,update);
    update();
  }

  function activityEditor(op,c) {
    const id=prefix+op,confirm=['undo','abort','cancel'].includes(op);
    const open=started(c),finish=op==='pause' || op==='complete',last=c.logs.at(-1);
    const machine=station(c.station),remaining=qty(c.qty)-qty(c.completed);
    const controls=[];
    if (confirm) controls.push({...tf('reason',tr('السبب')),full:true,maxLength:500});
    else {
      const parent=order(c.order);
      const min=[minimumDate(parent)+'T00:00',parent.dependencyEnd,c.correctiveStart].filter(Boolean).sort().at(-1),max=today()+'T23:59';
      const time=today()+'T'+nowTime();
      const planned=c.slots.find(s=>!last || s.end>last.end) ?? c.slots.at(-1);
      let start=op==='log'?planned.start:time;
      if (last?.end && last.end>start) start=last.end;
      if (finish) start=last.start;
      if (!finish) controls.push(dateField('start',tr('البداية'),start,last?.end && last.end>min?last.end:min,max));
      if (finish || op==='log') {
        const step=model.state.items.find(i=>i.code===c.item)?.wholeUnit?1:0.001;
        const limit=op==='pause'?Math.max(0,remaining-step*1000)/1000:remaining/1000;
        controls.push(dateField('end',tr('النهاية'),finish?time:planned.end,min,max),
          {...nf('qty',c.correctiveFor?tr('الكمية المصحّحة'):tr('الكمية المنجزة'),op==='pause'?0:remaining/1000,String(step)),max:limit,readOnly:op==='complete'});
      }
      controls.push(notes());
    }
    const intro=`<div class="shop-preview"><strong>${E(label(c.station))} · ${E(c.operation)}</strong>
      <p>${progress(c)}</p>
      ${open || op==='undo'?`<p>${E(last.employee)} · ${dateTime(last.start)} ${last.end?'– '+dateTime(last.end):''}</p>`:''}
      ${!confirm?`<div>${E(tr('فترات العمل'))} · ${machine.shifts.map(s=>'<bdi dir="ltr">'+E(s.start+' – '+s.end)+'</bdi>').join(' · ')}</div>
      <p aria-live="polite" data-log-preview></p>`:''}</div>`;
    const team=!confirm && !finish?employees.picker(last ?? c,'',true):'';
    fields.dialog(actions()[op],c.code,formHTML(id,controls,team+intro,attrs(c)));
    if (confirm) return;
    const form=document.getElementById(id);
    const update=()=>{
      const {start,end}=form.elements;
      const stamp=finish?last.start:start.value;
      const area=form.querySelector('[data-log-preview]');
      const duration=end?scheduleMinute(end.value)-scheduleMinute(stamp):0;
      const bad=stamp && (!end || end.value) && (!inShift(machine,stamp,end?.value) || end && !(duration>0));
      const entry={...(finish?last:employees.preview(form)),start:stamp,end:end?.value};
      const conflict=stamp && (!end || end.value) && !bad && !logFits(machine,cards(),c.code,entry,employees.records());
      const warning=bad?tr('حدّد وقت العمل ضمن فترة واحدة من فترات المحطة.'):
        conflict?tr('تحقّق من تفرغ المحطة والموظفين في هذه الفترة.'):'';
      (end || start).setCustomValidity(warning);
      area.innerHTML=warning?E(warning):duration>0?
        minutes(duration)+' · '+price(c.rate,duration)+' '+E(c.currency):'';
    };
    for (const event of ['input','draft-restored']) form.addEventListener(event,update);
    update();
  }
  function dialog(name,id) {
    if (!finance()) return;
    const op=name.slice(prefix.length);
    if (op==='employee') return employees.editor(employees.find(id),section,mountPeriods);
    if (op==='station') return stationEditor(station(id));
    if (op==='route' || op==='route-plan') {
      const route=routes().find(r=>r.code===id);
      if (id && !route) return;
      return op==='route'?routeEditor(route):planRoute(route);
    }
    const c=cards().find(r=>r.code===id);
    if (id && !c || c?.futureActivity) return;
    if (op==='corrective' && c) return scheduleEditor(null,c);
    if (op==='card') return scheduleEditor(c,c?.correctiveFor && cards().find(source=>source.code===c.correctiveFor));
    if (c && Object.hasOwn(actions(),op)) return activityEditor(op,c);
  }
  function action(name,id) {
    if (!finance()) return;
    if (name===prefix+'export') {
      const view=ui.stock.active();
      return (view==='employee'?employees.render:view==='job-card'?cardPage:workstationPage)(params(),true);
    }
    return ui.dialogs.openDialog(name,id);
  }
  function submit(form,raw) {
    const code=form.dataset.original || raw.code,version=Number(form.dataset.version);
    const op=form.id.slice(prefix.length);
    const kind=op==='employee'?'stock-employee':op==='station'?'stock-workstation':op.startsWith('route')?'stock-routing':'stock-job-card';
    const save=values=>ui.stock.save({kind,code,version,values});
    if (op==='route') {
      const operations=[...form.querySelectorAll('[data-shop-rows="operations"] [data-index]')].map(row=>{
        const i=row.dataset.index;
        return {operation:raw['operation'+i],station:raw['station'+i],minutes:raw['minutes'+i],
          sequence:raw['sequence'+i],...employees.read(form,i)};
      });
      return save({action:'save',name:raw.name,note:raw.note,disabled:raw.disabled==='yes',operations});
    }
    if (op==='route-plan') return save({action:'schedule',order:raw.order,prefix:raw.prefix,start:raw.start,auto:raw.auto==='yes'});
    if (op==='station' || op==='employee') {
      const indices=key=>[...form.querySelectorAll('[data-shop-rows="'+key+'"] [data-index]')].map(el=>el.dataset.index);
      const holidays=indices('holiday').map(i=>raw['holiday'+i]);
      if (op==='employee') {
        const {name,username,payrollId,department,designation,joiningDate,relievingDate,note}=raw;
        return save({action:'save',name,username,payrollId,department,designation,joiningDate,relievingDate,note,
          holidays,disabled:raw.disabled==='yes'});
      }
      return save({action:'save',name:raw.name,rate:raw.rate,capacity:raw.capacity,disabled:raw.disabled==='yes',note:raw.note,
        days:days().map((_,i)=>i).filter(i=>form.elements['day'+i].checked),
        shifts:indices('shift').map(i=>({start:raw['start'+i],end:raw['end'+i]})),
        holidays});
    }
    if (op==='card' || op==='corrective') {
      const {operation,station,sequence,minutes,start,note,reason,qty,rate}=raw;
      const correction=form.dataset.source?{correctiveFor:form.dataset.source,originalVersion:Number(form.dataset.sourceVersion),
        qty,reason,rate:rate || undefined,includeCost:raw.includeCost==='yes'}:{};
      return save({action:'submit',order:form.elements.order.value,operation,station,sequence,minutes,start,note,
        auto:raw.auto==='yes',...correction,...employees.read(form)});
    }
    const {start,end,qty,note,reason}=raw;
    return save({action:op,start,end,qty,note,reason,...(start && employees.read(form))});
  }
  return {render,action,dialog,submit,restore};
}
