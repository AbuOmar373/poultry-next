import { enabledCenter, centerLabel } from '../../../../public/center-options.js';
import { baseCurrency, currencyPrecision, currencyStep } from '../../../../public/base-currency.js';
import { budgetAccounts, budgetPeriods, budgetYears, budgetTemplates, budgetPeriodWeights } from '../../../../public/budget-document.js';
import { templateWeights } from '../../../../public/monthly-distribution.js';
import { budgetLedger, budgetUsageIndex } from '../../../../public/budget-controls.js';
import { dimensionDefinitions, dimensionKey } from '../../../../public/accounting-dimensions.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { matchesSearch } from '../../../../public/search-text.js';

const kind='budget-document';
const documents=state=>(state.professional ?? []).filter(r=>r.kind===kind && !r.deleted);
const company=state=>state.professional?.find(r=>r.kind==='company')?.name || state.name;
const centers=state=>(state.setup ?? []).filter(enabledCenter);
const dimensions=state=>dimensionDefinitions(state).filter(r=>!r.disabled);
const labels=tr=>({center:tr('مركز التكلفة'),project:tr('المشروع'),dimension:tr('البعد المحاسبي')});
const statuses=tr=>({draft:tr('مسودة'),submitted:tr('معتمدة'),cancelled:tr('ملغاة')});
const frequencies=tr=>({monthly:tr('شهري'),quarterly:tr('ربع سنوي'),'half-yearly':tr('نصف سنوي'),yearly:tr('سنوي')});
const controls=tr=>({actual:tr('المصروفات الفعلية'),request:tr('طلبات المواد'),order:tr('أوامر الشراء'),cumulative:tr('إجمالي المصروفات والالتزامات')});
const choices=tr=>({stop:tr('إيقاف'),warn:tr('تحذير'),ignore:tr('تجاهل التجاوز')});
const displayAccount=(state,code)=>code+' · '+(state.accounts?.[code]?.[0] || code);
const range=(ctx,row)=>ctx.monthName(row.from)+(row.from===row.to?'':' – '+ctx.monthName(row.to));
const decimal=(minor,digits)=> {
  const raw=String(minor).padStart(digits+1,'0');
  return raw.slice(0,-digits)+'.'+raw.slice(-digits);
};
const normalizeDecimal=raw=>String(raw).replace(/^\./,'0.').replace(/\.$/,'');
const units=(raw,digits)=>minorUnits(normalizeDecimal(raw),digits);

function scope(ctx,doc) {
  const {state,tr}=ctx;
  const dim=dimensionDefinitions(state).find(d=>d.code===doc.dimension);
  const name=doc.against==='center'?(state.setup ?? []).find(c=>c.type==='cost_center' && c.ref===doc.target)?.name:
    dim?.options.find(r=>r.code===doc.target)?.name;
  return (dim?.name || labels(tr)[doc.against])+' · '+(name || doc.target);
}

