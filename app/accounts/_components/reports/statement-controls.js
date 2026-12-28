import {dimensionKey} from '../../../../public/accounting-dimensions.js';

export function statementControls(ctx,f) {
  const {tr,E,btn,state,link}=ctx;
  const tags=[];
  const field=(name,html,hidden=false)=>'<label class="gl-field"'+(hidden?' hidden':'')+'><span>'+E(name)+'</span>'+html+'</label>';
  const select=(key,title,value,options,hidden=false)=>field(title,
    '<select class="select-top" name="'+key+'"'+(hidden?' disabled':'')+'>'+
    options.map(([id,name,attrs=''])=>'<option value="'+E(id)+'"'+(value===id?' selected':'')+attrs+'>'+E(name)+'</option>').join('')+
    '</select>',hidden);
  const date=(name,title,value)=>field(title,'<input type="date" required name="'+name+'" value="'+E(value)+
    '" min="'+E(f.start)+'" max="'+E(f.ceiling)+'"'+(f.range?'':' disabled')+'>',!f.range);
  const years=f.years.map(y=>[y.from,y.name || y.code,' data-first="'+E(y.first)+'" data-last="'+E(y.last)+'"']);
  const direct=f.view==='direct';
  const period=select('plBasis',tr('تحديد الفترة'),f.range?'range':'year',
    [['year',tr('السنة المالية')],['range',tr('نطاق التاريخ')]])+
    select('plStart',tr('من سنة مالية'),f.startYear?.from,years,f.range)+
    select('plEnd',tr('إلى سنة مالية'),f.endYear?.from,years,f.range)+
    date('plFrom',tr('من تاريخ'),f.first)+date('plTo',tr('إلى تاريخ'),f.last)+
    select('plFreq',tr('الدورية'),f.frequency,[['yearly',tr('سنوي')],['half',tr('نصف سنوي')],
      ['quarterly',tr('ربع سنوي')],['monthly',tr('شهري')]],direct)+
    select('plView',tr('طريقة العرض'),f.view,f.cash?
      [['report',tr('الطريقة غير المباشرة')],['direct',tr('المقبوضات والمدفوعات')]]:
      [['report',tr('عرض التقرير')],['growth',tr('عرض النمو')],
      ...(f.balance?[]:[['margin',tr('عرض الهامش'),f.template?' disabled':'']])]);
  const bookTitle=state.professional?.find(r=>r.kind==='dimension' && r.code==='book' && !r.disabled)?.name || tr('دفتر مالي');
  const books=(state.setup ?? []).filter(r=>r.type==='finance_book').map(r=>[r.ref,r.name+' · '+r.ref]);
  // A custom PROJECT dimension may already supply the built-in project's
  // choices. Keep an existing URL selection editable through its own key.
  const projectKey=f.projectRule && dimensionKey(f.projectRule.code);
  const duplicate=projectKey && (f.group?.key==='project' || f.projects.length && f.group?.key!==projectKey
    ? projectKey : 'project');
  const groups=f.groups.filter(d=>d.key!==duplicate);
  const options=select('plCurrency',tr('عملة العرض'),f.currency,f.fx.currencies.map(id=>[id,id]),!!f.template)+
    select('plGroup',tr('تجميع حسب البُعد'),f.group?.key,[['',tr('بدون تجميع')],...groups.map(d=>[d.key,d.name])],!!f.template || direct)+
    (books.length?select('book',bookTitle,f.filters.book,[['',tr('دون تحديد')],...books]):'')+
    select('plTemplate',tr('قالب قائمة مالية'),f.template?.ref,[['',tr('التقرير القياسي')],
      ...f.templates.map(t=>[t.ref,t.standard?t.name:t.name+' · '+t.ref])],direct);
  const multi=f.groups.filter(d=>groups.includes(d) || d.selected.length).map(({key,name,options})=>{
    const ids=new Set(f.extra[key] || []);
    if (f.filters[key]) ids.add(f.filters[key]);
    const items=[['',tr('دون تحديد')],...options].map(([id,title])=>{
      if (ids.has(id)) tags.push(name+' · '+title);
      return '<label><input type="checkbox" value="'+E(id)+'"'+(ids.has(id)?' checked':'')+'>'+E(title)+'</label>';
    }).join('');
    return '<details class="gl-multi" data-tb-multi="'+E(key)+'"><summary>'+E(name)+
      ' <span data-tb-count>'+E(ids.size || '')+'</span></summary>'+
      '<input type="search" class="searchbox" data-tb-find aria-label="'+E(tr('بحث')+' · '+name)+
      '" placeholder="'+E(tr('بحث'))+'"><div class="gl-checklist">'+items+'</div></details>';
  }).join('');
  const flag=(key,name,inverse=false,hidden=false)=>{
    const on=f.flags.has(key)!==inverse;
    return '<label'+(hidden?' hidden':'')+'><input type="checkbox" name="plFlags" value="'+key+
      '"'+(on?' checked':'')+(hidden?' disabled':'')+'>'+E(name)+'</label>';
  };
  const switches=flag('accumulate',tr('القيم المتراكمة'),false,f.cash && (!!f.template || direct))+
    (f.cash?flag('balances',tr('عرض الرصيد الافتتاحي والختامي'),false,!!f.group || direct):
      flag('zeros',tr('إظهار الحسابات الصفرية'),false,!!f.template))+
    flag('details',tr('تفصيل حسابات القالب'),false,!f.template)+
    (!books.length?'':flag('noDefault',tr('تضمين قيود الدفتر الافتراضي'),true)+
      flag('onlyBook',tr('عرض الدفتر المحدد وحده'))+flag('allBooks',tr('جميع الدفاتر المالية')));
  if (f.filters.book) tags.push(bookTitle+' · '+f.filters.book);
  if (f.flags.has('noDefault')) tags.push(tr('استبعاد الدفتر الافتراضي'));
  if (f.flags.has('allBooks')) tags.push(tr('جميع الدفاتر المالية'));
  if (f.flags.has('onlyBook')) tags.push(tr('عرض الدفتر المحدد وحده'));
  if (f.group) tags.push(tr('تجميع حسب البُعد')+' · '+f.group.name);
  if (f.template) tags.push(f.template.name);
  if (f.balance && !f.accumulate) tags.push(tr('حركة الفترة'));
  if (!f.balance && f.accumulate) tags.push(tr('القيم المتراكمة'));
  if (f.cash && !direct && !f.group && f.flags.has('balances')) tags.push(tr('عرض الرصيد الافتتاحي والختامي'));
  const actions='<button type="submit" class="btn primary">'+E(tr('تطبيق الفلاتر'))+'</button>'+
    btn(tr('مسح الفلاتر'),'acc-pl-reset','','ghost');
  return '<form id="acc-profit-filters" class="panel tb-filters"><div class="gl-quick">'+period+'</div>'+
    '<div class="tb-actions"><details class="tb-options"'+(f.error?' open':'')+'><summary>'+
    E(tr('العملة والأبعاد والقوالب'))+'</summary><div class="gl-more">'+options+'</div>'+
    '<div class="gl-more">'+multi+'</div><div class="gl-flags">'+switches+'</div>'+
    '<div class="pl-templates">'+link('custom-financial-statement',tr('القوائم المالية المخصصة'))+'</div></details>'+
    '<div class="actions">'+actions+'</div></div><p class="bad form-error" role="alert">'+E(f.error || '')+'</p></form>'+
    (tags.length?'<div class="gl-tags">'+tags.map(t=>'<span>'+E(t)+'</span>').join('')+'</div>':'');
}
