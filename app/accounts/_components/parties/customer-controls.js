import {grouping} from '../reports/gl-controls.js';
import {customerGroups} from '../../../../public/customer-filters.js';

export const statementModes=(tr,f)=>({
  summary:f.payable?(f.partyType==='other'?tr('ملخص أرصدة الأجور'):tr('ملخص أرصدة الموردين')):tr('ملخص أرصدة العملاء'),
  ledger:tr('دفتر الأستاذ العام'),[f.openView]:f.payable?tr('الذمم الدائنة'):tr('الذمم المدينة'),
});

export function customerControls(ctx,f) {
  const {tr,E,state,link}=ctx;
  const tags=[];
  const field=(title,html,css='')=>'<label class="gl-field '+css+'"><span>'+E(title)+'</span>'+html+'</label>';
  const select=(key,title,value,choices,css)=>field(title,'<select class="select-top" name="'+key+'">'+
    choices.map(([id,name])=>'<option value="'+E(id)+'"'+(id===value?' selected':'')+'>'+E(name)+'</option>').join('')+
    '</select>',css);
  const date=(key,title,value)=>field(title,'<input type="date" required name="'+key+'" min="'+E(state.start)+
    '" max="'+E(state.mode==='live'?f.today:'2099-12-31')+'" value="'+E(value)+'">');
  function list(key,title) {
    const selected=new Set(f.multi[key]);
    const choices=key==='party'?f.options[key]:[['',tr('دون تحديد')],...f.options[key]];
    const items=choices.map(([id,name])=>{
      if (selected.has(id)) tags.push(title+' · '+name);
      return '<label><input type="checkbox" name="'+E(key)+'" value="'+E(id)+'"'+
        (selected.has(id)?' checked':'')+'>'+E(name)+'</label>';
    }).join('');
    return '<details class="gl-multi" data-tb-multi="'+E(key)+'"><summary>'+E(title)+
      ' <span data-tb-count>'+E(selected.size || '')+'</span></summary>'+
      '<input type="search" class="searchbox" data-tb-find placeholder="'+E(tr('بحث'))+'" aria-label="'+
      E(tr('بحث')+' · '+title)+'"><div class="gl-checklist">'+(items || E(tr('لا توجد حركات في الفترة')))+'</div></details>';
  }
  const modes=Object.entries(statementModes(tr,f));
  const employees=f.partyType==='other';
  const accountLabel=f.payable?tr('حساب الذمم الدائنة'):tr('حساب الذمم المدينة');
  const groups=grouping(tr);
  const quick=select('csMode',tr('نوع الكشف'),f.mode,modes)+date('glFrom',tr('من تاريخ'),f.from)+
    date('glTo',tr('إلى تاريخ'),f.to)+list('party',f.payable?(employees?tr('الأطراف'):tr('الموردون')):tr('العملاء'));
  const accounts=[...f.controls].filter(code=>code!==f.advanceAccount).map(code=>[code,
    [code,state.accounts?.[code]?.[0]].filter(Boolean).join(' · ')]);
  const type=f.payable?select('csType',tr('نوع الطرف'),f.partyType,
    [['supplier',tr('مورد')],['other',tr('موظف أو طرف آخر')]]):'';
  const ledger=type+select('account',accountLabel,f.account,[['',tr('الكل')],...accounts])+
    select('book',tr('دفتر مالي'),f.book,[['',tr('جميع الدفاتر المالية')],...f.books.map(b=>[b.ref,b.name+' · '+b.ref])])+
    select('groupBy',tr('التجميع'),f.groupBy,customerGroups.map(id=>[id,groups[id]]),'cs-only-ledger')+
    select('glCurrency',tr('عملة العرض'),f.base,f.currencies.map(code=>[code,code]),'cs-only-ledger');
  const profiles=(f.payable?(employees?'':list('supplierGroup',tr('مجموعة الموردين'))):
    list('customerGroup',tr('مجموعة العملاء'))+list('territory',tr('المنطقة'))+
    list('salesPerson',tr('مندوب المبيعات'))+list('salesPartner',tr('شريك المبيعات')))+
    list('termRef',tr('نموذج شروط الدفع'))+f.dimensions.map(d=>list(d.key,d.name)).join('');
  const bases=[['due',tr('تاريخ الاستحقاق')],['posting',tr('تاريخ الترحيل')]];
  if (f.payable) bases.push(['bill',tr('تاريخ فاتورة المورد')]);
  const age=select('arBasis',tr('احتساب العمر من'),f.basis,bases)+
    field(tr('حدود الأعمار بالأيام'),'<input name="arRanges" dir="ltr" maxlength="96" value="'+E(f.ranges.join(', '))+'">');
  const options=[
    ['ignoreNotes',tr('استبعاد قيود إشعارات الفواتير')],['ignoreFx',tr('استبعاد إعادة التقييم وأرباح وخسائر الصرف')],
    ['showOpening',tr('عرض القيود الافتتاحية'),'ledger'],['net',tr('عرض صافي الذمم في السند الموحّد'),'ledger'],
    ['transaction',tr('إضافة أعمدة بعملة المعاملة'),'ledger'],['remarks',tr('عرض الملاحظات'),'detail'],
    ['ageing',tr('إرفاق أعمار الذمم'),'detail'],['terms',tr('التفصيل حسب شروط الدفع'),f.openView],
    ['future',tr('إظهار المدفوعات اللاحقة'),f.openView],['currency',tr('العرض بعملة الطرف'),f.openView],
  ];
  const flags=options.map(([id,title,mode])=>{
    const checked=f.flags.has(id);
    if (checked && (!mode || mode===f.mode || mode==='detail' && f.mode!=='summary')) tags.push(title);
    return '<label'+(mode?' class="cs-only-'+mode+'"':'')+'><input type="checkbox" name="csFlags" value="'+
      id+'"'+(checked?' checked':'')+'>'+E(title)+'</label>';
  }).join('');
  if (f.book) tags.push(tr('دفتر مالي')+' · '+f.book);
  if (employees) tags.push(tr('موظف أو طرف آخر'));
  if (f.account) tags.push(accountLabel+' · '+f.account);
  return '<form class="panel tb-filters" id="acc-cs-filters" data-type="'+E(f.partyType)+'"><div class="gl-quick">'+quick+'</div>'+
    '<div class="tb-actions"><details class="tb-options"'+(f.error?' open':'')+'><summary>'+
    E(tr('الأطراف والأبعاد وخيارات العرض'))+'</summary><div class="gl-more">'+ledger+'</div>'+
    '<div class="gl-more">'+profiles+'</div><div class="gl-flags">'+flags+'</div>'+
    '<div class="gl-more cs-only-detail">'+age+'</div></details><div class="actions">'+
    '<button type="submit" class="btn primary">'+E(tr('تطبيق الفلاتر'))+'</button>'+
    link(ctx.view,tr('مسح الفلاتر'),{},'btn ghost')+'</div></div>'+
    '<p class="bad form-error" role="alert">'+E(f.error || '')+'</p></form>'+
    (tags.length?'<div class="gl-tags">'+tags.map(tag=>'<span>'+E(tag)+'</span>').join('')+'</div>':'');
}
