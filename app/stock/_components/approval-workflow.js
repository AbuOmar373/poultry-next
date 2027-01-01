import {conditionFields,conditionOperators} from '../../../public/stock-approvals.js';
import {stockControls} from './shared.js';

const fieldName=tr=>({qty:tr('الكمية'),amount:tr('المبلغ'),rejectedQty:tr('الكمية المرفوضة'),
  supplier:tr('المورّد'),location:tr('المستودع'),item:tr('الصنف')});
const operators={eq:'=',ne:'≠',gt:'>',gte:'≥',lt:'<',lte:'≤'};
const stateLabel=(states,i,tr)=>i==='approved'?tr('معتمد'):i==='rejected'?tr('مرفوض'):
  (i+1)+' · '+(states[i] || tr('الحالة'));

export function describeWorkflow(w,tr,assignee) {
  return w.transitions.map(t=>{
    const c=t.condition;
    const rule=c?[fieldName(tr)[c.field],operators[c.operator],c.value].join(' '):'';
    return [w.states[t.from],t.action,rule,t.expression || (t.hasExpression && tr('تعبير الشرط')),
      (t.script || t.hasTask) && tr('مهمة الانتقال'),assignee(t),t.allowSelf?tr('الموافقة الذاتية'):'',
      '← '+stateLabel(w.states,t.to,tr)].filter(Boolean).join(' · ');
  });
}

export function workflowFields(form) {
  const value=(name,index)=>form.elements[name+index]?.value ?? '';
  const states=[...form.querySelectorAll('[data-workflow-state]')].map((_,i)=>value('stateName',i));
  const transitions=[...form.querySelectorAll('[data-workflow-route]')].map((section,i)=>{
    const field=value('routeField',i),to=value('routeTo',i);
    const expression=value('routeExpression',i),script=value('routeScript',i);
    return {from:Number(section.dataset.workflowRoute),to:/^\d+$/.test(to)?Number(to):to,
      action:value('routeAction',i),role:value('routeRole',i),username:value('routeUser',i),
      allowSelf:value('routeSelf',i)==='yes',...(expression && {expression}),...(script && {script}),
      ...(field && {condition:{field,operator:value('routeOperator',i),value:value('routeValue',i)}})};
  });
  const validate=form.elements.workflowValidate?.value;
  const python=form.elements.workflowRuntime?.value==='python';
  return {states,transitions,...(validate && {validate}),...(python && {runtime:'python'})};
}

