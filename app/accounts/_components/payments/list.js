import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { registerContent } from '../register-content.js';
import { partyView, partyExport, paymentPartyLabels } from '../parties/statements.js';
import { paymentTypes, paymentStates, paymentColumns, paymentRegister, exportPayments } from './register.js';

const options = (E,entries,value) => entries.map(([k,v])=>'<option value="'+E(k)+'"'+
  (k===value?' selected':'')+'>'+E(v)+'</option>').join('');

function filters(ctx,report) {
  const {E,I,tr,btn,state,payments:s,monthName,month} = ctx;
  const states = paymentStates(tr), types = paymentTypes(tr);
  const select = (key,title,choices,current=s[key],route=false)=>'<label><span>'+E(title)+'</span>'+
    '<select class="select-top" data-'+(route?'acc':'payment')+'-filter="'+key+'">'+options(E,choices,current)+'</select></label>';
  const field = (key,title,type='search')=>'<label><span>'+E(title)+'</span><input type="'+type+
    '" data-payment-filter="'+key+'" value="'+E(s[key])+'" '+(type==='number'?'step="0.001" min="0"':'maxlength="160"')+'></label>';
  const all = ['',tr('الكل')];
  const currencies = [...new Set(report.all.map(r=>r.currency))];
  const advanced = s.advanced ? '<div class="si-filters si-advanced">'+
    field('referenceNo',tr('رقم الشيك أو المرجع'))+field('invoice',tr('مرجع الفاتورة'))+
    field('start',tr('من تاريخ'),'date')+field('end',tr('إلى تاريخ'),'date')+
    field('account',tr('الحساب'))+select('mode',tr('طريقة الدفع'),[all,...(state.setup ?? []).filter(r=>r.type==='payment_mode').map(r=>[r.ref,r.name])])+
    select('currency',tr('عملة السداد'),[all,...currencies.map(c=>[c,c])])+field('min',tr('أقل مبلغ'),'number')+
    field('max',tr('أعلى مبلغ'),'number')+select('assignee',tr('المكلّف'),[all,...(state.salesAssignees ?? []).map(a=>[a.username,a.name])])+
    field('tag',tr('الوسوم'))+'</div>' : '';
  const quick = (filter,key,text)=>btn(text,'acc-payments-'+filter,key,'small ghost'+(report[filter]===key?' chosen':''));
  return '<div class="si-controls"><div class="si-filters"><label class="si-search"><span>'+E(tr('بحث'))+'</span>'+I('search')+
    '<input type="search" data-payment-filter="text" maxlength="160" value="'+E(s.text)+'" placeholder="'+
    E(tr('السند أو الطرف أو الفاتورة'))+'"></label>'+
    select('side',tr('نوع الدفع'),[all,...Object.entries(types)],report.side,true)+
    select('partyType',tr('نوع الطرف'),[all,...Object.entries(paymentPartyLabels(tr))],report.partyType,true)+
    select('party',tr('الطرف'),[['',tr('جميع الأطراف')],...[...report.names].sort((a,b)=>a[1].localeCompare(b[1]))],report.party,true)+
    select('period',tr('الفترة'),[['all',tr('من البداية حتى {date}',{date:report.cutoff})],
      ['month',monthName(month)],['year',tr('السنة المالية')]],report.period,true)+
    select('status',tr('الحالة'),[['',tr('جميع الحالات')],...Object.entries(states)],report.status,true)+
    btn(tr('فلاتر إضافية'),'acc-payments-more','','small'+(s.advanced?' primary':''),'settings')+
    btn(tr('مسح الفلاتر'),'acc-payments-clear','','small ghost')+'</div>'+advanced+
    '<div class="si-quick">'+btn(tr('الكل'),'acc-payments-all','','small ghost'+(!report.side&&!report.status?' chosen':''))+
    quick('status','draft',tr('المسودات'))+Object.entries(types).map(([id,label])=>quick('side',id,label)).join('')+
    quick('status','unallocated',states.unallocated)+quick('status','uncleared',states.uncleared)+
    '<button class="btn small ghost" data-action="acc-payments-stars" aria-pressed="'+s.onlyStarred+'">'+
    (s.onlyStarred?'★':'☆')+' '+E(tr('المفضلة'))+'</button></div></div>';
}

