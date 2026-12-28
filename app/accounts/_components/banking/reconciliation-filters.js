import {bankField,reviewLabels,statusLabels} from './review.js';
import {reconciliationViews} from '../../../../public/bank-filters.js';

export function reconciliationFilters(ctx,f) {
  const {tr,E,link,params:p,state,view}=ctx;
  const {selected:c,from,to}=f;
  const titles={...reviewLabels(tr),match:tr('التسوية'),manual:tr('مطابقة الدفتر'),dates:tr('تواريخ المطابقة'),
    reconciliation:tr('كشف التسوية'),summary:tr('ملخص المطابقة'),invalid:tr('أخطاء التواريخ')};
  const period={...bankField(c),bfFrom:from,bfTo:to};
  const nav='<nav class="bf-nav" aria-label="'+E(tr('التسوية البنكية'))+'">'+reconciliationViews.map(v=>
    link(view,titles[v],{...period,bfView:v},'btn small '+(v===f.view?'primary':'ghost'))).join('')+'</nav>';
  const field=(label,html)=>'<label class="gl-field"><span>'+E(label)+'</span>'+html+'</label>';
  const option=(key,value,selected)=>'<option value="'+E(key)+'"'+(selected===key?' selected':'')+'>'+E(value)+'</option>';
  function select(key,title,items,blank=tr('الكل')) {
    return field(title,'<select name="'+key+'">'+(blank?option('',blank,p.get(key)):'')+
      items.map(([id,title])=>option(id,title,p.get(key))).join('')+'</select>');
  }
  const check=(name,title,value='1')=>'<label class="checkbox-row"><input type="checkbox" name="'+name+'" value="'+value+
    '"'+(p.get(name)===value?' checked':'')+'> '+E(title)+'</label>';
  const input=(key,title,type='search',v=p.get(key) || '',attrs='')=>field(title,'<input name="'+key+'" type="'+type+
    '" value="'+E(v)+'" '+attrs+'>');
  const account=field(tr('حساب مصرفي'),' <select name="bankAccount" data-acc-filter="account" required>'+
    f.local.map(a=>option(a.key,a.label.split(' · ').slice(1).join(' · ')+(a.disabled?' · '+tr('معطّل'):''),c.key)).join('')+'</select>');
  const date=(name,label,value)=>input(name,label,'date',value,'required min="'+E(state.start)+'"'+
    (state.mode==='live'?' max="'+E(ctx.today())+'"':''));
  const dates=date('bfFrom',tr('من تاريخ'),from)+date('bfTo',tr('إلى تاريخ'),to);
  const match=f.view==='match',rows=match || f.view==='transactions',manual=f.view==='manual';
  const report=['summary','reconciliation','invalid'].includes(f.view);
  const clearing=f.view==='dates';
  const books=state.setup.filter(r=>r.type==='finance_book');
  let extra='';
  if (rows || report || f.view==='history' || manual || clearing)
    extra+=input('bfTerm',tr('بحث'),'search',p.get('bfTerm') || '','maxlength="160"');
  if (rows || report || manual || f.view==='history') {
    extra+=select('bfKind',tr('نوع الحركة'),[['receipt',tr('قبض')],['payment',tr('دفع')]])+
      select('bfOrder',tr('ترتيب'),[['desc',tr('الأحدث أولًا')],['asc',tr('الأقدم أولًا')],['large',tr('الأعلى مبلغًا')],['small',tr('الأقل مبلغًا')]],'')+
      input('bfMin',tr('أقل مبلغ'),'number',p.get('bfMin') || '','min="0" step="0.001"')+
      input('bfMax',tr('أعلى مبلغ'),'number',p.get('bfMax') || '','min="0" step="0.001"');
  }
  if (rows || ['reconciliation','summary'].includes(f.view))
    extra+=select('bfState',tr('الحالة'),Object.entries(statusLabels(tr)).filter(([k])=>!match || k==='open' || k==='partial'));
  if (rows) extra+=select('bfSource',tr('المصدر'),[['local',tr('كشف البنك المحلي')],['sync',tr('مزامنة الحركات')]]);
  if (report && books.length && !c.fxAccount) extra+=select('brBook',tr('دفتر مالي'),[['shared',tr('بدون دفتر مالي')],
    ...books.map(b=>[b.ref,b.name])]);
  if (match) extra+=select('bfType',tr('نوع السند'),[['payment',tr('سندات القبض والصرف')],['journal',tr('القيود اليومية')],
    ['cheque',tr('الشيكات')],['transfer',tr('تحويل داخلي')],['sale',tr('فاتورة مبيعات')],['purchase',tr('فاتورة شراء')],['other',tr('أخرى')]])+
    input('bfVoucher',tr('البحث في السندات'))+
    select('bfSort',tr('ترتيب السندات'),[['rank',tr('الأولوية')],['date',tr('التاريخ')],['amount',tr('المبلغ')]],'')+
    check('bfExact',tr('تطابق المبلغ فقط'))+check('brParty',tr('مطابقة الطرف فقط'));
  let switches='';
  if (clearing) switches+=check('brCleared',tr('تضمين الحركات المطابقة'));
  if ((clearing || f.view==='reconciliation') && !c.fxAccount)
    switches+=check('brInvoices',tr('تضمين المبيعات النقدية الفورية'));
  if (match || clearing || f.view==='summary') switches+=check('brBasis',tr('تصفية بتاريخ المرجع'),'reference')+
    '<div class="br-reference">'+input('brFrom',tr('من تاريخ المرجع'),'date',p.get('brFrom') || from)+
    input('brTo',tr('إلى تاريخ المرجع'),'date',p.get('brTo') || to)+'</div>';
  const more=extra?'<details'+([...p.keys()].some(k=>extra.includes('name="'+k+'"'))?' open':'')+
    '><summary>'+E(tr('خيارات التصفية'))+'</summary><div class="bf-fields">'+extra+'</div></details>':'';
  return nav+'<form class="bf-filters br-filters" id="acc-br-filters">'+
    '<input type="hidden" name="bfView" value="'+f.view+'">'+
    '<div class="br-main">'+account+dates+'<button type="submit" class="btn primary">'+
    E(match?tr('جلب الحركات غير المطابقة'):tr('تطبيق الفلاتر'))+'</button></div>'+
    '<div class="bf-footer"><div class="actions">'+switches+more+'</div>'+
      link(view,tr('مسح الفلاتر'),{...bankField(c),bfView:f.view},'btn small ghost')+'</div>'+
    '<div class="form-error" role="alert"></div></form>';
}