export function mountWorkflow(ui,form,source,roles) {
  const {model,fields:{field,sf,tf,nf,flag},format:{E,F},i18n:{tr}}=ui;
  const {locations,chooseItems}=stockControls(ui);
  const {branching,target,operation,allowSelf}=form.elements;
  const panel=form.querySelector('[data-workflow-panel]');
  const linear=form.querySelector('[data-linear]');
  const labels=fieldName(tr);
  const route=(from,to='approved')=>({from,to,role:'owner',action:to==='rejected'?tr('رفض'):tr('موافقة')});
  const starter=()=>({states:[tr('مراجعة')],transitions:[route(0),route(0,'rejected')]});
  const destinations=(states,from)=>['approved','rejected',...states.keys()]
    .filter(n=>n!==from).map(n=>[n,stateLabel(states,n,tr)]);
  const people=(role,user)=>{
    const list=(model.state.shopUsers ?? []).filter(u=>u.role===role).map(u=>[u.username,u.name+' · '+u.username]);
    if (user && !list.some(([id])=>id===user)) list.push([user,user+' · '+tr('معطّل')]);
    return list;
  };
  const userField=(i,t)=>field({...sf('routeUser'+i,tr('اسم المستخدم'),people(t.role,t.username),t.username,false),emptyLabel:tr('الكل')});
  function conditionInputs(i,c) {
    if (!c?.field) return '';
    const ops=conditionOperators(c.field);
    const input='routeValue'+i,label=tr('القيمة');
    const spec=c.field==='supplier'?tf(input,label,c.value):
      c.field==='item'?sf(input,label,chooseItems(),c.value):
      c.field==='location'?sf(input,label,locations(),c.value):
      nf(input,label,c.value,c.field==='amount'?undefined:'0.001');
    return field(sf('routeOperator'+i,tr('المقارنة'),ops.map(op=>[op,operators[op]]),c.operator || ops[0]))+field(spec);
  }
  function scriptField(name,label,source,example,max=3000) {
    return `<div class="field"><label for="approval-${name}">${E(label)}</label>
      <textarea dir="ltr" id="approval-${name}" name="${name}" maxlength="${max}" data-script-limit="${max}"
        spellcheck="false" autocomplete="off" rows="${max===500?2:5}"
        placeholder="${E(example)}">${E(source || '')}</textarea></div>`;
  }
  const validation=w=>`<details class="stock-workflow-script" ${w.validate?'open':''}>
    <summary>${E(tr('نص التحقق عند التقديم'))}</summary>
    <p class="caption" data-standard-help>${E(tr('يُنفّذ عند تقديم الطلب. استخدم مسافات للمحاذاة وشرطًا واحدًا في كل سطر.'))}</p>
    <p class="caption" data-python-help>${E(tr('يُنفّذ عند تقديم الطلب. مثال لحساب الكمية من بنود المستند'))}</p>
    <code dir="ltr" data-python-help>total = sum(row.qty for row in doc.items)<br>if total &gt; 100:<br>    doc.priority = "High"</code>
    ${scriptField('workflowValidate',tr('نص التحقق عند التقديم'),w.validate,
      'if doc.qty > 100:\n    frappe.throw("'+tr('راجع الكمية')+'")')}
    <p class="caption">${E(tr('يمكن تعديل أولوية طلب الموافقة وملاحظة المراجعة فقط. تظهر الرسائل في سجل القرارات.'))}</p>
    <code dir="ltr">doc.priority = "High"<br>doc.review_note = frappe.session.user</code>
  </details>`;
  const scripts=(t,i)=>`<details class="stock-workflow-script" ${t.expression || t.script?'open':''}>
    <summary>${E(tr('تعبير الشرط ومهمة الانتقال'))}</summary>
    <p class="caption">${E(tr('يجب أن يتحقق التعبير مع شرط الانتقال. تُنفّذ المهمة عند اختيار الإجراء.'))}</p>
    ${scriptField('routeExpression'+i,tr('تعبير الشرط'),t.expression,'doc.qty >= 10 and "MAIN" in doc.warehouses',500)}
    ${scriptField('routeScript'+i,tr('مهمة الانتقال'),t.script,
      'if not doc.reason:\n    frappe.throw("'+tr('أدخل السبب')+'")\nfrappe.msgprint(doc.action)')}
    <p class="caption">${E(tr('يشير المبلغ إلى قيمة العملية إن توفرت. تحقّق من وجودها قبل المقارنة.'))}</p>
    <code dir="ltr">doc.grand_total is not None and doc.grand_total &gt; 200</code>
  </details>`;
  function draw(w) {
    const {states,transitions}=w;
    const conditions=conditionFields(target.value,operation.value).map(key=>[key,labels[key]]);
    const renderRoute=(t,i)=>`<div data-workflow-route="${t.from}">
      <div class="form-grid">
        ${field({...tf('routeAction'+i,tr('اسم الإجراء'),t.action),maxLength:80})}
        ${field(sf('routeTo'+i,tr('الحالة التالية'),destinations(states,t.from),t.to))}
        ${field(sf('routeRole'+i,tr('الدور'),Object.entries(roles),t.role))}
        <div data-route-user>${userField(i,t)}</div>
        ${field(flag('routeSelf'+i,tr('الموافقة الذاتية'),t.allowSelf?'yes':'no'))}
        ${field({...sf('routeField'+i,tr('شرط الانتقال'),conditions,t.condition?.field,false),emptyLabel:tr('بدون شرط')})}
        <div class="stock-route-condition" data-route-condition>${conditionInputs(i,t.condition)}</div>
      </div>
      ${scripts(t,i)}
      <button class="btn small danger" type="button" data-delete-route>${E(tr('حذف الانتقال'))}</button>
      </div>`;
    // Transitions are displayed state by state. Number the fields in the
    // same order as the DOM so decisions remain stable after edits.
    let next=0;
    const ordered=[];
    panel.innerHTML=`<h3>${E(tr('حالات المسار وانتقالاته'))}</h3>
      <p class="caption">${E(tr('ابدأ بالحالة الأولى. حدّد لكل إجراء الحالة التالية والمراجع وشرط الانتقال.'))}</p>
      <p class="caption">${E(tr('عند تحقق شرط يُستبعد الانتقال الأمامي غير المشروط. يمكن الإعادة إلى حالة سبق المرور بها مع توضيح السبب.'))}</p>
      ${field(sf('workflowRuntime',tr('تشغيل النصوص'),[
        ['standard',tr('نصوص بيّاض')],['python',tr('Python في بيئة معزولة')]],w.runtime || 'standard'))}
      <p class="caption" data-python-help>${E(tr('يسري الاختيار على نص التحقق وشروط الانتقال ومهامه. تتاح دوال Python ومكتبتها القياسية دون اتصال بالشبكة أو ملفات الخادم.'))}</p>
      ${validation(w)}
      ${states.map((name,i)=>`<fieldset data-workflow-state>
        <legend>${E(tr('الحالة'))} ${F(i+1)}</legend>
        ${field({...tf('stateName'+i,tr('اسم الحالة'),name),maxLength:80})}
        ${transitions.filter(t=>t.from===i).map(t=>{ordered.push(t);return renderRoute(t,next++);}).join('')}
        <div class="stock-route-buttons"><button type="button" data-add-route class="btn small" ${transitions.length>=60?'disabled':''}>${E(tr('إضافة انتقال'))}</button>
        <button type="button" class="btn small danger" data-delete-state ${states.length===1?'disabled':''}>${E(tr('حذف الحالة'))}</button></div>
      </fieldset>`).join('')}
      <button type="button" class="btn small" data-add-state ${states.length>=10?'disabled':''}>${E(tr('إضافة حالة'))}</button>`;
    const runtime=form.elements.workflowRuntime;
    runtime.onchange=()=>{
      const python=runtime.value==='python';
      for (const element of panel.querySelectorAll('[data-python-help]')) element.hidden=!python;
      for (const element of panel.querySelectorAll('[data-standard-help]')) element.hidden=python;
      for (const input of panel.querySelectorAll('[data-script-limit]')) {
        const base=Number(input.dataset.scriptLimit);
        input.maxLength=python?(base===500?1000:12000):base;
        input.rows=base===500?2:python?8:5;
      }
    };
    runtime.onchange();
    const read=()=>workflowFields(form);
    panel.querySelector('[data-add-state]').onclick=()=>{
      const w=read(),index=w.states.length;
      w.states.push('');
      if (w.transitions.length<60) w.transitions.push(route(index));
      draw(w);
      form.elements['stateName'+index].focus();
    };
    panel.querySelectorAll('[data-workflow-state]').forEach((section,i)=>{
      section.querySelector('[data-add-route]').onclick=()=>{
        const w=read();
        w.transitions.push({...route(i),action:''});
        draw(w);
        [...panel.querySelectorAll('[data-workflow-route="'+i+'"]')].at(-1).querySelector('input').focus();
      };
      section.querySelector('[data-delete-state]').onclick=()=>{
        const w=read();
        w.states.splice(i,1);
        w.transitions=w.transitions.filter(t=>t.from!==i).map(t=>({...t,
          from:t.from>i?t.from-1:t.from,to:t.to===i?'':t.to>i?t.to-1:t.to}));
        draw(w);
      };
      form.elements['stateName'+i].oninput=e=>{
        for (const option of panel.querySelectorAll('select[name^="routeTo"] option[value="'+i+'"]'))
          option.textContent=(i+1)+' · '+e.target.value;
      };
    });
    panel.querySelectorAll('[data-workflow-route]').forEach((section,i)=>{
      const t=ordered[i];
      form.elements['routeRole'+i].onchange=e=>{
        section.querySelector('[data-route-user]').innerHTML=userField(i,{role:e.target.value});
      };
      form.elements['routeField'+i].onchange=e=>{
        section.querySelector('[data-route-condition]').innerHTML=conditionInputs(i,{field:e.target.value});
      };
      if (t.condition && !conditions.some(([key])=>key===t.condition.field))
        form.elements['routeField'+i].onchange({target:{value:''}});
      section.querySelector('[data-delete-route]').onclick=()=>{
        const w=read();
        w.transitions.splice(i,1);
        draw(w);
      };
    });
  }
  const toggle=()=>{
    const enabled=branching.value==='yes';
    linear.hidden=allowSelf.closest('.field').hidden=allowSelf.disabled=enabled;
    for (const el of linear.querySelectorAll('input,select')) el.disabled=enabled;
    panel.hidden=panel.disabled=!enabled;
    if (enabled && !panel.childElementCount) draw(source ?? starter());
  };
  branching.onchange=toggle;
  const refresh=()=>{
    if (panel.childElementCount) draw(workflowFields(form));
  };
  operation.addEventListener('change',refresh);
  target.addEventListener('change',refresh);
  toggle();
  return previous=>{
    branching.value=previous.elements.branching.value;
    if (previous.querySelector('[data-workflow-state]')) draw(workflowFields(previous));
    toggle();
  };
}
