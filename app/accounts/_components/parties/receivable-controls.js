import {accountLabel} from '../ledger/account-scope.js';
import {partyTypes} from '../reports/gl-controls.js';

export function reportPartyTypes(tr,payable) {
  const types=partyTypes(tr);
  if (payable) types.other=tr('موظف أو طرف آخر');
  return types;
}

export function receivableControls(ctx,f) {
  const {tr,E,btn,state}=ctx;
  const {payable}=f;
  const tags=[];
  const label=(title,html)=>'<label class="gl-field"><span>'+E(title)+'</span>'+html+'</label>';
  function select(key,title,value,choices) {
    return label(title,'<select name="'+key+'" class="select-top">'+choices.map(([id,name])=>
      '<option value="'+E(id)+'"'+(id===value?' selected':'')+'>'+E(name)+'</option>').join('')+'</select>');
  }
  const multi=(key,title)=>{
    const values=new Set(f.multi[key] || []);
    const choices=[['',tr('دون تحديد')],...f.options[key]];
    const items=choices.map(([id,name])=>{
      if (values.has(id)) tags.push(title+' · '+name);
      const kinds=key==='party' && f.partyKinds.get(id);
      const scope=kinds?' data-ar-kinds="'+E([...kinds].join(' '))+'"'+(f.type && !kinds.has(f.type)?' hidden':''):'';
      return '<label'+scope+'><input type="checkbox" value="'+E(id)+'"'+(values.has(id)?' checked':'')+'>'+E(name)+'</label>';
    }).join('');
    const hidden=key==='customerGroup' && f.type && f.type!=='customer' ||
      key==='supplierGroup' && f.type!=='supplier' && !values.size;
    return '<details class="gl-multi" data-ar-multi="'+E(key)+'" data-tb-multi="'+E(key)+'"'+(hidden?' hidden':'')+'>'+
      '<summary>'+E(title)+' <span data-tb-count>'+E(values.size || '')+'</span></summary>'+
      '<input data-tb-find class="searchbox" type="search" placeholder="'+E(tr('بحث'))+'" aria-label="'+
      E(tr('بحث')+' · '+title)+'"><div class="gl-checklist">'+items+'</div></details>';
  };
  const date=label(tr('تاريخ التقرير'),'<input name="arDate" type="date" min="'+E(state.start)+
    '" max="'+E(state.mode==='live'?f.today:'2099-12-31')+'" required value="'+E(f.date)+'">');
  const bases=[['due',tr('تاريخ الاستحقاق')],['posting',tr('تاريخ الترحيل')]];
  if (payable) bases.push(['bill',tr('تاريخ فاتورة المورد')]);
  const age=select('arBasis',tr('احتساب العمر من'),f.basis,bases)+
    select('arOn',tr('احتساب العمر حتى'),ctx.params.get(f.side+'On') || 'report',[['report',tr('تاريخ التقرير')],['today',tr('اليوم')]])+
    label(tr('حدود الأعمار بالأيام'),'<input type="text" dir="ltr" name="arRanges" value="'+E(f.ranges.join(', '))+
      '" placeholder="30, 60, 90, 120" maxlength="96">');
  const status=select('status',tr('الحالة'),f.status,[['',tr('جميع الحالات')],['overdue',tr('متأخرة')],
    ['partial',tr('مسددة جزئيًا')],['unpaid',tr('غير مسددة')],
    ...(payable?[['debit',tr('الرصيد المدين')],['hold',tr('موقوفة السداد')]]:[['credit',tr('الرصيد الدائن')]])]);
  const types=reportPartyTypes(tr,payable);
  const partyType=select('arType',tr('نوع الطرف'),f.type,[['',tr('جميع الأطراف')],...Object.entries(types)]);
  const account=select('account',payable?tr('حساب الذمم الدائنة'):tr('حساب الذمم المدينة'),f.account,[['',tr('الكل')],
    ...f.accounts.map(a=>[a.code,accountLabel(a)])]);
  const book=select('book',tr('دفتر مالي'),f.book,[['',tr('جميع الدفاتر المالية')],...f.books.map(b=>[b.ref,b.name+' · '+b.ref])]);
  const parties=multi('party',tr('الطرف'));
  const dims=f.dimensions.map(d=>multi(d.key,d.name)).join('');
  const trade=multi('termRef',tr('نموذج شروط الدفع'))+(payable?multi('supplierGroup',tr('مجموعة الموردين')):
    multi('customerGroup',tr('مجموعة العملاء'))+multi('territory',tr('المنطقة'))+
    multi('salesPerson',tr('مندوب المبيعات'))+multi('salesPartner',tr('شريك المبيعات')));
  const flags=[
    ['group',payable?tr('تجميع حسب المورد'):tr('تجميع حسب العميل')],['terms',tr('التفصيل حسب شروط الدفع')],
    ['future',tr('إظهار المدفوعات اللاحقة')],['delivery',payable?tr('إظهار إشعارات الاستلام المرتبطة'):tr('إظهار إشعارات التسليم المرتبطة')],
    payable?['employees',tr('معالجة سلف الموظفين')]:['sales',tr('إظهار مندوب المبيعات')],['remarks',tr('إظهار الملاحظات')],
    ['currency',tr('العرض بعملة الطرف')],['revalue',tr('تضمين قيود إعادة التقييم')],
    ['voucher',tr('تجميع حسب السند')],['advances',tr('تضمين الدفعات المقدمة غير المطبقة')],
    ...(f.summary?[['glBalance',tr('إظهار رصيد دفتر الأستاذ العام')]]:[]),
  ];
  const switches=flags.map(([key,title])=>{
    if (f.summary && ['group','delivery','remarks'].includes(key))
      return f.flags.has(key)?'<input type="hidden" name="arFlags" value="'+key+'">':'';
    const checked=f.flags.has(key);
    if (checked) tags.push(title);
    return '<label><input type="checkbox" name="arFlags" value="'+key+'"'+(checked?' checked':'')+
      (['advances','employees'].includes(key) && f.account?' disabled':'')+'>'+E(title)+'</label>';
  }).join('');
  if (f.account) tags.push((payable?tr('حساب الذمم الدائنة'):tr('حساب الذمم المدينة'))+' · '+f.account);
  if (f.book) tags.push(tr('دفتر مالي')+' · '+f.book);
  if (f.type) tags.push(types[f.type]);
  return '<form id="acc-ar-filters" class="panel tb-filters">'+
    '<div class="gl-quick">'+date+status+age+'</div><div class="tb-actions">'+
    '<details class="tb-options"'+(f.error?' open':'')+'><summary>'+E(tr('الأطراف والأبعاد وخيارات العرض'))+'</summary>'+
    '<div class="gl-more">'+partyType+parties+account+book+'</div>'+
    '<div class="gl-more">'+dims+trade+'</div><div class="gl-flags">'+switches+'</div></details>'+
    '<div class="actions"><button type="submit" class="btn primary">'+E(tr('تطبيق الفلاتر'))+'</button>'+
    btn(tr('مسح الفلاتر'),'acc-ar-reset','','ghost')+'</div></div>'+
    '<p class="bad form-error" role="alert">'+E(f.error || '')+'</p></form>'+
    (tags.length?'<div class="gl-tags">'+tags.map(tag=>'<span>'+E(tag)+'</span>').join('')+'</div>':'');
}