function tools({btn,tr,E,link,payments:s,eventBtn}) {
  const menu = (title,children)=>'<details class="si-menu" data-dash-menu><summary class="btn small">'+
    E(title)+'</summary><div>'+children.join('')+'</div></details>';
  const views = {list:tr('عرض القائمة'),report:tr('عرض التقرير'),board:tr('عرض كانبان'),movements:tr('حركة البنك والصندوق')};
  return btn(tr('إضافة سند'),'acc-payments-new','','primary small','plus')+
    menu(tr('إدخال سريع'),[eventBtn('receive',tr('قبض'),'small'),eventBtn('pay',tr('سداد'),'small'),
      btn(tr('تحويل داخلي'),'acc-payments-transfer','','small'),
      btn(tr('دفعة مقدمة'),'acc-collections-advance','','small')])+
    menu(views[s.view],[...Object.entries(views).map(([key,t])=>btn(t,'acc-payments-view',key,'small')),
      link('dashboard',tr('لوحة القيادة'),{},'btn small')])+
    btn(tr('تحديث'),'acc-payments-refresh','','small','refresh')+
    menu(tr('الخيارات'),[btn(tr('تصدير التقرير'),'acc-export','','small','download'),btn(tr('طباعة'),'acc-print','','small'),
      btn(tr('إعدادات القائمة'),'acc-payments-settings','','small','settings'),
      link('payment-reconciliation',tr('الدفعات المقدمة والمطابقة'),{},'btn small'),
      link('unreconcile-payment',tr('فك ارتباط السندات'),{},'btn small'),
      link('bank-reconciliation',tr('التسوية البنكية'),{},'btn small'),
      link('cheque-register',tr('سجل الشيكات'),{},'btn small'),
      link('payment-modes',tr('طرق الدفع'),{},'btn small')]);
}

export const paymentAmount = ({F,E},r) => r.amount==null?'—':'<bdi dir="ltr" class="num">'+E(F(r.amount/10**r.digits,r.digits)+' '+r.currency)+'</bdi>';

function value(ctx,r,key) {
  const {btn,E,M,state} = ctx;
  const open = r.kind==='draft'?'acc-payments-draft':'acc-payments-open';
  switch (key) {
    case 'party': return '<button class="si-customer" data-action="'+open+'" data-value="'+E(r.ref)+'">'+E(r.party)+
      '</button>'+(r.tags?'<small class="si-tag">'+E(r.tags)+'</small>':'');
    case 'ref': return btn(r.ref,r.kind==='posted'?'detail':open,r.ref,'small ghost si-ref');
    case 'status': return '<button class="si-status" data-status="'+r.status+'" data-action="acc-payments-status" data-value="'+r.status+
      '">'+E(r.statusText)+'</button>'+(r.clearanceKey==='partial'?'<small class="si-tag">'+E(r.clearance)+'</small>':'');
    case 'amount': return paymentAmount(ctx,r)+(r.net!=null && (r.currency!==baseCurrency(state) || r.tax)?
      '<small class="si-tag" dir="ltr">'+M(r.net)+' '+E(baseCurrency(state))+'</small>':'');
    case 'net': case 'tax': case 'unallocated': case 'discount': return r.kind==='posted'?M(r[key])+' '+E(baseCurrency(state)):'—';
    default: return E(r[key] || '—');
  }
}

function rowActions({tr,E,I},r) {
  const action = (label,name,icon)=>'<button type="button" class="btn small ghost si-icon" data-action="acc-payments-'+name+
    '" data-value="'+E(r.ref)+'" title="'+E(label)+'" aria-label="'+E(label)+'">'+I(icon)+'</button>';
  if (r.kind==='draft') return action(tr('اعتماد'),'submit','check')+action(tr('حذف المسودة'),'delete','trash');
  if (r.kind==='cancelled') return r.canCopy && !r.successor ? action(tr('تعديل بعد الإلغاء'),'amend','edit'):'';
  return action(tr('طباعة'),'print','sale')+(r.canCopy?action(tr('تكرار'),'copy','copy'):'');
}

