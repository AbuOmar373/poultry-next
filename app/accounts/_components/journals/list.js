import {baseCurrency,currencyPrecision,currencyStep,moneyScale} from '../../../../public/base-currency.js';
import {dimensionControls} from '../ledger/custom-dimensions.js';
import {bookView} from '../ledger/books.js';
import {registerContent} from '../register-content.js';
import {journalColumns,journalRegister,journalStates,journalTypes,exportJournals} from './register.js';

const options = (E,entries,value)=>entries.map(([key,label])=>'<option value="'+E(key)+'"'+
  (key===value?' selected':'')+'>'+E(label)+'</option>').join('');

function filters(ctx,data) {
  const {tr,E,I,state,month,monthName,journals:s,btn} = ctx;
  const statuses = journalStates(tr), all = ['',tr('الكل')];
  const select = (key,title,value,choices,route=true)=>'<label><span>'+E(title)+'</span><select class="select-top" data-'+
    (route?'acc':'journal')+'-filter="'+E(key)+'">'+options(E,choices,value)+'</select></label>';
  const input = (key,title,type='search')=>'<label><span>'+E(title)+'</span><input type="'+type+'" data-journal-filter="'+
    key+'" value="'+E(s[key])+'" '+(type==='number'?'min="0" step="'+currencyStep(state)+'"':'maxlength="160"')+'></label>';
  const centers = state.setup.filter(e=>e.type==='cost_center').map(e=>[e.ref,e.name+' · '+e.ref]);
  const dimensions = dimensionControls(state,tr,select,data.custom.filters);
  const accounts = state.chartOfAccounts.filter(a=>!a.isGroup).map(a=>[a.code,a.code+' · '+a.name]);
  const currencies = [...new Set(data.all.flatMap(r=>r.lines.map(l=>l.currency)))];
  const extra = s.advanced ? '<div class="si-filters si-advanced">'+
    input('party',tr('الطرف'))+input('referenceNo',tr('رقم الشيك أو المرجع'))+input('start',tr('من تاريخ'),'date')+
    input('end',tr('إلى تاريخ'),'date')+select('currency',tr('العملة'),s.currency,[all,...currencies.map(c=>[c,c])],false)+
    input('min',tr('أقل مبلغ'),'number')+input('max',tr('أعلى مبلغ'),'number')+
    select('assignee',tr('المكلّف'),s.assignee,[all,...(state.salesAssignees ?? []).map(a=>[a.username,a.name])],false)+
    input('tag',tr('الوسوم'))+'</div>' : '';
  const quick = ['','draft','bank_cash','opening','depreciation','manual','reversed'];
  return '<div class="si-controls"><div class="si-filters"><label class="si-search"><span>'+E(tr('بحث'))+'</span>'+
    I('search')+'<input data-journal-filter="text" type="search" maxlength="160" value="'+E(s.text)+
    '" placeholder="'+E(tr('رقم القيد أو البيان أو الحساب'))+'"></label>'+
    select('voucherType',tr('نوع القيد'),s.voucherType,[all,...Object.entries(journalTypes(tr))],false)+
    select('period',tr('الفترة'),data.period,[['all',tr('جميع الفترات')],['month',monthName(month)],['year',tr('السنة المالية')]])+
    select('status',tr('الحالة'),data.status,[['',tr('جميع الحالات')],...Object.entries(statuses)])+
    select('account',tr('الحساب'),data.account,[['',tr('جميع الحسابات')],...accounts])+
    (centers.length ? select('center',tr('مركز التكلفة'),data.center,[all,...centers]) : '')+dimensions+
    btn(tr('فلاتر إضافية'),'acc-journals-more','','small'+(s.advanced?' primary':''),'settings')+
    btn(tr('مسح الفلاتر'),'acc-journals-clear','','small ghost')+'</div>'+extra+
    '<div class="si-quick">'+quick.map(k=>btn(k?statuses[k]:all[1],'acc-journals-filter',k,
      'small ghost'+(data.status===k?' chosen':''))).join('')+
    '<button class="btn small ghost" data-action="acc-journals-stars" aria-pressed="'+s.onlyStarred+'">'+
    (s.onlyStarred?'★':'☆')+' '+E(tr('المفضلة'))+'</button></div></div>';
}

