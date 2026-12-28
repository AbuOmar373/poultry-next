import {dimensionKey} from '../../../../public/accounting-dimensions.js';
import {dimensionControls} from '../ledger/custom-dimensions.js';

function switches(tr,f) {
  return [
    ['flat',tr('عرض حسابات المجموعات'),true],
    ['gross',tr('عرض صافي الأرصدة الافتتاحية والختامية'),true],
    ['zeros',tr('إظهار الحسابات الصفرية')],
    ['unclosed',tr('إظهار أرصدة الأرباح والخسائر للسنوات غير المقفلة')],
    ['noPriorClosing',tr('تضمين قيود الإقفال في الافتتاحي'),true],
    ['noCurrentClosing',tr('تضمين قيود إقفال الفترة الحالية'),true],
    ...(f.hasBooks ? [
      ['noDefault',tr('تضمين قيود الدفتر الافتراضي'),true],
      ['onlyBook',tr('عرض الدفتر المحدد وحده')],
      ['allBooks',tr('جميع الدفاتر المالية')],
    ]:[]),
  ];
}

export function trialControls(ctx,f) {
  const {tr,E,state,monthName,btn}=ctx;
  const field=(name,control)=>'<label class="gl-field"><span>'+E(name)+'</span>'+control+'</label>';
  const option=(id,text,current,attrs='')=>'<option value="'+E(id)+'"'+(id===current?' selected':'')+
    attrs+'>'+E(text)+'</option>';
  const quick=(key,title,value,list)=>field(title,'<select class="select-top" data-acc-filter="'+E(key)+'">'+
    list.map(([id,name])=>option(id,name,value)).join('')+'</select>');
  const dates=(key,title,value)=>field(title,'<input type="date" required data-tb="'+key+'" value="'+E(value)+
    '" min="'+E(f.start)+'" max="'+E(f.ceiling)+'">');
  const years=f.years.map(year=>option(year.from,year.name || year.code,f.year?.from,
    ' data-first="'+E(year.first)+'" data-last="'+E(year.last)+'"')).join('');
  const currencies=f.fx.currencies.map(id=>option(id,id,f.currency)).join('');
  const period=field(tr('السنة المالية'),'<select data-tb="tbYear" class="select-top">'+years+'</select>')+
    dates('tbFrom',tr('من تاريخ'),f.first)+dates('tbTo',tr('إلى تاريخ'),f.last)+
    field(tr('عملة العرض'),'<select class="select-top" data-tb="tbCurrency">'+currencies+'</select>');
  const centerTitle=state.professional?.find(r=>r.kind==='dimension' && r.code==='center' && !r.disabled)?.name ||
    tr('مركز تكلفة');
  const centers=f.centers.map(c=>[c.ref,c.name+' · '+c.ref]);
  const main=(centers.length?quick('center',centerTitle,f.filters.center || '',[['',tr('الكل')],...centers]):'')+
    dimensionControls(state,tr,quick,f.filters);
  const tags=[];
  const multi=(key,title,options)=>{
    const choices=f.extra[key] || [];
    const list=[['',tr('دون تحديد')],...options];
    const items=list.map(([id,text])=>{
      const on=choices.includes(id);
      if (on) tags.push(title+' · '+text);
      return '<label><input type="checkbox" value="'+E(id)+'"'+(on?' checked':'')+'>'+E(text)+'</label>';
    }).join('');
    return '<details class="gl-multi" data-tb-multi="'+E(key)+'"><summary>'+E(title)+
      ' <span data-tb-count>'+E(choices.length || '')+'</span></summary>'+
      '<input type="search" class="searchbox" data-tb-find aria-label="'+E(tr('بحث')+' · '+title)+
      '" placeholder="'+E(tr('بحث'))+'"><div class="gl-checklist">'+items+'</div></details>';
  };
  const firstMonth=quick('from',tr('من شهر'),f.first.slice(0,7),state.history.filter(r=>
    !f.year || r.month>=f.year.from && r.month<=f.year.to).map(r=>[r.month,monthName(r.month)]));
  const multiple=firstMonth+(centers.length ? multi('center',centerTitle,centers):'')+
    (!f.projectRule && (f.projectChoices.length || f.projects.length) ? multi('project',tr('المشروع'),f.projectChoices):'')+
    f.dimensions.map(([rule])=>multi(dimensionKey(rule.code),rule.name,
      rule.options.map(o=>[o.code,o.name+' · '+o.code]))).join('');
  const checks=switches(tr,f).map(([key,name,inverse])=>{
    const changed=f.flags.has(key);
    if (changed) tags.push(({noPriorClosing:tr('استبعاد قيود الإقفال من الافتتاحي'),
      noCurrentClosing:tr('استبعاد قيود إقفال الفترة الحالية'),gross:tr('الأرصدة قبل المقاصة'),
      flat:tr('الحسابات الفرعية فقط'),noDefault:tr('استبعاد الدفتر الافتراضي')})[key] || name);
    return '<label><input type="checkbox" data-tb-flag="'+key+'"'+(inverse?' data-invert':'')+
      (changed!==!!inverse?' checked':'')+'>'+E(name)+'</label>';
  }).join('');
  const actions=btn(tr('تطبيق الفلاتر'),'acc-tb-apply','','primary')+btn(tr('مسح الفلاتر'),'acc-tb-reset','','ghost');
  return '<section class="panel tb-filters"><div class="gl-quick">'+period+'</div>'+
    (main?'<div class="gl-quick tb-dimensions">'+main+'</div>':'')+
    '<div class="tb-actions"><details class="tb-options"'+(f.error?' open':'')+'><summary>'+
    E(tr('الأبعاد وخيارات الأرصدة'))+'</summary><div class="gl-more">'+multiple+
    '</div><div class="gl-flags">'+checks+'</div></details><div class="actions">'+actions+'</div></div>'+
    '<p class="bad" role="alert">'+E(f.error || '')+'</p></section>'+
    (tags.length?'<div class="gl-tags">'+tags.map(t=>'<span>'+E(t)+'</span>').join('')+'</div>':'');
}