function filters({tr,E,state,params:p,link},docs) {
  const select=(name,label,options)=>'<label>'+E(label)+'<select name="'+name+'"><option value="">'+E(tr('الكل'))+'</option>'+
    options.map(([key,text])=>'<option value="'+E(key)+'"'+(p.get(name)===key?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  const accounts=[...new Set(docs.map(row=>row.account))].sort().map(k=>[k,displayAccount(state,k)]);
  return '<form class="stax-filters bd-filters" id="acc-bdoc-filters"><label>'+E(tr('بحث'))+
    '<input type="search" name="bdTerm" maxlength="160" value="'+E(p.get('bdTerm') || '')+'" placeholder="'+
    E(tr('الميزانية أو الحساب أو البُعد'))+'"></label>'+
    select('bdStatus',tr('الحالة'),Object.entries(statuses(tr)))+select('bdAgainst',tr('الميزانية حسب'),Object.entries(labels(tr)))+
    select('bdAccount',tr('الحساب'),accounts)+select('bdYear',tr('السنة المالية'),budgetYears(state).map(y=>[y.from,y.name]))+
    '<div class="actions"><button class="btn small" type="submit">'+E(tr('تطبيق'))+'</button>'+
    link('budgets',tr('مسح الفلاتر'),{},'btn small ghost')+'</div></form>';
}

function summary(ctx,doc,total) {
  const {tr,M,E,state}=ctx;
  const expense=state.accounts[doc.account]?.[1]==='expense';
  const variance=expense?total.allocated-total.actual:total.actual-total.allocated;
  const metric=(label,value,cls='')=>'<div><span>'+E(label)+'</span><strong class="'+cls+'">'+M(value)+'</strong></div>';
  return '<div class="bd-summary">'+metric(tr('مبلغ الميزانية'),doc.amount)+metric(tr('المخصص حتى الشهر'),total.allocated)+
    metric(tr('الفعلي'),total.actual)+metric(tr('الانحراف'),variance,variance<0?'bad':'good')+'</div>'+
    (expense && (doc.controls.request || doc.controls.order || doc.controls.cumulative) ?
      '<p class="caption">'+E(tr('طلبات المواد'))+' '+M(total.requested)+' · '+E(tr('أوامر الشراء'))+' '+M(total.ordered)+
      ' · '+E(tr('إجمالي المصروفات والالتزامات'))+' '+M(total.combined)+'</p>':'');
}

function card(ctx,row,total,all) {
  const {tr,E,state,btn,link}=ctx;
  const draft=row.status==='draft',active=row.status==='submitted';
  const action=(name,title,style='small')=>btn(title,'acc-bdoc-'+name,row.code,style);
  const expense=state.accounts[row.account]?.[1]==='expense';
  const previous=row.revisionOf || row.amendedFrom;
  const next=all.find(other=>other.revisionOf===row.code || other.amendedFrom===row.code);
  const related=(title,code)=>'<small>'+E(title)+' '+link('budgets',code,{bdTerm:code},'acc-link')+'</small>';
  const tools=[action('detail',tr('عرض التفاصيل')),action('copy',tr('نسخ')),action('download',tr('تنزيل الميزانية'))];
  if (draft) tools.unshift(action('edit',tr('تعديل المسودة'),'primary small'));
  if (active) {
    if (expense) tools.push(action('controls',tr('تعديل إجراءات التجاوز')));
    tools.push(action('revise',tr('مراجعة الميزانية')));
    if (expense && (row.controls.request || row.controls.order)) tools.push(btn(tr('إضافة التزام'),'acc-bcommit-new',row.code,'small'));
  }
  if (row.status==='cancelled' && !next) tools.push(action('amend',tr('تعديل الميزانية الملغاة')));
  return '<article class="panel stax-card bd-card" data-bdoc="'+E(row.code)+'" data-status="'+E(row.status)+'">'+
    '<header><div><h3>'+E(displayAccount(state,row.account))+'</h3><small><bdi>'+E(row.code)+'</bdi> · '+
    E(scope(ctx,row))+'</small></div><span class="stax-badge '+(draft?'default':active?'':'disabled')+'">'+E(statuses(tr)[row.status])+'</span></header>'+
    '<p>'+E(range(ctx,row))+' · '+E(frequencies(tr)[row.frequency])+'</p>'+
    (previous?related(row.revisionOf?tr('مراجعة للميزانية'):tr('تعديل للميزانية'),previous):'')+
    (next?related(tr('النسخة اللاحقة'),next.code):'')+summary(ctx,row,total)+
    '<div class="actions">'+tools.join('')+(draft?action('delete',tr('حذف المسودة'),'small ghost bd-danger'):
      active?action('cancel',tr('إلغاء الميزانية'),'small ghost bd-danger'):'')+'</div></article>';
}

export function render(ctx,exporting=false) {
  const {tr,E,state,month,monthName,params:p,panel,btn,csv,I,link}=ctx;
  const docs=documents(state);
  const year=budgetYears(state).find(y=>y.from===p.get('bdYear'));
  const list=docs.filter(d=>(!p.get('bdStatus') || d.status===p.get('bdStatus')) &&
    (!p.get('bdAccount') || d.account===p.get('bdAccount')) && (!p.get('bdAgainst') || d.against===p.get('bdAgainst')) &&
    (!year || (d.from<=year.to && year.from<=d.to)) &&
    matchesSearch(p.get('bdTerm'),d.code,scope(ctx,d),d.target,displayAccount(state,d.account))).sort((a,b)=>b.code.localeCompare(a.code));
  const usage=budgetUsageIndex(state,list);
  if (exporting) {
    const columns=[tr('الرمز'),tr('الحالة'),tr('الحساب'),tr('الميزانية حسب'),tr('التكرار'),tr('من شهر'),tr('إلى شهر'),
      tr('مبلغ الميزانية'),tr('المخصص حتى الشهر'),tr('الفعلي'),tr('طلبات المواد'),tr('أوامر الشراء'),tr('العملة')];
    return csv('budgets',columns,list.map(d=>{
      const totals=usage(d,month);
      return [d.code,statuses(tr)[d.status],displayAccount(state,d.account),scope(ctx,d),frequencies(tr)[d.frequency],
        d.from,d.to,...[d.amount,totals.allocated,totals.actual,totals.requested,totals.ordered].map(n=>n/10**currencyPrecision(state)),baseCurrency(state)];
    }));
  }
  const tools=btn(tr('إضافة ميزانية'),'acc-bdoc-new','','primary','plus')+
    btn(tr('استيراد ميزانية'),'acc-bdoc-import','','small')+
    link('budget',tr('انحراف الميزانية'),{section:'budget-variance'},'btn small');
  const info=company(state)+' · '+monthName(month)+' · '+baseCurrency(state);
  const top=panel(tr('الميزانيات')+' · '+list.length,info,docs.length?filters(ctx,docs):'',tools);
  const empty=docs.length?'<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<div class="panel stax-start"><span>'+I('calculator')+'</span><div><h3>'+E(tr('توزيع الميزانية'))+'</h3><p>'+
    E(tr('اختر مركز تكلفة أو مشروعًا أو بُعدًا محاسبيًا، ثم وزّع المبلغ وحدّد الإجراء عند التجاوز.'))+'</p></div></div>';
  return '<div class="stax-desk bd-desk">'+top+(list.length?'<div class="stax-cards">'+
    list.map(doc=>card(ctx,doc,usage(doc,month),docs)).join('')+'</div>':empty)+'</div>';
}

function detail(ctx,doc) {
  const {tr,E,state,month,monthName,M,dialog,link,table}=ctx;
  const total=budgetUsageIndex(state,[doc])(doc,month);
  const rows=budgetLedger(state,doc,month);
  const sources=controls(tr);
  const actions=choices(tr);
  const dimension=doc.against==='center'?{center:doc.target}:doc.against==='dimension'?{[dimensionKey(doc.dimension)]:doc.target}:{glMulti:JSON.stringify({project:[doc.target]})};
  // The ledger holds the recipients of an allocation. Filtering by its
  // original centre would hide this voucher from the source budget.
  const entries=rows.map(row=>[E(row.date),row.source==='actual'?link('general-ledger',row.ref,
    {account:doc.account,voucher:row.ref,from:row.date.slice(0,7),glFrom:row.date,glTo:row.date,
      ...(!row.allocated && dimension)}):E(row.ref),E(sources[row.source]),M(row.amount)]);
  const periods=doc.periods.map(p=>{
    const actual=rows.filter(r=>r.source==='actual' && r.date.slice(0,7)>=p.from && r.date.slice(0,7)<=p.to).reduce((a,r)=>a+r.amount,0);
    return [E(range(ctx,p)),M(p.amount),E(p.percent)+'%',p.from>month?'—':M(actual)];
  });
  const limits=Object.entries(sources).filter(([key])=>doc.controls[key]).map(([key,title])=>
    [E(title),E(actions[doc.controls[key].annual]),E(actions[doc.controls[key].period])]);
  const title=displayAccount(state,doc.account)+' · '+doc.code;
  dialog(title,scope(ctx,doc)+' · '+range(ctx,doc)+' · '+baseCurrency(state),
    '<div class="stax-form bd-detail"><p class="caption">'+E(tr('الفعلي'))+' · '+E(monthName(month))+'</p>'+summary(ctx,doc,total)+
    '<h3>'+E(tr('توزيع الميزانية'))+' · '+E(frequencies(tr)[doc.frequency])+'</h3>'+
    (doc.distribution?'<p class="caption">'+E(tr('التوزيع الشهري'))+' · '+E(doc.distribution)+' · '+
      E(tr('الإصدار'))+' '+E(doc.distributionVersion)+'</p>':'')+
    table([tr('الفترة'),tr('المبلغ'),tr('النسبة المئوية'),tr('الفعلي')],periods,{compact:true})+
    '<h3>'+E(tr('الرقابة على التجاوز'))+'</h3>'+table([tr('العملية'),tr('إجمالي الميزانية'),tr('المخصص التراكمي')],limits,{compact:true})+
    '<h3>'+E(tr('الحركات'))+'</h3>'+table([tr('التاريخ'),tr('المرجع'),tr('العملية'),tr('المبلغ')],entries,
      {compact:true,hint:''})+'</div>');
}

function controlPanel(ctx,doc,submitted=false) {
  const {E,tr,field,sf}=ctx;
  const options=Object.entries(choices(tr));
  const rows=Object.entries(controls(tr)).map(([key,title])=>{
    const current=doc.controls?.[key];
    if (submitted && !current) return '';
    const required=key==='actual';
    const check='<label class="stax-check"><input name="'+key+'" type="checkbox"'+(required || current?' checked':'')+
      (required || submitted?' disabled':'')+'>'+E(title)+'</label>';
    const disabled=(!required && !current) || (submitted && key==='cumulative');
    const action=(fieldName,label,defaultValue)=>field({...sf(key+'_'+fieldName,label,options,current?.[fieldName] || defaultValue,!submitted || !disabled),
      disabled});
    return '<div class="bd-control" data-limit="'+key+'">'+check+
      action('annual',tr('إجمالي الميزانية'),'stop')+action('period',tr('المخصص التراكمي'),'warn')+'</div>';
  });
  return '<section class="bd-section"><h3>'+E(tr('الرقابة على التجاوز'))+'</h3>'+
    '<p class="caption">'+E(tr('يشمل المخصص التراكمي جميع الفترات التي بدأت حتى تاريخ الحركة.'))+'</p>'+
    '<div data-bd-limits>'+rows.join('')+'</div><p class="caption" data-bd-income hidden>'+
    E(tr('تقتصر رقابة الصرف على حسابات المصروفات.'))+'</p></section>';
}

function editControls(ctx,doc) {
  const {tr,E,dialog}=ctx;
  dialog(tr('تعديل إجراءات التجاوز'),doc.code+' · '+scope(ctx,doc),
    '<form id="acc-bdoc-controls" class="stax-form bd-form" data-code="'+E(doc.code)+'" data-version="'+doc.version+'">'+
    controlPanel(ctx,doc,true)+'<div class="form-error" role="alert"></div><div class="form-foot">'+
    '<button type="submit" class="btn primary">'+E(tr('حفظ'))+'</button>'+
    '<button type="button" class="btn ghost" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
}

function readControls(form) {
  const f=form.elements, result={};
  const income=form.querySelector('[data-bd-limits]').hidden;
  for (const key of ['actual','request','order','cumulative']) {
    result[key]=income ? (key==='actual'?{annual:'ignore',period:'ignore'}:null) :
      f[key]?.checked?{annual:f[key+'_annual'].value,period:f[key+'_period'].value}:null;
  }
  return result;
}

function bindLimits(form,state) {
  const f=form.elements;
  function sync(target) {
    if (target===f.request && f.request.checked) f.order.checked=true;
    if (target===f.order && !f.order.checked) f.request.checked=false;
    const income=state.accounts?.[f.account.value]?.[1]==='income';
    form.querySelector('[data-bd-limits]').hidden=income;
    form.querySelector('[data-bd-income]').hidden=!income;
    for (const row of form.querySelectorAll('[data-limit]')) {
      const enabled=f[row.dataset.limit].checked;
      for (const el of row.querySelectorAll('select')) {
        el.disabled=!enabled;
        el.required=enabled;
        el.closest('.field').querySelector('.required-mark')?.toggleAttribute('hidden',!enabled);
      }
    }
  }
  form.addEventListener('input',({target})=>{
    if (target===f.account || target.type==='checkbox') sync(target);
  });
  sync();
}

function bindScope(form,ctx,doc) {
  const {tr,state,field,sf,tf,E}=ctx;
  const f=form.elements;
  const slot=form.querySelector('[data-bd-target]');
  const locked=!!doc.revisionOf;
  function update(value='') {
    const mode=f.against.value;
    const custom=mode==='dimension';
    f.dimension.disabled=!custom || locked;
    f.dimension.closest('.field').hidden=!custom;
    if (mode==='project') {
      const projects=new Set(documents(state).filter(d=>d.against==='project').map(d=>d.target));
      for (const item of state.journal ?? []) {
        projects.add(item.project);
        for (const line of item.lines) projects.add(line.project);
      }
      for (const option of dimensions(state).find(d=>d.code==='PROJECT')?.options ?? [])
        if (!option.disabled) projects.add(option.code);
      slot.innerHTML=field({...tf('target',tr('المشروع'),value),list:'bd-projects',readOnly:locked})+
        '<datalist id="bd-projects">'+[...projects].filter(Boolean).map(text=>'<option value="'+E(text)+'"></option>').join('')+'</datalist>';
      return;
    }
    const dim=dimensions(state).find(d=>d.code===f.dimension.value);
    const options=custom?(dim?.options ?? []).filter(o=>!o.disabled).map(o=>[o.code,o.name+' · '+o.code]):
      centers(state).map(c=>[c.ref,centerLabel(c)+(c.isGroup?' · '+tr('مجموعة'):'')]);
    const hint=options.length?'':custom?tr('اختر بُعدًا له قيم نشطة.'):tr('أضف مركز تكلفة أولًا أو اختر مشروعًا.');
    slot.innerHTML=field({...sf('target',custom?dim?.name || tr('قيمة البعد'):tr('مركز التكلفة'),options,value,true,hint),disabled:locked});
  }
  update(doc.target);
  form.addEventListener('input',({target})=>{
    if (target===f.against || target===f.dimension) update();
  });
}

// One column drives the distribution at a time. Recompute that column's
// counterpart in integer units and keep the exact amounts when reopening.
function bindSchedule(form,ctx,doc) {
  const {tr,state,E,M}=ctx;
  const digits=currencyPrecision(state);
  const f=form.elements;
  const list=form.querySelector('[data-bd-rows]');
  const totals=form.querySelector('[data-bd-totals]');
  const feedback=form.querySelector('[data-bd-feedback]');
  const balance=form.querySelector('[data-bd-balance]');
  let rows=[],driver='amount',weights;
  const amount=()=>units(f.amount.value,digits) ?? 0;
  const schedule=parts=>budgetPeriods(f.from.value,f.to.value,f.frequency.value,amount(),parts);
  let templates=[];
  const selected=()=>templates[f.distribution.selectedIndex-1];
  const automatic=()=>f.equal.checked || !!selected();
  function refreshTemplates(current) {
    const {from,to}=f;
    templates=budgetTemplates(state,from.value,to.value);
    if (doc.distribution && doc.from===from.value && doc.to===to.value && !templates.some(t=>
      t.code===doc.distribution && t.version===doc.distributionVersion))
      templates.unshift({code:doc.distribution,version:doc.distributionVersion,weights:doc.distributionWeights,
        name:tr('النسخة المحفوظة في الميزانية'),snapshot:true});
    f.distribution.length=1;
    for (const row of templates) {
      const choice=new Option(row.name+' · '+row.code+' · '+tr('الإصدار')+' '+row.version,
        row.snapshot?'#snapshot':row.code);
      f.distribution.add(choice);
      if (row.code===current?.code && row.version===current.version) choice.selected=true;
    }
    f.distribution.closest('.field').hidden=!templates.length;
  }
  const templateParts=()=>budgetPeriodWeights(f.from.value,f.to.value,f.frequency.value,templateWeights(selected()));
  refreshTemplates({code:doc.distribution,version:doc.distributionVersion});
  const read=(key,index)=>units(f[key+'_'+index].value,key==='percent'?3:digits);
  const values=key=>rows.map((_,i)=>read(key,i));
  const required=()=>driver==='percent'?100000:amount();
  const copy=(parts,key)=>parts.forEach((p,i)=>{
    f[key+'_'+i].value=key==='amount'?decimal(p.amount,digits):p.percent;
  });
  const sum=column=>column.reduce((a,v)=>a+(v ?? 0),0);
  function check() {
    const amounts=values('amount'),shares=values('percent');
    const allocated=sum(amounts),percent=sum(shares);
    const exact=amounts.every(n=>n!=null) && shares.every(n=>n!=null) && allocated===amount() && percent===100000;
    const missing=!rows.length;
    const noShares=missing && selected() && f.from.value<=f.to.value;
    f.to.setCustomValidity(missing && !noShares?tr('اختر فترة مالية صحيحة.'): '');
    f.distribution.setCustomValidity(noShares?tr('لا توجد نسب توزيع في أشهر الميزانية المحددة.'):'');
    const error=amount() && !missing && !exact?tr('يجب أن يطابق التوزيع مبلغ الميزانية وأن يكون مجموع النسب 100٪.'):'';
    feedback.hidden=!error;
    feedback.textContent=error;
    const last=f[driver+'_'+(rows.length-1)];
    if (last) last.setCustomValidity(error);
    totals.classList.toggle('bad',missing || !!error);
    totals.innerHTML='<span>'+E(tr('إجمالي التوزيع'))+'</span><strong>'+M(allocated)+' / '+M(amount())+
      '</strong><strong>'+E((percent/1000).toFixed(3))+'%</strong>';
    balance.hidden=automatic() || !rows.length;
    balance.disabled=!amount() || sum(values(driver).slice(0,-1))>required() || exact;
  }
  function draw(parts) {
    rows=parts;
    const input=(key,p,i,label)=>'<input type="number" required dir="ltr" min="0" name="'+key+'_'+i+'" data-share="'+key+'" '+
      'aria-label="'+E(label+' · '+range(ctx,p))+'" step="'+(key==='percent'?'0.001':currencyStep(state))+
      '" value="'+(key==='amount'?decimal(p.amount,digits):p.percent)+'"'+(key==='percent'?' max="100"':'')+(automatic()?' readonly':'')+'>';
    list.innerHTML=rows.length ? rows.map((row,i)=>'<div class="bd-period" data-bd-from="'+row.from+'" data-bd-to="'+row.to+'">'+
      '<span>'+E(range(ctx,row))+'</span>'+input('amount',row,i,tr('المبلغ'))+input('percent',row,i,tr('النسبة المئوية'))+'</div>').join(''):
      '<p class="warn">'+E(selected() && f.from.value<=f.to.value?
        tr('لا توجد نسب توزيع في أشهر الميزانية المحددة.'):tr('اختر فترة مالية صحيحة.'))+'</p>';
    check();
  }
  function sync(key) {
    const previous=f[driver+'_'+(rows.length-1)];
    if (previous) previous.setCustomValidity('');
    driver=key;
    const inputs=values(key);
    const complete=inputs.every(x=>x!=null) && sum(inputs)===required() && required()>0;
    if (complete) {
      const next=schedule(inputs);
      copy(next,key==='amount'?'percent':'amount');
      weights=next.map(p=>units(p.percent,3));
    } else {
      for (let i=0;i<inputs.length;i++) {
        const n=inputs[i];
        const product=BigInt(n ?? 0)*BigInt(key==='amount'?100000:amount());
        const divisor=BigInt(required() || 1);
        const scaled=Number((product+divisor/2n)/divisor);
        const output=f[(key==='amount'?'percent_':'amount_')+i];
        output.value=n==null || !amount() || !Number.isSafeInteger(scaled)?'':decimal(scaled,key==='amount'?3:digits);
      }
    }
    check();
  }
  form.addEventListener('input',event=>{
    const target=event.target;
    if (target.dataset.share) {
      // Preserve row validity after the shared workspace input listener.
      event.stopPropagation();
      target.setCustomValidity('');
      sync(target.dataset.share);
    } else if ([f.from,f.to,f.frequency,f.equal,f.distribution].includes(target)) {
      event.stopPropagation();
      if (target===f.from && f.from.value>f.to.value) {
        const year=budgetYears(state).find(y=>y.from===f.from.value);
        if (year) f.to.value=year.to;
      }
      if (target===f.from || target===f.to) refreshTemplates(selected());
      if (target===f.equal) f.distribution.value='';
      if (target===f.distribution) f.equal.checked=false;
      driver='amount';
      // Clearing a template turns its amounts into editable manual rows.
      weights=selected()?templateParts():target===f.distribution && amount() && rows.length?values('amount'):undefined;
      draw(schedule(weights));
    } else if (target===f.amount) {
      const next=schedule(f.equal.checked?undefined:weights);
      if (weights) {
        f[driver+'_'+(rows.length-1)]?.setCustomValidity('');
        driver='percent';
      }
      if (next.length===rows.length) {
        copy(next,'amount');
        copy(next,'percent');
        check();
      } else draw(next);
    }
  });
  balance.addEventListener('click',()=>{
    const left=required()-sum(values(driver).slice(0,-1));
    if (left<0) return;
    f[driver+'_'+(rows.length-1)].value=decimal(left,driver==='amount'?digits:3);
    sync(driver);
  });
  if (selected()) {
    weights=templateParts();
    draw(schedule(weights));
  } else if (doc.periods && !doc.equal) {
    weights=doc.periods.map(p=>units(p.percent,3));
    if (schedule(weights).every((p,i)=>p.amount===doc.periods[i].amount)) driver='percent';
    draw(doc.periods);
  } else draw(schedule());
  // Preserve both columns when equal shares differ from the percentages
  // implied by rounded currency, e.g. one minor unit across four quarters.
  form.templateSelection=selected;
  form.periodRows=()=>rows.map(({from,to},i)=>({from,to,
    amount:normalizeDecimal(f['amount_'+i].value),percent:normalizeDecimal(f['percent_'+i].value)}));
}

export function budgetFromTemplate(ctx,template,year) {
  return editor(ctx,{from:year.from,to:year.to,equal:false,distribution:template.code,
    distributionVersion:template.version,distributionWeights:templateWeights(template)});
}

function editor(ctx,doc={}) {
  const {state,tr,E,dialog,tf,sf,nf,month,field,I}=ctx;
  const years=budgetYears(state,month);
  const year=years.find(y=>y.from<=month && month<=y.to) ?? years.find(y=>y.from>month) ?? years.at(-1);
  const custom=dimensions(state);
  const targets=Object.entries(labels(tr)).filter(([key])=>key!=='dimension' || custom.length);
  const against=doc.against || (centers(state).length?'center':'project');
  const options=budgetAccounts(state.chartOfAccounts).map(a=>[a.code,a.code+' · '+a.name]);
  const locked=!!doc.revisionOf;
  const fixed=spec=>field({...spec,disabled:locked});
  const top=fixed(sf('against',tr('الميزانية حسب'),targets,against))+
    fixed(sf('dimension',tr('البعد المحاسبي'),custom.map(d=>[d.code,d.name]),doc.dimension || custom[0]?.code))+
    '<div data-bd-target></div>'+fixed(sf('account',tr('الحساب'),options,doc.account))+
    field(nf('amount',tr('مبلغ الميزانية')+' · '+baseCurrency(state),doc.amount?decimal(doc.amount,currencyPrecision(state)):'',
      currencyStep(state),currencyStep(state)))+
    fixed(sf('from',tr('من سنة مالية'),years.map(y=>[y.from,y.name]),doc.from || year?.from))+
    fixed(sf('to',tr('إلى سنة مالية'),years.map(y=>[y.to,y.name]),doc.to || year?.to))+
    fixed(sf('frequency',tr('تكرار التوزيع'),Object.entries(frequencies(tr)),doc.frequency || 'monthly'))+
    field({...sf('distribution',tr('التوزيع الشهري'),[],'',false),emptyLabel:tr('بدون')})+
    '<label class="stax-check"><input name="equal" type="checkbox"'+(doc.equal===false?'':' checked')+'>'+E(tr('التوزيع بالتساوي'))+'</label>';
  const distribution='<section class="bd-section"><div class="bd-head"><h3>'+E(tr('توزيع الميزانية'))+'</h3>'+
    '<button type="button" class="btn small" data-bd-balance>'+E(tr('إكمال الفترة الأخيرة'))+'</button></div>'+
    '<div class="bd-period bd-headings"><span>'+E(tr('الفترة'))+'</span><span>'+E(tr('المبلغ'))+'</span><span>'+
    E(tr('النسبة المئوية'))+' (%)</span></div><div data-bd-rows></div>'+
    '<div class="bd-period" data-bd-totals aria-live="polite"></div>'+
    '<p class="caption bad" data-bd-feedback role="status" hidden></p></section>';
  const title=doc.code?tr('تعديل المسودة')+' · '+doc.code:tr('إضافة ميزانية');
  const footer='<div class="form-error" role="alert"></div><div class="form-foot">'+
    '<button type="submit" class="btn primary">'+I('check')+E(tr('حفظ واعتماد'))+'</button>'+
    '<button type="button" class="btn" data-save-draft data-bd-draft>'+E(tr('حفظ كمسودة'))+'</button>'+
    '<button type="button" class="btn ghost" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div>';
  dialog(title,company(state)+' · '+baseCurrency(state),'<form id="acc-bdoc-save" class="stax-form bd-form" data-code="'+
    E(doc.code || '')+'" data-version="'+(doc.version || 0)+'"><div class="form-grid">'+top+'</div>'+
    distribution+controlPanel(ctx,doc)+footer+'</form>');
  const form=document.getElementById('acc-bdoc-save');
  bindScope(form,ctx,doc);
  bindSchedule(form,ctx,doc);
  bindLimits(form,state);
  form.querySelector('[data-bd-draft]').addEventListener('click',()=>{
    form.dataset.savingDraft='yes';
    try { form.requestSubmit(); } finally { delete form.dataset.savingDraft; }
  });
}

export function payload(form) {
  const {code,version}=form.dataset;
  const values={action:form.dataset.operation};
  if (form.id==='acc-bdoc-save') {
    const f=form.elements;
    values.action=form.dataset.savingDraft==='yes'?'save':'submit';
    for (const name of ['against','target','account','from','to','frequency']) values[name]=f[name].value.trim();
    values.amount=normalizeDecimal(f.amount.value);
    if (values.against==='dimension') values.dimension=f.dimension.value;
    values.equal=f.equal.checked;
    const template=form.templateSelection();
    if (template) {
      values.distribution=template.code;
      values.distributionVersion=template.version;
    } else if (!values.equal) values.periods=form.periodRows();
    values.controls=readControls(form);
  } else if (form.id==='acc-bdoc-controls') {
    values.action='controls';
    values.controls=readControls(form);
  }
  return ['accounting/professional',{kind,code,version:Number(version),values}];
}

export function open(ctx,action,code) {
  const {state,tr,E,dialog}=ctx;
  const op=action.slice('acc-bdoc-'.length);
  if (op==='new') return editor(ctx);
  if (op==='import') return importBudget(ctx);
  const row=documents(state).find(d=>d.code===code);
  if (!row) return;
  if (op==='edit') return editor(ctx,row);
  if (op==='copy') {
    const copy={...row,code:'',revisionOf:'',amendedFrom:'',version:0};
    if (row.distribution && !budgetTemplates(state,row.from,row.to)
      .some(t=>t.code===row.distribution && t.version===row.distributionVersion)) {
      copy.distribution='';
      copy.periods=portablePeriods(row);
    }
    return editor(ctx,copy);
  }
  if (op==='detail') return detail(ctx,row);
  if (op==='download') return downloadBudget(ctx,row);
  if (op==='controls' && row.status==='submitted' && state.accounts[row.account]?.[1]==='expense')
    return editControls(ctx,row);
  const choices={
    cancel:[tr('إلغاء الميزانية'),tr('ستتوقف الرقابة بهذه الميزانية بعد إلغائها. هل تريد المتابعة؟')],
    revise:[tr('مراجعة الميزانية'),tr('ستُلغى الميزانية الحالية وتُنشأ مسودة جديدة بنفس التوزيع. هل تريد المتابعة؟')],
    amend:[tr('تعديل الميزانية الملغاة'),tr('إنشاء مسودة جديدة من هذه الميزانية الملغاة؟')],
    delete:[tr('حذف المسودة'),tr('هل تريد حذف هذه المسودة؟')],
  };
  if (!Object.hasOwn(choices,op)) return;
  const [title,text]=choices[op];
  dialog(title,code+' · '+scope(ctx,row),'<form id="acc-bdoc-action" data-code="'+E(code)+'" data-version="'+row.version+
    '" data-operation="'+op+'"><p>'+E(text)+'</p><div class="form-error" role="alert"></div><div class="form-foot">'+
    '<button type="submit" class="btn '+(['cancel','delete'].includes(op)?'danger':'primary')+'">'+E(title)+'</button>'+
    '<button type="button" class="btn" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
}

// A detached copy cannot rely on a template in the source farm. Retain the
// exact currency shares if the displayed percentages are too coarse.
function portablePeriods(row) {
  const {periods,from,to,frequency,amount}=row;
  if (!row.distribution) return periods;
  const byPercent=budgetPeriods(from,to,frequency,amount,periods.map(p=>units(p.percent,3)));
  if (byPercent.every((p,i)=>p.amount===periods[i].amount)) return periods;
  return budgetPeriods(from,to,frequency,amount,periods.map(p=>p.amount));
}

function downloadBudget({state,download},row) {
  const {against,target,dimension,account,from,to,frequency,amount,equal,controls}=row;
  const periods=portablePeriods(row);
  const data={kind,currency:baseCurrency(state),against,target,dimension,account,from,to,frequency,amount,equal,periods,controls};
  download('bayyad-budget-'+row.code+'.json',JSON.stringify(data,null,2),'application/json');
}

// Import a single editable copy. Never import document identity, lifecycle,
// company settings, entries or commitments from the source farm.
function readBudget(state,file) {
  const {against,target,dimension,account,from,to,frequency,amount,equal,periods,controls}=file;
  const years=budgetYears(state);
  if (file.kind!==kind || file.currency!==baseCurrency(state) ||
      !budgetAccounts(state.chartOfAccounts).some(a=>a.code===account) ||
      !['center','dimension','project'].includes(against) || typeof target!=='string' || !target.trim() || target.length>160 ||
      (against==='center' && !centers(state).some(c=>c.ref===target)) ||
      (against==='dimension' && !dimensions(state).some(d=>d.code===dimension && d.options.some(o=>o.code===target && !o.disabled))) ||
      (against!=='dimension' && dimension!=null) ||
      !years.some(y=>y.from===from) || !years.some(y=>y.to===to) ||
      !Number.isSafeInteger(amount) || amount<=0 || typeof equal!=='boolean' || !Array.isArray(periods)) throw RangeError();
  const valid=v=>['warn','stop','ignore'].includes(v);
  for (const key of ['actual','request','order','cumulative']) {
    const limits=controls[key];
    if (limits==null && key!=='actual') continue;
    if (!valid(limits.annual) || !valid(limits.period)) throw RangeError();
  }
  if (controls.request && !controls.order) throw RangeError();
  const schedule=weights=>budgetPeriods(from,to,frequency,amount,weights);
  const matches=rows=>rows.length && rows.length===periods.length && rows.every((r,i)=>{
    const p=periods[i];
    return p.from===r.from && p.to===r.to && p.amount===r.amount && p.percent===r.percent;
  });
  if (!matches(schedule()) && (equal ||
      !matches(schedule(periods.map(p=>p.amount))) && !matches(schedule(periods.map(p=>units(p.percent,3)))))) throw RangeError();
  return {against,target,dimension,account,from,to,frequency,amount,equal,periods,controls};
}

function importBudget(ctx) {
  const {dialog,E,tr,state}=ctx;
  dialog(tr('استيراد ميزانية'),tr('راجع الحساب والتوزيع والرقابة قبل الحفظ.'),
    '<div class="field"><label for="bd-file">'+E(tr('ملف الميزانية'))+' · JSON · '+E(baseCurrency(state))+'</label>'+
    '<input id="bd-file" type="file" accept=".json,application/json"></div><div class="form-error" role="alert"></div>');
  const input=document.getElementById('bd-file');
  input.onchange=async()=>{
    const file=input.files[0],panel=input.closest('dialog');
    if (!file) return;
    const active=()=>input.isConnected && panel.open && input.files[0]===file;
    const error=panel.querySelector('.form-error');
    error.textContent='';
    let data;
    try {
      if (file.size>256*1024) throw RangeError();
      data=readBudget(state,JSON.parse(await file.text()));
    } catch {
      if (active()) error.textContent=tr('اختر ملف ميزانية صالحًا بعملة الشركة وتحقق من الحساب والفترة والنطاق.');
      return;
    }
    if (active()) editor(ctx,data);
  };
}