function tools({tr,btn,link,journals:s,E}) {
  const menu = (title,actions)=>'<details class="si-menu" data-dash-menu><summary class="btn small">'+E(title)+
    '</summary><div>'+actions.join('')+'</div></details>';
  const views = {list:tr('عرض القائمة'),report:tr('عرض التقرير'),board:tr('عرض كانبان'),movements:tr('دفتر اليومية')};
  return (s.view==='movements'?'':btn(tr('قيد يومية جديد'),'acc-journal','','small primary','plus'))+
    btn(tr('إدخال سريع'),'acc-journals-quick','','small','journal')+
    menu(views[s.view],Object.entries(views).map(([key,label])=>btn(label,'acc-journals-view',key,'small')))+
    btn(tr('تحديث'),'acc-journals-refresh','','small','refresh')+
    menu(tr('الخيارات'),[btn(tr('تصدير التقرير'),'acc-export','','small','download'),
      btn(tr('طباعة'),'acc-print','','small'),btn(tr('إعدادات القائمة'),'acc-journals-settings','','small','settings'),
      btn(tr('التكرار والقيود بين الشركات'),'acc-journals-automation','','small','calendar'),
      link('journal-templates',tr('قوالب القيود'),{},'btn small'),link('general-ledger',tr('دفتر الأستاذ العام'),{},'btn small'),
      link('voucher-wise-balance',tr('توازن القيود حسب المستند'),{},'btn small'),
      link('opening-balances',tr('الأرصدة الافتتاحية'),{},'btn small'),
      link('asset-depreciation-ledger',tr('دفتر إهلاك الأصول'),{},'btn small'),
      link('deferred-accounting',tr('الإيرادات المؤجلة والمصروفات المقدمة'),{},'btn small'),
      link('exchange-rate-revaluation',tr('إعادة تقييم العملات'),{},'btn small'),
      link('invoice-notes',tr('الإشعارات الدائنة والمدينة'),{},'btn small'),
      link('tax-withholding',tr('الاستقطاع وتوريده'),{},'btn small'),
      link('payment-order',tr('أوامر الدفع'),{},'btn small'),
      link('payments',tr('تدوينات المدفوعات'),{},'btn small')]);
}

function value({E,tr,btn,M},r,key) {
  const open = r.kind==='draft'?'acc-journals-draft':'acc-journals-open';
  if (key==='ref') return btn(r.sourceRef,r.event && r.kind==='posted'?'detail':open,r.ref,'small ghost si-ref');
  if (key==='party') return '<button class="si-customer" data-action="'+open+'" data-value="'+E(r.ref)+'">'+E(r.title)+'</button>'+
    (r.tags?'<small class="si-tag">'+E(r.tags)+'</small>':'')+(r.badge==='posted'?'':'<small class="si-tag">'+E(r.status)+'</small>');
  if (key==='type' || key==='status') {
    const type = key==='type';
    return '<button class="si-status" data-status="'+(type?'voucher':r.badge)+'" data-action="acc-journals-'+
      (type?'type':'filter')+'" data-value="'+E(type?r.voucherType:r.badge)+'">'+E(r[key])+'</button>';
  }
  if (['debit','credit','difference'].includes(key)) return M(r[key]);
  if (key==='lineCount') return E(r.lineCount);
  return E(r[key] || '—');
}

function rowActions({tr,E,I},r) {
  const icon = (label,name,id)=>'<button type="button" class="btn small ghost si-icon" data-action="'+name+'" data-value="'+
    E(r.ref)+'" title="'+E(label)+'" aria-label="'+E(label)+'">'+I(id)+'</button>';
  if (r.kind==='draft') return icon(tr('اعتماد'),'acc-journals-submit','check')+
    icon(tr('حذف المسودة'),'acc-journals-delete','trash');
  if (r.kind==='cancelled') return r.canCopy && !r.successor ? icon(tr('تعديل بعد الإلغاء'),'acc-journals-amend','edit'):'';
  return (r.canReverse ? icon(tr('عكس القيد'),'acc-reverse','back'):'')+
    (r.canCopy?icon(tr('تكرار'),'acc-journals-copy','copy'):'')+icon(tr('طباعة'),'acc-journals-print','sale');
}