function batch({tr,btn,E},rows) {
  if (!rows.length) return '';
  const result = [];
  if (rows.every(r=>r.kind==='draft')) result.push(btn(tr('اعتماد'),'acc-payments-submit','','small primary','check'),
    btn(tr('حذف المسودة'),'acc-payments-delete','','small danger'));
  if (rows.every(r=>r.canCancel)) result.push(btn(tr('إلغاء السند'),'acc-payments-cancel','','small danger'));
  if (rows.every(r=>r.kind!=='cancelled')) result.push(btn(tr('تكليف'),'acc-payments-assign','','small','user'),
    btn(tr('إضافة وسوم'),'acc-payments-tag','','small'));
  result.push(btn(tr('طباعة'),'acc-payments-print','','small'),btn(tr('نسخ المراجع'),'acc-payments-refs','','small'),
    btn(tr('تصدير التقرير'),'acc-export','','small','download'),btn(tr('إلغاء التحديد'),'acc-payments-none','','small ghost'));
  return '<div class="si-batch actions"><strong>'+E(tr('المحدد'))+' · '+rows.length+'</strong>'+result.join('')+'</div>';
}

export function paymentResults(ctx,report) {
  const {payments:s,tr,E,F,metrics,state,btn,empty} = ctx;
  const labels = paymentColumns(tr);
  const card = (title,key,icon)=>[title,F(report.totals[key]/moneyScale(state),currencyPrecision(state)),baseCurrency(state),icon];
  const summary = metrics([card(tr('المقبوضات'),'ar','wallet'),card(tr('المدفوعات'),'ap','cash'),
    card(tr('تحويل داخلي'),'transfer','journal'),card(tr('غير مخصص'),'unallocated','chart')]);
  const top = '<div class="si-sortbar"><strong>'+report.visible.length+' '+E(tr('من'))+' '+report.rows.length+'</strong>'+
    '<select class="select-top" data-payment-filter="sort" aria-label="'+E(tr('ترتيب حسب'))+'">'+options(E,Object.entries(labels),s.sort)+'</select>'+
    btn(s.desc?tr('تنازلي'):tr('تصاعدي'),'acc-payments-direction','','small ghost',s.desc?'sortDown':'sortUp')+
    '<select class="select-top" data-payment-filter="size" aria-label="'+E(tr('حجم الصفحة'))+'">'+
    options(E,['20','100','500','2500'].map(n=>[n,n]),String(s.size))+'</select></div>';
  const content = !report.rows.length ? empty(tr('لا توجد سندات مطابقة'),tr('غيّر الفلاتر أو أضف سندًا.')) :
    registerContent(ctx,report,{s,scope:'payment',prefix:'payments',labels,sort:labels,states:paymentStates(tr),value,rowActions,total:'amount'});
  return summary+'<section class="panel si-panel">'+top+batch(ctx,report.selected)+content+
    (report.visible.length<report.rows.length?'<div class="si-load">'+btn(tr('تحميل المزيد'),'acc-payments-load','','small')+'</div>':'')+
    '<p class="caption si-foot">'+E(tr('تشمل الإجماليات السندات المعتمدة فقط. يظهر التحويل الداخلي منفصلًا عن القبض والدفع.'))+'</p></section>';
}

export function paymentList(ctx,exporting=false) {
  const {header,tr,state,month,monthName} = ctx;
  const company = state.professional?.find(r=>r.kind==='company')?.name || state.name;
  const title = ()=>header(tr('تدوينات المدفوعات'),[company,monthName(month),baseCurrency(state)].join(' · '),tools(ctx));
  if (ctx.payments.view==='movements') {
    // Retain the existing per-leg report and its FX / withholding export.
    const params = new URLSearchParams(ctx.params);
    if (params.get('side')==='transfer') params.delete('side');
    if (!params.has('period')) params.set('period','all');
    const report = {...ctx,params};
    if (exporting) return partyExport(report);
    return '<div class="si-desk pe-desk">'+title()+partyView(report)+'</div>';
  }
  const data = paymentRegister(ctx);
  if (exporting) return exportPayments(ctx,data);
  return '<div class="si-desk pe-desk">'+title()+
    '<section class="panel si-filter-panel">'+filters(ctx,data)+'</section><div class="si-results">'+paymentResults(ctx,data)+'</div></div>';
}
