import {mayReview,reviewChoices} from '../../../public/stock-approvals.js';

const stageKey=r=>{
  const stage=r.steps[r.step];
  return JSON.stringify([stage.policy,stage.version,r.step-r.steps.findIndex(s=>s.policy===stage.policy)]);
};

export function bulkApprovals(ui,attrs) {
  const {model,fields,format:{E,F},i18n:{tr}}=ui;
  const {btn,table,toast}=ui.widgets;
  const name='stock-approval-bulk';
  const title=()=>tr('مراجعة المحدد');
  const hint=()=>tr('حدّد من طلبين إلى 50 طلبًا في المرحلة نفسها من مسار واحد.');
  function inbox(rows) {
    const eligible=rows.filter(r=>mayReview(r,model.user));
    const counts=new Map();
    for (const row of eligible) counts.set(stageKey(row),(counts.get(stageKey(row)) || 0)+1);
    const available=new Set(eligible.filter(row=>counts.get(stageKey(row))>1));
    return {
      button:available.size?btn(title(),name,'','primary small'):'',
      select:(row,link)=>available.has(row)?
        `<div class="stock-fulfil-select"><input type="checkbox" data-approval-select value="${E(row.code)}" data-version="${row.version}" aria-label="${E(title()+' · '+row.document)}">${link}</div>`:link,
    };
  }

  // The same named action can have a different index or destination on each request.
  function choices(r) {
    const stage=r.steps[r.step];
    const routes=stage.transitions?reviewChoices(r,model.user):[
      {action:tr('موافقة'),to:r.step+1},{action:tr('رفض'),to:'rejected'}];
    const result=new Map();
    for (const {action,to,index} of routes) {
      const rejected=to==='rejected';
      const next=to==='approved'?r.steps.findIndex((s,i)=>i>r.step && s.policy!==stage.policy):to;
      const destination=rejected?tr('مرفوض'):r.steps[next]?.name || tr('معتمد');
      const decision=stage.transitions?{action:'transition',transition:index}:{action:rejected?'reject':'approve'};
      // Leave ambiguous routes with the same name to the individual review form.
      result.set(action,result.has(action)?null:{destination,required:rejected || to<r.step,
        decision:{code:r.code,version:r.version,...decision}});
    }
    return result;
  }

  function dialog(selected,requests) {
    if (selected.length<2 || selected.length>50) return toast(hint(),true);
    const byCode=new Map(requests.map(r=>[r.code,r]));
    const rows=selected.map(({code})=>byCode.get(code));
    if (rows.some((r,i)=>!r || r.version!==selected[i].version || !mayReview(r,model.user))) {
      const form=document.getElementById(name);
      if (form) {
        form.dataset.stale='yes';
        form.querySelector('button[type=submit]').disabled=true;
      }
      return toast(tr('تغيّر المستند. انسخ مسودتك ثم أعد فتح المستند لمراجعة التعديلات.'),true);
    }
    if (new Set(rows.map(stageKey)).size!==1) return toast(hint(),true);
    const all=rows.map(choices);
    const common=[...all[0].keys()].filter(label=>all.every(map=>map.get(label)));
    if (!common.length) return toast(tr('لا يوجد إجراء مشترك. راجع كل طلب على حدة.'),true);
    const stage=rows[0].steps[rows[0].step];
    fields.dialog(title()+' · '+F(rows.length),stage.policyName+' · '+stage.name,
      fields.formHTML(name,[
        {...fields.sf('choice',tr('الإجراء المشترك'),common.map((label,i)=>[i,label])),full:true},
        {...fields.tf('reason',tr('السبب')),type:'textarea',full:true},
      ],'<div data-approval-preview aria-live="polite"></div>',attrs(rows[0])));
    const form=document.getElementById(name);
    const confirm=form.querySelector('button[type=submit]');
    confirm.textContent=tr('تأكيد القرار للطلبات المحددة');
    function preview() {
      const label=common[form.elements.choice.value];
      const routes=all.map(map=>map.get(label));
      const required=routes.some(route=>route?.required);
      form.elements.reason.required=required;
      // The global invalid handler stores a localized message on failed submission.
      form.elements.reason.setCustomValidity('');
      form.querySelector('label[for="f-reason"] .required-mark').hidden=!required;
      confirm.disabled=!label || !!form.dataset.stale;
      form.querySelector('[data-approval-preview]').innerHTML=table(
        [tr('المستند'),tr('مقدّم الطلب'),tr('نتيجة القرار')],
        rows.map((row,i)=>[E(row.document),E(row.requester),E(routes[i]?.destination || '—')]),{mobileLabels:true});
    }
    form.elements.choice.onchange=preview;
    form.addEventListener('draft-restored',preview);
    preview();
    form.submitBulk=({choice,reason})=>{
      const label=common[choice];
      if (!label || form.dataset.stale) return;
      const decisions=all.map(map=>map.get(label).decision);
      return ui.stock.save({kind:'stock-approval',code:rows[0].code,version:rows[0].version,
        values:{action:'bulk',decisions,reason}});
    };
  }
  function open() {
    const inputs=document.querySelectorAll('.stock-approvals [data-approval-select]:checked');
    return ui.dialogs.openDialog(name,Array.from(inputs,input=>({code:input.value,version:Number(input.dataset.version)})));
  }
  return {inbox,dialog,open};
}