function batch({tr,E,btn},rows) {
  if (!rows.length) return '';
  const actions = [];
  const drafts = rows.every(r=>r.kind==='draft');
  const manual = rows.every(r=>r.manual && r.kind!=='cancelled');
  if (drafts) {
    if (rows.length<=50 && rows.reduce((sum,r)=>sum+r.lines.length,0)<=1000)
      actions.push(btn(tr('اعتماد المسودات'),'acc-journals-submit','','small primary','check'));
    else actions.push('<span>'+E(tr('حد الاعتماد 50 مسودة و1000 بند، وحد الحذف 50 مسودة.'))+'</span>');
    if (rows.length<=50) actions.push(btn(tr('حذف المسودة'),'acc-journals-delete','','small danger'));
  }
  if (manual && rows.length>100) actions.push('<span>'+E(tr('حد الإلغاء والتكليف والوسوم 100 قيد في العملية الواحدة.'))+'</span>');
  if (rows.length<=100 && rows.every(r=>r.canCancel)) actions.push(btn(tr('إلغاء القيد'),'acc-journals-cancel','','small danger'));
  if (manual && rows.length<=100) actions.push(btn(tr('تكليف'),'acc-journals-assign','','small','user'),
    btn(tr('إضافة وسوم'),'acc-journals-tag','','small'));
  actions.push(btn(tr('طباعة'),'acc-journals-print','','small'),btn(tr('نسخ المراجع'),'acc-journals-refs','','small'),
    btn(tr('تصدير التقرير'),'acc-export','','small','download'),btn(tr('إلغاء التحديد'),'acc-journals-none','','small ghost'));
  return '<div class="si-batch actions"><strong>'+E(tr('المحدد'))+' · '+rows.length+'</strong>'+actions.join('')+'</div>';
}

export function journalResults(ctx,data) {
  const {state,tr,E,btn,F,metrics,journals:s,empty} = ctx;
  const {count,debit,credit,drafts} = data.totals;
  const labels = journalColumns(tr);
  const card = (title,amount,icon)=>[title,F(amount/moneyScale(state),currencyPrecision(state)),baseCurrency(state),icon];
  const summary = metrics([[tr('القيود المعتمدة'),F(count),'','journal'],card(tr('مدين'),debit,'wallet'),
    card(tr('دائن'),credit,'cash'),[tr('المسودات'),F(drafts),'','edit']]);
  const top = '<div class="si-sortbar"><strong>'+data.visible.length+' '+E(tr('من'))+' '+data.rows.length+'</strong>'+
    '<select class="select-top" data-journal-filter="sort" aria-label="'+E(tr('ترتيب حسب'))+'">'+options(E,Object.entries(labels),s.sort)+'</select>'+
    btn(s.desc?tr('تنازلي'):tr('تصاعدي'),'acc-journals-direction','','small ghost',s.desc?'sortDown':'sortUp')+
    '<select class="select-top" data-journal-filter="size" aria-label="'+E(tr('حجم الصفحة'))+'">'+
    options(E,['20','100','500','2500'].map(n=>[n,n]),String(s.size))+'</select></div>';
  const content = data.rows.length ? registerContent(ctx,data,{s,scope:'journal',prefix:'journals',labels,
    sort:labels,states:journalStates(tr),value,rowActions,total:'debit'}) :
    empty(tr('لا توجد قيود مطابقة'),tr('غيّر الفلاتر أو أضف قيدًا.'));
  return summary+'<section class="panel si-panel">'+top+batch(ctx,data.selected)+content+
    (data.visible.length<data.rows.length?'<div class="si-load">'+btn(tr('تحميل المزيد'),'acc-journals-load','','small')+'</div>':'')+
    '<p class="caption si-foot">'+E(data.scoped?tr('تعرض القائمة والتصدير السطور المطابقة فقط. افتح القيد لمراجعة جميع بنوده.'):
      tr('تشمل المجاميع الحركات المرحلة فقط، بما فيها القيود العكسية.'))+'</p></section>';
}

export function journalList(ctx,exporting=false) {
  const {state,month,monthName,journals:s,header,tr} = ctx;
  const company = state.professional?.find(d=>d.kind==='company')?.name || state.name;
  const title = ()=>header(tr('القيود اليومية'),[company,monthName(month),baseCurrency(state)].join(' · '),tools(ctx));
  if (s.view==='movements') {
    const params = new URLSearchParams(ctx.params);
    if (!['month','all'].includes(params.get('period'))) params.set('period','all');
    if (params.get('status')!=='manual') params.delete('status');
    const book = bookView({...ctx,params},exporting);
    return exporting ? book : '<div class="si-desk je-desk">'+title()+book+'</div>';
  }
  const data = journalRegister(ctx);
  if (exporting) return exportJournals(ctx,data);
  return '<div class="si-desk je-desk">'+title()+'<section class="panel si-filter-panel">'+filters(ctx,data)+
    '</section><div class="si-results">'+journalResults(ctx,data)+'</div></div>';
}
