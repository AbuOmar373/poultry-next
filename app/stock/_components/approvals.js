import {renderCustomFields} from './custom-fields.js';
import {stockControls} from './shared.js';
import {bulkApprovals} from './approval-bulk.js';
import {describeWorkflow,mountWorkflow,workflowFields} from './approval-workflow.js';
import {amountCondition,approvalTargets,mayReview,reviewChoices,supplierTargets,voucherPurposes} from '../../../public/stock-approvals.js';

const prefix='stock-approval-';
const yes=v=>v?'yes':'no';
const stepsIn=form=>[...form.querySelectorAll('[data-approval-step]')].map(section=>{
  const value=key=>section.querySelector('[data-step-'+key+'] select, [data-step-'+key+'] input').value;
  return {name:value('name'),role:value('role'),username:value('username')};
});

export function createApprovals(ui) {
  const {model,fields,permissions:{owner,finance},format:{E,F,Q,M},i18n:{tr}}=ui;
  const {header,btn,table,panel,pill,list}=ui.widgets;
  const {tf,sf,field,nf,flag,formHTML,newRef}=fields;
  const {rows,attrs,filters,matches,locations,chooseItems,quantity}=stockControls(ui);
  const bulk=bulkApprovals(ui,attrs);
  const title=()=>tr('موافقات المخزون');
  const button=(op,text,id='',style='small')=>btn(text,prefix+op,id,style);
  const link=(label,params={},style='btn')=>ui.stock.link('approvals',label,params,style);
  const request=id=>rows('approval').find(r=>r.code===id);
  const rule=id=>rows('approval-rule').find(r=>r.code===id);
  const amount=(v,r)=>r.kind==='stock-landed-cost' || r.kind==='stock-standard-cost'?M(v):E(v);
  const priorities=['Low','Medium','High','Urgent'];
  const priority=r=>priorities.indexOf(r.workflowFields?.priority || 'Medium');
  const taskFields=fields=>fields?
    (fields.priority?note(tr('الأولوية')+' · '+[tr('منخفضة'),tr('متوسطة'),tr('مرتفعة'),tr('عاجلة')][priorities.indexOf(fields.priority)]):'')+
    (fields.review_note?note(tr('ملاحظة المراجعة')+' · '+fields.review_note):''):'';
  const taskLog=h=>(h.tasks ?? []).map(t=>'<div class="stock-workflow-result">'+
    E(t.policy)+' · '+E(t.state)+(t.runtime==='python'?' · Python':'')+taskFields(t.updates)+t.messages.map(note).join('')+'</div>').join('');
  const statuses=()=>({pending:tr('بانتظار الموافقة'),approved:tr('معتمد'),rejected:tr('مرفوض'),withdrawn:tr('مسحوب')});
  const badge=r=>pill(statuses()[r.status],r.status==='approved'?'closed':r.status==='pending'?'open':'neutral');
  const targets=()=>({'stock-request':tr('طلب مواد'),'stock-voucher':tr('قيد مخزون'),'stock-work-order':tr('أمر التصنيع'),
    'stock-sales-order':tr('أمر بيع'),'stock-purchase-order':tr('أمر شراء'),
    'stock-subcontract-order':tr('أمر تعاقد من الباطن'),'stock-purchase-receipt':tr('إشعار استلام'),
    'stock-subcontract-purchase':tr('أوامر شراء خدمات التعاقد'),
    'stock-delivery-note':tr('إشعار تسليم'),'stock-bom':tr('قائمة المواد'),'stock-landed-cost':tr('سند تكلفة الوصول'),
    'stock-standard-cost':tr('التكلفة المعيارية للصنف')});
  const actions=()=>({submit:tr('اعتماد المستند'),receive:tr('استلام'),transfer:tr('نقل'),return:tr('إرجاع'),
    'return-rejected':tr('إرجاع المرفوضات'),'return-products':tr('إرجاع منتجات المقاول'),reverse:tr('عكس آخر حركة'),cancel:tr('إلغاء'),reserve:tr('حجز'),
    release:tr('تحرير الحجز'),stop:tr('إيقاف'),resume:tr('استئناف'),close:tr('إغلاق'),bill:tr('فوترة'),
    'cancel-bill':tr('إلغاء الفاتورة'),'cancel-return':tr('إلغاء المرتجع')});
  const purposes=()=>({transfer:tr('نقل مخزني'),consume:tr('استهلاك فعلي'),waste:tr('تلف مواد'),adjust:tr('جرد مادة'),
    open_stock:tr('افتتاح مادة'),stock_issue:tr('صرف مواد'),stock_receipt:tr('استلام مواد'),repack:tr('إعادة تعبئة'),
    disassemble:tr('تفكيك'),issue:tr('صرف مواد'),purchase:tr('شراء مواد')});
  const decisions=()=>({submit:tr('تقديم الطلب'),approve:tr('موافقة'),reject:tr('رفض'),withdraw:tr('سحب الطلب')});
  const roles=()=>({owner:tr('المالك'),accountant:tr('محاسب')});
  const assignee=s=>[roles()[s.role],s.username].filter(Boolean).join(' · ');
  const mayWithdraw=r=>r.status==='pending' && (owner() || model.user.username===r.requester);
  const timestamp=s=>`<bdi dir="ltr">${E(s.slice(0,16).replace('T',' '))} UTC</bdi>`;
  const note=s=>s?'<small>'+E(s)+'</small>':'';
  const label=r=>targets()[r.target]+' · '+actions()[r.operation];
  const tableOpts={mobileLabels:true};

  function policies() {
    const data=rows('approval-rule').sort((a,b)=>a.code.localeCompare(b.code));
    const conditions=r=>[r.purpose && purposes()[r.purpose],r.location,r.item,r.supplier,
      Number(r.minQty)>0 && tr('الكمية')+' ≥ '+r.minQty,Number(r.minAmount)>0 && tr('المبلغ')+' ≥ '+r.minAmount]
      .filter(Boolean).join(' · ') || tr('الكل');
    const contents=table([tr('اسم المسار'),tr('المستند'),tr('الشروط'),tr('مراحل الموافقة'),tr('الموافقة الذاتية'),tr('الحالة'),''],
      data.map(r=>[E(r.name)+note(r.code),E(label(r)),E(conditions(r)),
        r.workflow?'<details><summary>'+E(tr('مسار متفرّع'))+' · '+F(r.workflow.states.length)+(r.workflow.runtime==='python'?' · Python':'')+'</summary>'+
          (r.workflow.validate || r.workflow.hasValidation?note(tr('نص التحقق عند التقديم')):'')+describeWorkflow(r.workflow,tr,assignee).map(note).join('')+'</details>':
          r.steps.map((s,i)=>E(F(i+1)+' · '+s.name)+note(assignee(s))).join(''),
        E(r.workflow?tr('حسب الإجراء'):r.allowSelf?tr('نعم'):tr('لا')),r.disabled?pill(tr('معطّل')):pill(tr('نشط'),'closed'),
        owner()?button('rule',tr('تعديل'),r.code):'']),
      {...tableOpts,empty:tr('لا توجد مسارات موافقة'),hint:tr('تُرحّل المستندات مباشرة حتى يُفعّل المالك مسارًا مطابقًا.')});
    return panel(tr('مسارات الموافقة'),tr('تُطبّق كل المسارات المطابقة بترتيب رموزها. تكفي موافقة مستخدم واحد في كل مرحلة.'),contents);
  }

  const reviewers=step=>step.transitions?
    [...new Set(step.transitions.map(t=>assignee(t)))].join(' / '):assignee(step);
  const destination=(r,t)=>t.to==='approved'?tr('معتمد'):t.to==='rejected'?tr('مرفوض'):r.steps[t.to].name;
  function inbox(params) {
    const status=params.get('status');
    const data=rows('approval').filter(r=>(!status || status===r.status) &&
      matches(params,r.code,r.document,r.requester,label(r),r.workflowFields?.review_note || '',...r.steps.map(s=>s.policyName)))
      .sort((a,b)=>Number(mayReview(b,model.user))-Number(mayReview(a,model.user)) ||
        Number(b.status==='pending')-Number(a.status==='pending') || (a.status==='pending' && priority(b)-priority(a)) || b.history[0].at.localeCompare(a.history[0].at));
    const controls=owner()?button('rule',tr('مسار موافقة جديد'),'','primary'):'';
    const selection=bulk.inbox(data);
    const contents=table([tr('المستند'),tr('مقدّم الطلب'),tr('المرحلة الحالية'),tr('الحالة'),tr('آخر تحديث'),''],
      data.map(r=>{
        const current=r.status==='pending' && r.steps[r.step];
        return [selection.select(r,link(r.document,{ref:r.code},'stock-text'))+note(label(r))+taskFields(r.workflowFields),E(r.requester),
          current?E(current.name)+note(reviewers(current)):'—',badge(r),timestamp(r.history.at(-1).at),
          link(mayReview(r,model.user)?tr('مراجعة'):tr('التفاصيل'),{ref:r.code},'btn small')];
      }),{...tableOpts,empty:tr('لا توجد طلبات موافقة'),hint:tr('تظهر هنا الطلبات المطابقة لمسارات الموافقة في جميع الفترات.')});
    return header(title(),model.state.name,controls)+filters(params,statuses())+
      panel(tr('طلبات الموافقة'),tr('تظهر الطلبات التي تنتظر موافقتك أولًا.'),contents,selection.button)+policies();
  }

  function tracking(lines) {
    return (lines ?? []).map(l=>[l.batch,Array.isArray(l.serials)?l.serials.join(' '):l.serials,l.qty].filter(Boolean).join(' · ')).join(' / ');
  }

  function preview(r) {
    const facts=[[tr('التاريخ'),E(r.date)],[tr('العملية'),E(actions()[r.action])],[tr('الكمية'),Q(quantity(r.qty))]];
    for (const [key,name] of [['ref',tr('المرجع')],['item',tr('الصنف')],['party',tr('الطرف')],
      ['supplierBill',tr('رقم فاتورة المورد')],['receipt',tr('إشعار الاستلام')],['rejectionReason',tr('سبب الرفض')],
      ['source',tr('المستودع المصدر')],['wip',tr('مستودع التشغيل')],['target',tr('المستودع الهدف')],
      ['transit',tr('مستودع العبور')],['rejectedLocation',tr('مستودع المرفوضات')],['note',tr('الملاحظة')]])
      if (r[key]) facts.push([name,E(r[key])]);
    if (r.purpose) facts.push([tr('الغرض'),E(purposes()[r.purpose] || r.purpose)]);
    if (r.amount!=null) facts.push([r.grandTotal!=null?tr('قبل الضريبة'):tr('المبلغ'),E(r.amount)]);
    if (r.grandTotal!=null) facts.push([tr('الضريبة'),E(r.tax)],[tr('الإجمالي'),E(r.grandTotal)]);
    if (r.currency) facts.push([tr('العملة'),E(r.currency)]);
    if (r.invoiceRateRef) {
      facts.push([tr('سعر الصرف'),E(r.fxRate+' · '+r.invoiceRateRef)]);
      if (r.baseAmount!=null) facts.push([tr('المقابل بالعملة الأساسية'),E((r.baseGrandTotal ?? r.baseAmount)+' '+r.baseCurrency)]);
    }
    if (r.termRef) facts.push([tr('شرط السداد'),E(r.termRef)]);
    if (r.order) facts.push([tr('الأمر المرتبط'),E(r.order)]);
    if (r.dueDate) facts.push([tr('تاريخ الاستحقاق'),E(r.dueDate)]);
    if (Number(r.supplierCredit)) facts.push([tr('المبلغ المسترد من المورّد'),E(r.supplierCredit)]);
    if (r.rate!=null) facts.push([tr('سعر الوحدة'),amount(r.rate,r)]);
    if (r.goodQty!=null) facts.push([tr('الكمية المقبولة'),Q(quantity(r.goodQty))+note(tracking(r.tracking))]);
    if (Number(r.rejectedQty)) facts.push([tr('الكمية المرفوضة'),Q(quantity(r.rejectedQty))+note(tracking(r.rejectedTracking))]);
    const tags=map=>Object.entries(map ?? {}).map(([k,v])=>k+' · '+v).join(' / ');
    const lines=r.lines.length?table([tr('الصنف'),tr('المستودع'),tr('الكمية'),tr('الكمية المرفوضة'),tr('سعر الوحدة'),tr('المبلغ')],
      r.lines.map(l=>[E(l.item || r.item)+note(l.ref || l.order),
        E(l.location || l.wip || (l.output?r.target:r.source) || '—')+note(tags(l.inventoryDimensions))+
          note(l.to || l.target)+note(tags(l.toInventoryDimensions))+note(l.rejectedLocation),
        Q(quantity(l.qty ?? 0))+note(tracking(l.tracking)),Q(quantity(l.rejectedQty ?? 0))+note(tracking(l.rejectedTracking)),
        l.price==null?E(l.rate ?? '—'):E(l.price),l.amount==null?'—':amount(l.amount,r)]),tableOpts):'';
    return panel(targets()[r.kind],r.code,list(facts)+renderCustomFields(ui,r)+lines);
  }

  function details(r) {
    const review=mayReview(r,model.user);
    const step=r.steps[r.step];
    const choices=step?.transitions?reviewChoices(r,model.user).map(t=>button('transition-'+t.index,
      t.action+' · '+destination(r,t),r.code,t.to==='rejected'?'danger':t.to<r.step?'':'primary')).join(''):
      button('approve',tr('موافقة'),r.code,'primary')+button('reject',tr('رفض'),r.code,'danger');
    const buttons=link(tr('رجوع'))+(review?choices:'')+(mayWithdraw(r)?button('withdraw',tr('سحب الطلب'),r.code,''):'');
    const progress=`<ol class="stock-approval-steps">${r.steps.map((s,i)=>{
      const stage=(r.path?r.path.includes(i):i<r.step)?'done':i===r.step && r.status==='pending'?'active':i<r.step?'skipped':'';
      return `<li class="${stage}"><span>${F(i+1)}</span><div><strong>${E(s.name)}</strong>
        ${note(s.policyName+' · '+reviewers(s))}
        ${stage==='skipped'?note(tr('لم تنطبق شروط هذه الحالة')):''}
        ${stage==='active' && s.transitions?s.transitions.map(t=>note([t.action,destination(r,t),assignee(t)].join(' · '))).join(''):''}</div></li>`;
    }).join('')}</ol>`;
    const history=table([tr('التاريخ'),tr('المرحلة'),tr('اسم المستخدم'),tr('القرار'),tr('السبب')],
      r.history.map(h=>[timestamp(h.at),h.action==='submit'?'—':E(r.steps[h.step].name),E(h.actor),E(h.label || decisions()[h.action])+(h.label?note(destination(r,h)):''),E(h.reason || '—')+taskLog(h)]),tableOpts);
    return header(r.document,label(r)+' · '+model.state.name,buttons)+
      panel(tr('مراحل الموافقة'),tr('مقدّم الطلب')+' · '+r.requester,progress+taskFields(r.workflowFields),badge(r))+
      r.effects.map(preview).join('')+panel(tr('سجل القرارات'),r.code,history);
  }

  function render(view,params) {
    if (!finance()) return '';
    const r=request(params.get('ref'));
    return `<div class="stock-approvals">${r?details(r):inbox(params)}</div>`;
  }

  function options(select,pairs,current,empty=tr('— اختر —')) {
    select.replaceChildren(new Option(empty,''),...pairs.map(([k,v])=>new Option(v,k)));
    select.value=pairs.some(([k])=>k===current)?current:'';
  }

  function editor(row) {
    const target=row?.target || 'stock-request';
    const operations=k=>(approvalTargets[k] || []).map(a=>[a,actions()[a]]);
    const controls=[
      {...tf('code',tr('الرمز'),row?.code || newRef('RULE')),readOnly:!!row,maxLength:50},
      {...tf('name',tr('اسم المسار'),row?.name),maxLength:100},
      sf('target',tr('المستند'),Object.entries(targets()),target),
      sf('operation',tr('العملية'),operations(target),row?.operation || 'submit'),
      {...sf('purpose',tr('نوع قيد المخزون'),voucherPurposes.map(p=>[p,purposes()[p]]),row?.purpose,false),emptyLabel:tr('الكل')},
      {...sf('location',tr('المستودع'),locations(),row?.location,false),emptyLabel:tr('الكل')},
      {...sf('item',tr('الصنف'),chooseItems(),row?.item,false),emptyLabel:tr('الكل')},
      nf('minQty',tr('الحد الأدنى للكمية'),row?.minQty || '0','0.001'),
      tf('supplier',tr('المورّد'),row?.supplier,false),
      nf('minAmount',tr('الحد الأدنى للمبلغ'),row?.minAmount || '0'),
      flag('branching',tr('مسار متفرّع'),yes(row?.workflow)),
      flag('allowSelf',tr('الموافقة الذاتية'),yes(row?.allowSelf)),flag('disabled',tr('معطّل'),yes(row?.disabled))];
    const extra=`<fieldset data-workflow-panel class="stock-approval-editor" hidden disabled></fieldset><section class="stock-approval-editor" data-linear><h3>${E(tr('مراحل الموافقة'))}</h3>
      <p class="caption">${E(tr('اترك المستخدم فارغًا للسماح لأي مستخدم نشط بالدور المحدد.'))}</p>
      <div data-approval-steps></div><button type="button" class="btn small" data-add-step>${E(tr('إضافة مرحلة'))}</button></section>`;
    const id=prefix+'rule';
    fields.dialog(row?tr('تعديل مسار الموافقة'):tr('مسار موافقة جديد'),model.state.name,formHTML(id,controls,extra,attrs(row)));
    const form=document.getElementById(id);
    const {target:type,operation,purpose,supplier,minAmount}=form.elements;
    function updateAmount() {
      minAmount.closest('.field').hidden=minAmount.disabled=!amountCondition(type.value,operation.value);
      if (minAmount.disabled) minAmount.value='0';
    }
    function updateTarget(action) {
      options(operation,operations(type.value),action);
      purpose.closest('.field').hidden=purpose.disabled=type.value!=='stock-voucher';
      if (purpose.disabled) purpose.value='';
      supplier.closest('.field').hidden=supplier.disabled=!supplierTargets.includes(type.value);
      if (supplier.disabled) supplier.value='';
      updateAmount();
    }
    operation.onchange=updateAmount;
    type.onchange=()=>updateTarget('submit');
    updateTarget(operation.value);
    const container=form.querySelector('[data-approval-steps]');
    const add=form.querySelector('[data-add-step]');
    function draw(steps) {
      add.disabled=steps.length>=10;
      container.innerHTML=steps.map((s,i)=>`<fieldset data-approval-step>
        <legend>${E(tr('المرحلة'))} ${F(i+1)}</legend><div class="form-grid">
        <div data-step-name>${field({...tf('stepName'+i,tr('اسم المرحلة'),s.name),maxLength:80})}</div>
        <div data-step-role>${field(sf('stepRole'+i,tr('الدور'),Object.entries(roles()),s.role))}</div>
        <div data-step-username>${field(sf('stepUser'+i,tr('اسم المستخدم'),[],s.username,false))}</div></div>
        <button class="btn small danger" type="button" data-remove-step ${steps.length===1?'disabled':''}>${E(tr('حذف المرحلة'))}</button>
        </fieldset>`).join('');
      container.querySelectorAll('[data-approval-step]').forEach((section,i)=>{
        const role=section.querySelector('[data-step-role] select'),user=section.querySelector('[data-step-username] select');
        const people=()=> (model.state.shopUsers || []).filter(u=>u.role===role.value)
          .map(u=>[u.username,u.name+' · '+u.username]);
        role.onchange=()=>options(user,people(),'',tr('الكل'));
        const initial=people();
        const selected=steps[i].username;
        if (selected && !initial.some(([name])=>name===selected)) initial.push([selected,selected+' · '+tr('معطّل')]);
        options(user,initial,selected,tr('الكل'));
        section.querySelector('[data-remove-step]').onclick=()=>draw(stepsIn(form).filter((_,n)=>n!==i));
      });
    }
    const blank=()=>({role:'owner',name:''});
    add.onclick=()=>draw([...stepsIn(form),blank()]);
    draw(row?.steps || [blank()]);
    const restoreWorkflow=mountWorkflow(ui,form,row?.workflow,roles());
    form.restoreApproval=previous=>{
      type.value=previous.elements.target.value;
      updateTarget(previous.elements.operation.value);
      draw(stepsIn(previous));
      restoreWorkflow(previous);
    };
  }

  function dialog(name,id) {
    if (!finance()) return;
    const op=name.slice(prefix.length);
    if (op==='bulk') return bulk.dialog(id,rows('approval'));
    if (op==='rule') {
      if (owner() && (!id || rule(id))) editor(rule(id));
      return;
    }
    const r=request(id);
    if (!r || (op==='withdraw'?!mayWithdraw(r):!mayReview(r,model.user))) return;
    const stage=r.steps[r.step];
    const t=reviewChoices(r,model.user).find(x=>op==='transition-'+x.index);
    if (op!=='withdraw' && !t && (stage.transitions || !['approve','reject'].includes(op))) return;
    const final=op==='approve' && r.step===r.steps.length-1 ||
      t?.to==='approved' && r.steps.at(-1).policy===stage.policy;
    const hint=final?tr('ستُرحّل العملية فور الموافقة النهائية.'):stage.name+(t?' ← '+destination(r,t):'');
    const required=t?t.to==='rejected' || t.to<r.step:op!=='approve';
    const reason={...tf('reason',tr('السبب'),'',required),type:'textarea',full:true};
    const label=t?.action || decisions()[op];
    fields.dialog(label+' · '+r.document,hint,formHTML(name,[reason],'',attrs(r)));
    document.getElementById(name).querySelector('button[type=submit]').textContent=label;
  }

  function submit(form,raw) {
    if (!finance() || form.dataset.stale) return;
    const action=form.id.slice(prefix.length);
    if (action==='bulk') return form.submitBulk(raw);
    const version=Number(form.dataset.version);
    if (action==='rule') {
      if (!owner()) return;
      const {name,target,operation,location,item,minQty,supplier,minAmount}=raw;
      return ui.stock.save({kind:'stock-approval-rule',code:form.dataset.original || raw.code,version,
        values:{action:'save',name,target,operation,location,item,minQty,supplier,minAmount,purpose:raw.purpose || '',
          disabled:raw.disabled==='yes',...(raw.branching==='yes'?{workflow:workflowFields(form)}:
            {allowSelf:raw.allowSelf==='yes',steps:stepsIn(form)})}});
    }
    const decision=action.startsWith('transition-')?{action:'transition',transition:Number(action.slice(11))}:{action};
    return ui.stock.save({kind:'stock-approval',code:form.dataset.original,version,values:{...decision,reason:raw.reason}});
  }

  return {render,dialog,submit,action:(name,value)=>name===prefix+'bulk'?bulk.open():ui.dialogs.openDialog(name,value),
    restore:(form,previous)=>form.restoreApproval?.(previous)};
}
