import {dimensionKey} from '../../../../public/accounting-dimensions.js';
import {dimensionControls} from '../ledger/custom-dimensions.js';

export const partyTypes=tr=>({customer:tr('عميل'),supplier:tr('مورد'),other:tr('أخرى')});
export const grouping=tr=>({
  consolidated:tr('حسب السند الموحّد'),none:tr('بدون تجميع'),voucher:tr('حسب السند'),
  account:tr('حسب الحساب'),party:tr('حسب الطرف'),
});
const switches=tr=>[
  ['noDimensions',tr('مراعاة الأبعاد المحاسبية'),true],
  ['defaultBook',tr('تضمين قيود الدفتر الافتراضي')],
  ['commonBook',tr('تضمين القيود غير المسندة إلى دفتر')],
  ['unclosed',tr('إظهار أرصدة الأرباح والخسائر للسنوات غير المقفلة')],
  ['noPriorClosing',tr('استبعاد قيود الإقفال من الافتتاحي')],
  ['noCurrentClosing',tr('استبعاد قيود إقفال الفترة الحالية')],
  ['noOpening',tr('تعطيل حساب الرصيد الافتتاحي')],
  ['showOpening',tr('عرض القيود الافتتاحية')],
  ['skipOpening',tr('استبعاد مستندات الافتتاح من الحركة')],
  ['cancelled',tr('عرض القيود الملغاة')],
  ['net',tr('عرض صافي الذمم في السند الموحّد')],
  ['company',tr('عرض المدين والدائن بعملة الشركة')],
  ['closingRate',tr('التحويل بسعر نهاية الفترة')],
  ['transaction',tr('إضافة أعمدة بعملة المعاملة')],
  ['remarks',tr('عرض الملاحظات')],
  ['ignoreFx',tr('استبعاد إعادة التقييم وأرباح وخسائر الصرف')],
  ['ignoreNotes',tr('استبعاد قيود إشعارات الفواتير')],
  ['compact',tr('إظهار تفاصيل المستندات'),true],
];

