import { matchesSearch } from '../../../../public/search-text.js';
import { varianceSection } from '../../../../public/variance-filters.js';

export const frequencies=tr=>({yearly:tr('سنوي'),monthly:tr('شهري'),quarterly:tr('ربع سنوي'),'half-yearly':tr('نصف سنوي')});
export function varianceURL(form) {
  const data=new FormData(form);
  const params=new URLSearchParams({desk:'professional',section:varianceSection});
  for (const key of ['bvFrom','bvTo','bvPeriod','bvAgainst','bvCumulative'])
    if (data.get(key)) params.set(key,data.get(key));
  const targets=data.getAll('bvTarget');
  if (targets.length) params.set('bvTargets',JSON.stringify(targets));
  return '/accounts/budget?'+params;
}

export function varianceInput(el,{tr}) {
  const form=el.form;
  const f=form.elements;
  if (el===f.bvPeriod) {
    f.bvCumulative.disabled=el.value==='yearly';
    if (f.bvCumulative.disabled) f.bvCumulative.checked=false;
  }
  if (f.bvFrom.value>f.bvTo.value) {
    if (el===f.bvFrom) f.bvTo.selectedIndex=f.bvFrom.selectedIndex;
    if (el===f.bvTo) f.bvFrom.selectedIndex=f.bvTo.selectedIndex;
  }
  const picker=el.closest('.bv-picker');
  if (!picker) return;
  if (el.type==='search') {
    let shown=0;
    for (const item of picker.querySelectorAll('.bv-options label')) {
      item.hidden=!matchesSearch(el.value,item.textContent);
      if (!item.hidden) shown++;
    }
    picker.querySelector('.bv-none').hidden=!!shown;
  }
  const active=Array.from(picker.querySelectorAll('input:checked'));
  const summary=picker.querySelector('summary span');
  summary.textContent=active.length===1?active[0].parentNode.textContent.trim():
    active.length?tr('المحدد')+' · '+active.length:tr('الكل');
  const error=active.length>100 || JSON.stringify(active.map(input=>input.value)).length>6000;
  const alert=picker.querySelector('[role=alert]');
  alert.hidden=!error;
  form.querySelector('[type=submit]').disabled=error;
}

export function varianceControls(ctx,f) {
  const {state,E,tr,link}=ctx;
  const {years,from,to,scopes,entries,key,options}=f;
  const select=(name,label,values,selected)=>'<label>'+E(label)+'<select name="'+name+'" required>'+
    values.map(([value,text])=>'<option value="'+E(value)+'"'+(value===selected?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  const picked=new Set(options.targets);
  const first=entries.get(options.targets[0]);
  const summary=picked.size===1 && first?first:picked.size?tr('المحدد')+' · '+picked.size:tr('الكل');
  const dimension=tr('تصفية البعد');
  const company=state.professional?.find(r=>r.kind==='company')?.name || state.name;
  const yearList=field=>years.map(y=>[y[field],y.name]);
  return '<form id="acc-bv-filters" class="panel">'+
    '<label>'+E(tr('الشركة'))+'<input readonly value="'+E(company)+'"></label>'+
    select('bvFrom',tr('من سنة مالية'),yearList('from'),from)+
    select('bvTo',tr('إلى سنة مالية'),yearList('to'),to)+
    select('bvPeriod',tr('الفترة'),Object.entries(frequencies(tr)),options.period)+
    select('bvAgainst',tr('الميزانية حسب'),[...scopes],key)+
    '<div class="bv-field"><span>'+E(dimension)+'</span><details class="bv-picker"><summary aria-label="'+E(dimension)+'"><span>'+
    E(summary)+'</span></summary><div class="bv-popup"><input type="search" aria-label="'+E(tr('بحث'))+
    '" placeholder="'+E(tr('بحث'))+'"><div class="bv-options">'+[...entries].map(([id,label])=>
      '<label><input type="checkbox" name="bvTarget" value="'+E(id)+'"'+(picked.has(id)?' checked':'')+'><span>'+E(label)+'</span></label>').join('')+
    '<p class="bv-none"'+(entries.size?' hidden':'')+'>'+E(tr('لا توجد نتائج'))+'</p></div>'+
    '<p class="bad" role="alert" hidden>'+E(tr('قلّل عدد القيم المحددة قبل تطبيق التصفية.'))+'</p>'+
    '<div class="actions"><button type="button" class="btn small" data-action="acc-bv-selected">'+E(tr('تم'))+'</button>'+
    '<button type="button" class="btn small ghost" data-action="acc-bv-clear">'+E(tr('مسح التحديد'))+'</button></div></div></details></div>'+
    '<label class="bv-running"><input type="checkbox" name="bvCumulative" value="1"'+
    (options.cumulative?' checked':'')+(options.period==='yearly'?' disabled':'')+'>'+E(tr('عرض المبالغ التراكمية'))+'</label>'+
    '<div class="actions"><button type="submit" class="btn primary">'+E(tr('تطبيق'))+'</button>'+
    link('budget',tr('مسح الفلاتر'),{section:varianceSection},'btn ghost small')+'</div></form>';
}
