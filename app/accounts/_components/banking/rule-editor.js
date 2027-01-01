import { postingCenterOptions } from '../../../../public/center-options.js';
import {ruleAccount,transferAccount,checkLimit,lineLimit,validRule,compileRule,splitBankRule} from '../../../../public/bank-rules.js';
import {ruleRequest} from '../../_api/bank-rules.js';
import {ruleParties} from './rule-suggestions.js';

const editors=new WeakMap();
const list=(form,kind)=>Array.from(form.querySelectorAll('[data-rule-'+kind+']'));
const checks=form=>list(form,'check');
const lines=form=>list(form,'line');
const capture=(rows,keys,k)=>rows.map(row=>Object.fromEntries(keys.map(key=>
  [key,row.closest('form').elements[key+row.dataset[k]].value])));

export function captureRule(form) {
  const terms=capture(checks(form),['check','value'],'ruleCheck');
  const allocations=capture(lines(form),['account','center','remark','debit','credit'],'ruleLine');
  const version=form.dataset.version;
  return ()=>{
    const next=document.getElementById(form.id);
    if (next && next!==form) {
      next.dataset.version=version;
      editors.get(next)?.(terms,allocations);
    }
  };
}

export function openRuleEditor(ctx,attrs,rule,source,kinds,directions) {
  const {state,tr,E,sf,tf,nf,dialog,formHTML,field}=ctx;
  const options=Object.entries({contains:tr('يحتوي على'),starts:tr('يبدأ بـ'),ends:tr('ينتهي بـ'),regex:tr('تعبير نمطي')});
  const accounts=state.chartOfAccounts.filter(ruleAccount);
  const banks=state.chartOfAccounts.filter(transferAccount);
  const label=a=>[a.code,a.code+' · '+(a.name || state.accounts?.[a.code]?.[0] || '')];
  const centers=postingCenterOptions(state);
  const party=state.invoices?.find(i=>i.ref===rule?.partyRef);
  const choices=ruleParties(state);
  if (party && !choices.includes(party)) choices.push(party);
  const parties=choices.map(i=>[i.ref,[i.side==='ar'?tr('العميل'):i.account==='212'?tr('موظف أو طرف آخر'):tr('المورد'),
    i.party,i.account,i.ref].filter(Boolean).join(' · ')]);
  const initial=source?(source.amount>0?'deposit':'withdrawal'):'any';
  const fields=[
    {...tf('name',tr('اسم القاعدة'),rule?.name),maxLength:80},
    sf('direction',tr('العملية'),Object.entries(directions),rule?.direction || initial),
    {...nf('min',tr('الحد الأدنى للمبلغ'),rule?.min,'0.001'),required:false},
    {...nf('max',tr('الحد الأعلى للمبلغ'),rule?.max,'0.001'),required:false},
    {...tf('description',tr('الوصف'),rule?.description,false),maxLength:240,full:true},
  ];
  const button=(attribute,title)=>'<button type="button" class="btn small" '+attribute+'>'+E(title)+'</button>';
  const section=(kind,html)=>'<section class="br-fields" data-rule-part="'+kind+'">'+html+'</section>';
  const body='<div class="br-fields"><strong>'+E(tr('يكفي تطابق شرط واحد من شروط البيان.'))+'</strong>'+
    '<div data-rule-terms></div>'+button('data-rule-add',tr('إضافة شرط'))+
    field(sf('kind',tr('التصنيف'),Object.entries(kinds),rule?.kind || (source?.fxAccount?'payment':'journal')))+
    section('journal',field(sf('split',tr('التوزيع'),[['single',tr('حساب واحد')],['multiple',tr('عدة حسابات')]],
      rule?.lines?'multiple':'single')))+
    section('single',field(sf('account',tr('الحساب المقابل'),accounts.map(label),rule?.account)))+
    section('transfer',field(sf('toAccount',tr('الحساب المقابل'),banks.map(label),rule?.account)))+
    section('payment',field(sf('partyRef',tr('الطرف'),parties,rule?.partyRef)))+
    section('multiple','<p class="caption">'+E(tr('استخدم مبلغًا أو صيغة مثل transaction_amount * 0.15. يُحسب السطر الأخير تلقائيًا لموازنة القيد.'))+
      '</p><div data-rule-allocations></div>'+button('data-rule-split',tr('إضافة حساب')))+
    '<output class="caption" aria-live="polite" data-rule-preview></output></div>';
  const id='acc-feed-rule-save';
  dialog(rule?tr('تعديل القاعدة'):tr('إضافة قاعدة'),state.name,formHTML(id,fields,body,attrs));
  const form=globalThis.document?.getElementById(id);
  if (!form) return;
  const f=form.elements;
  const terms=form.querySelector('[data-rule-terms]'),allocations=form.querySelector('[data-rule-allocations]');
  const add=form.querySelector('[data-rule-add]'),split=form.querySelector('[data-rule-split]');
  const preview=form.querySelector('[data-rule-preview]');
  const remove=button('data-rule-remove',tr('إزالة'));
  let counter=0;
  function appendCheck(row={}) {
    const i=counter++;
    terms.insertAdjacentHTML('beforeend','<div class="br-check" data-rule-check="'+i+'">'+
      field(sf('check'+i,tr('الشرط'),options,row.check || 'contains'))+
      field({...tf('value'+i,tr('البيان'),row.value),maxLength:120})+remove+'</div>');
  }
  function appendAccount(row={}) {
    const i=counter++;
    allocations.insertAdjacentHTML('beforeend','<fieldset data-rule-line="'+i+'"><legend></legend><div class="form-grid">'+
      field(sf('account'+i,tr('الحساب'),accounts.map(label),row.account))+
      field(sf('center'+i,tr('مركز التكلفة'),centers,row.center,false))+
      field({...tf('debit'+i,tr('مدين'),row.debit,false),maxLength:120})+
      field({...tf('credit'+i,tr('دائن'),row.credit,false),maxLength:120})+
      field(tf('remark'+i,tr('ملاحظات'),row.remark,false))+remove+'</div></fieldset>');
  }
  function update() {
    const all=lines(form),conditions=checks(form);
    add.disabled=conditions.length>=checkLimit;
    for (const row of conditions) row.querySelector('[data-rule-remove]').disabled=conditions.length<=1;
    for (const part of form.querySelectorAll('[data-rule-part]')) {
      const kind=part.dataset.rulePart;
      part.hidden=kind!==f.kind.value && !(f.kind.value==='journal' && kind===f.split.value);
      for (const field of part.querySelectorAll('input,select,button')) field.disabled=part.hidden;
    }
    for (const [i,row] of all.entries()) {
      const last=i===all.length-1;
      const k=row.dataset.ruleLine;
      row.querySelector('legend').textContent=(i+1)+' · '+(last?tr('المتبقي'):tr('الحساب'));
      row.querySelector('[data-rule-remove]').disabled=all.length<=2;
      for (const field of [f['debit'+k],f['credit'+k]]) field.disabled=last || row.closest('section').hidden;
    }
    split.disabled=all.length>=lineLimit || split.closest('section').hidden;
    // Never carry a party over to the opposite direction.
    for (const [i,bill] of choices.entries()) {
      const deposit=bill.side==='ar';
      const option=f.partyRef.options[i+1];
      option.disabled=f.direction.value!=='any' && (f.direction.value==='deposit')!==deposit;
      if (option.disabled && option.selected) f.partyRef.value='';
    }
    const proposal=ruleRequest(form,Object.fromEntries(new FormData(form)))[1].rule;
    if (!validRule({...proposal,name:'preview'})) {
      preview.textContent=tr('راجع شروط قاعدة المطابقة والحسابات والمبالغ المحددة.');
      return;
    }
    const test=compileRule(proposal,state);
    const pending=(state.bankFeed?.rows ?? []).filter(r=>!(r.date<=state.closedThrough) && test(r) &&
      (!proposal.lines || splitBankRule(proposal.lines,r,state)));
    preview.textContent=tr('الحركات المطابقة')+' · '+pending.length+' '+pending.slice(0,3).map(r=>r.description).join(' · ');
  }
  function restore(conditions,accounts) {
    terms.replaceChildren();
    allocations.replaceChildren();
    counter=0;
    for (const condition of conditions) appendCheck(condition);
    for (const account of accounts) appendAccount(account);
    update();
  }
  editors.set(form,restore);
  form.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if (button===add && checks(form).length<checkLimit) appendCheck();
    else if (button===split && lines(form).length<lineLimit) appendAccount();
    else if (button?.hasAttribute('data-rule-remove')) button.parentElement.closest('[data-rule-line],[data-rule-check]').remove();
    else return;
    update();
  });
  form.addEventListener('input',update);
  form.addEventListener('change',update);
  form.addEventListener('draft-restored',update);
  restore(rule?.checks || [{value:(source?.memo || source?.description || '').slice(0,120)}],rule?.lines || [{},{}]);
}