export function ledgerControls(ctx,f) {
  const {state,params,E,tr,monthName}=ctx;
  const option=(value,label,current,currency)=>'<option value="'+E(value)+'" '+(currency?'data-currency="'+E(currency)+'" ':'')+
    (current===value?'selected':'')+'>'+E(label)+'</option>';
  const label=(name,field)=>'<label class="gl-field"><span>'+E(name)+'</span>'+field+'</label>';
  const select=(key,name,value,options,quick=false)=>label(name,
    '<select class="select-top" '+(quick?'data-acc-filter':'data-gl')+'="'+E(key)+'">'+
    options.map(([id,text,currency])=>option(id,text,value,currency)).join('')+'</select>');
  const quick=(...args)=>select(...args,true);
  const all=['',tr('الكل')];
  const centerName=state.professional?.find(r=>r.kind==='dimension' && r.code==='center' && !r.disabled)?.name || tr('مركز تكلفة');
  const centerOptions=f.centers.map(c=>[c.ref,c.name+' · '+c.ref]);
  const common=[
    quick('from',tr('من شهر'),f.from,state.history.map(r=>[r.month,monthName(r.month)])),
    quick('account',tr('الحساب'),f.account,[['',tr('جميع الحسابات')],...f.options]),
    f.categories.length?quick('category',tr('تصنيف الحساب'),f.category?.code || '',
      [all,...f.categories.map(row=>[row.code,row.name+' · '+row.code])]):'',
    centerOptions.length ? quick('center',centerName,f.filters.center || '',[all,...centerOptions]):'',
    dimensionControls(state,tr,quick,f.filters),
  ].join('');
  function multi(key,title,values,blank=false) {
    const current=f.extra[key] ?? [];
    const list=blank ? [['',tr('دون تحديد')],...values] : values;
    if (!list.length) return '';
    return '<details class="gl-multi" data-gl-multi="'+E(key)+'"><summary>'+E(title)+
      ' <span data-gl-count>'+E(current.length || '')+'</span></summary>'+
      '<input type="search" class="searchbox" data-gl-find aria-label="'+E(tr('بحث')+' · '+title)+'" placeholder="'+E(tr('بحث'))+'">'+
      '<div class="gl-checklist">'+list.map(([id,name,types])=>
        '<label'+(types?' data-gl-types="'+E(types.join(' '))+'"'+(f.partyType && !types.includes(f.partyType)?' hidden':''):'')+
        '><input type="checkbox" value="'+E(id)+'"'+(current.includes(id)?' checked':'')+'>'+E(name)+'</label>').join('')+
      '</div></details>';
  }
  const names=new Map();
  for (const [type,party] of f.partyChoices) {
    if (!names.has(party)) names.set(party,[]);
    names.get(party).push(type);
  }
  if (params.has('party') && !names.has(params.get('party'))) names.set(params.get('party'),[]);
  const additional=multi('account',tr('حسابات إضافية'),f.options)+
    multi('party',tr('الأطراف'),Array.from(names,([party,types])=>[party,party,types]))+
    (centerOptions.length ? multi('center',centerName,centerOptions,true) : '')+
    (f.projectChoices.length && (!f.projectRule || f.projects.length) ? multi('project',tr('المشروع'),f.projectChoices,true) : '')+
    f.dimensions.map(([rule])=>multi(dimensionKey(rule.code),rule.name,
      rule.options.map(o=>[o.code,o.name+' · '+o.code]),true)).join('');
  const date=(key,title,value)=>label(title,'<input required data-gl="'+key+'" type="date" min="'+E(f.start)+
    '" max="'+E(state.mode==='live' && ctx.today?ctx.today():'2099-12-31')+'" value="'+E(value)+'">');
  const text=(key,title,value)=>label(title,'<input data-gl="'+key+'" type="text" maxlength="80" value="'+E(value)+'">');
  const advanced=[
    date('glFrom',tr('من تاريخ'),f.first),date('glTo',tr('إلى تاريخ'),f.last),
    select('groupBy',tr('التجميع'),f.group,Object.entries(grouping(tr))),
    select('glCurrency',tr('عملة العرض'),f.currency,f.fx.currencies.map(code=>[code,code])),
    state.fx?.accounts?.length ? select('fxAccount',tr('حساب العملة'),f.wallet?.ref || '',
      [all,...state.fx.accounts.map(a=>[a.ref, [a.currency,a.fxName,a.ref].filter(Boolean).join(' · '),a.currency])]) : '',
    text('voucher',tr('رقم السند'),f.voucher),text('against',tr('رقم السند المقابل'),f.against),
    select('partyType',tr('نوع الطرف'),f.partyType,[all,...Object.entries(partyTypes(tr))]),
  ].join('');
  const flags=switches(tr).map(([key,name,inverse])=>
    '<label><input type="checkbox" data-gl-flag="'+key+'"'+(inverse?' data-invert':'')+
    (f.flags.has(key)!==!!inverse?' checked':'')+(key==='showOpening' && f.flags.has('noOpening')?' disabled':'')+'>'+E(name)+'</label>').join('');
  const button=(name,key,css='')=>'<button class="btn small '+css+'" type="button" data-action="acc-gl-'+key+'">'+E(name)+'</button>';
  const badges=[params.has('glFrom') || params.has('glTo') ? f.first+' – '+f.last:'',
    f.wallet?.ref,f.voucher,f.against?tr('السند المقابل')+' · '+f.against:'',f.partyType?partyTypes(tr)[f.partyType]:'',
    ...f.parties,...(f.extra.account || []).map(a=>f.accounts.get(a)?.label || a),
    ...Object.entries(f.extra).filter(([key])=>!['account','party'].includes(key)).flatMap(([key,list])=>{
      const name=key==='project'?tr('المشروع'):key==='center'?centerName:
        f.dimensions.find(([r])=>dimensionKey(r.code)===key)?.[0].name;
      return list.map(s=>(name || key)+' · '+(s || tr('دون تحديد')));
    }),
    ...switches(tr).filter(([key])=>f.flags.has(key)).map(([key,name,inverse])=>inverse?
      (key==='compact'?tr('عرض مختصر'):tr('تجاهل الأبعاد عند التجميع')):name),
  ].filter(Boolean);
  return '<section class="panel gl-filters" data-gl-base="'+E(f.fx.base)+'"><div class="gl-quick">'+common+'</div>'+
    '<details class="gl-options"'+(f.error?' open':'')+'><summary>'+E(tr('الفترة والتجميع وخيارات العرض'))+
    '</summary><div class="gl-quick">'+advanced+'</div><div class="gl-more">'+additional+'</div>'+
    '<div class="gl-flags">'+flags+'</div><div class="gl-footer">'+button(tr('تطبيق الفلاتر'),'apply','primary')+
    '<span class="caption" role="alert"></span></div></details>'+
    '<div class="gl-reset">'+button(tr('مسح الفلاتر'),'reset','ghost')+'</div></section>'+
    (badges.length?'<div class="gl-tags">'+badges.map(s=>'<span>'+E(s)+'</span>').join('')+'</div>':'');
}
