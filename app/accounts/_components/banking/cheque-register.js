import {baseCurrency,moneyScale} from '../../../../public/base-currency.js';
import {cashMovementKey} from '../../../../public/bank-fx.js';
import {clearanceKey,clearanceRows} from '../../../../public/bank-clearance.js';
import {bankField,bankMoney} from './review.js';
import {lineLabel} from './distribution.js';
import {chequeData,chequeReport} from './cheque-report.js';
import {preview} from './cheque-print.js';
import {printTemplates} from './cheque-templates.js';
import {invoiceCutoff} from '../parties/statements.js';

const page='cheque-register';
const states=tr=>({pending:tr('قيد المطابقة'),partial:tr('مطابقة جزئية'),cleared:tr('تمت المطابقة'),
  future:tr('مؤجل'),due:tr('مستحق الصرف'),invalid:tr('أخطاء التواريخ')});
const sources=tr=>({issue:tr('تسجيل شيك صادر'),payment:tr('سندات القبض والصرف'),journal:tr('القيود اليومية'),transfer:tr('تحويل داخلي')});
const baseLabel=ctx=>baseCurrency(ctx.state)==='SAR'?ctx.tr('المقابل بالريال'):ctx.tr('المقابل بالعملة الأساسية');
const invalid=tr=>tr('راجع فترة سجل الشيكات والفلاتر المحددة.');
const detail=({btn},ref)=>ref?btn(ref,'detail',ref,'small ghost'):'';
const status=(tr,r,day)=>{
  const labels=states(tr);
  return [labels[r.status],r.invalid?labels.invalid:r.left && r.chequeDate>day?labels.future:''].filter(Boolean).join(' · ');
};
const sourceLabel=(ctx,r)=>sources(ctx.tr)[r.source];
const paymentLabel=(tr,r)=>r.direction==='in'?tr('وارد'):tr('صادر');
const menu=tr=>({all:tr('كل الشيكات'),out:tr('الشيكات الصادرة'),in:tr('الشيكات الواردة'),
  available:tr('سندات الصرف المتاحة'),references:tr('مراجع مصرفية أخرى')});

function filters(ctx,report) {
  const {tr,E,params:p,state,link}=ctx;
  const {accounts,view,key}=report;
  const available=view==='available';
  const nav=Object.entries(menu(tr)).map(([id,label])=>link(page,label,{chView:id,
    ...(key?bankField(accounts.get(key)):{}),
  },'btn small '+(id===view?'primary':'ghost'))).join('');
  const select=(name,title,options,current=p.get(name),blank=true)=>'<label><span>'+E(title)+'</span><select name="'+name+'">'+
    (blank?'<option value="">'+E(tr('الكل'))+'</option>':'')+
    options.map(([value,label])=>'<option value="'+E(value)+'"'+(value===current?' selected':'')+'>'+E(label)+'</option>').join('')+
    '</select></label>';
  const input=(name,title,type='date')=>'<label><span>'+E(title)+'</span><input type="'+type+'" name="'+name+
    '" value="'+E(p.get(name) || '')+'" '+(type==='search'?'maxlength="160"':'')+'></label>';
  const fields=select('account',tr('حساب مصرفي'),Array.from(accounts,([id,a])=>[id,a.label]),key)+
    input('chTerm',tr('الرقم أو الطرف أو المرجع'),'search')+
    (available?'':select('chState',tr('الحالة'),Object.entries(states(tr)))+
      select('chBasis',tr('التصفية حسب'),[['due',tr('تاريخ الشيك')],['posting',tr('تاريخ الترحيل')],
        ['clearance',tr('تاريخ المطابقة')]],p.get('chBasis'),false))+
    input('chFrom',tr('من تاريخ'))+input('chTo',tr('إلى تاريخ'));
  const currencies=[...new Set([...accounts.values()].map(a=>a.currency))].sort();
  const more=select('chCurrency',tr('رمز العملة'),currencies.map(c=>[c,c]))+
    (available?'':select('chSource',tr('المصدر'),Object.entries(sources(tr)))+
    (state.banking.templates.length && view!=='references'?select('chTemplate',tr('اسم القالب'),printTemplates(state).map(t=>[t.ref,t.name])):'')+
    select('chOrder',tr('الترتيب'),[['new',tr('الأحدث أولًا')],['old',tr('الأقدم أولًا')],['due',tr('تاريخ الشيك')],
      ['number',tr('رقم الشيك')],['amount',baseLabel(ctx)]],p.get('chOrder'),false));
  return '<nav class="cq-tabs" aria-label="'+E(tr('سجل الشيكات'))+'">'+nav+'</nav>'+
    '<form id="acc-cheque-filters" class="cq-filters panel"><input type="hidden" name="chView" value="'+view+'">'+
    '<div class="cq-fields">'+fields+'</div><div class="cq-bottom"><details'+
    (['chSource','chCurrency','chTemplate','chOrder'].some(k=>p.get(k) && p.get(k)!=='new')?' open':'')+
    '><summary>'+E(tr('خيارات التصفية'))+'</summary><div class="cq-fields">'+more+'</div></details>'+
    '<div class="actions"><button class="btn primary" type="submit">'+E(tr('تطبيق الفلاتر'))+'</button>'+
    link(page,tr('مسح الفلاتر'),{chView:view},'btn small ghost')+'</div></div><div class="form-error" role="alert"></div></form>';
}

function exportRegister(ctx,{view,rows,eligible,day}) {
  const {tr,state,csv}=ctx;
  const scale=moneyScale(state);
  if (view==='available') return csv(page,[tr('المرجع'),tr('تاريخ الترحيل'),tr('الحساب'),tr('الطرف'),tr('الفاتورة'),
    tr('صافي الشيك'),tr('رمز العملة'),baseLabel(ctx)],eligible.map(r=>
    [r.ref,r.date,r.account.label,r.party,r.invoice,r.net/10**r.account.precision,r.account.currency,r.value/scale]));
  const heads=[tr('رقم الشيك'),tr('تاريخ الشيك'),tr('المستفيد من الشيك'),tr('الحساب'),
    tr('مرجع سند الصرف'),tr('الفاتورة'),tr('صافي الشيك'),baseLabel(ctx),tr('تاريخ المطابقة'),tr('مرجع المطابقة'),
    tr('ارتباط السند بالفاتورة'),tr('مرجع الدفعة المقدمة'),tr('المبلغ المطابق'),tr('المتبقي للمطابقة'),
    tr('تفاصيل المطابقة'),tr('رمز العملة'),tr('سعر الصرف'),tr('مرجع سعر الصرف'),tr('الاتجاه'),tr('الحالة'),
    tr('نوع المستند'),tr('المرجع'),tr('تاريخ الترحيل'),tr('تاريخ التسجيل'),tr('مرجع القالب'),tr('ملاحظات')];
  return csv(page,heads,rows.map(r=>{
    const unit=10**r.account.precision;
    return [r.chequeNo,r.chequeDate,r.payee || r.parties.join(' · '),r.account.label,r.direction==='out'?r.headerRef:'',
      r.invoices.join(' · '),r.net/unit,r.value/scale,r.clearedOn,r.matches.map(m=>m.ref).join(' · '),
      r.legs.some(l=>l.unlinked)?tr('فُك الارتباط'):r.invoices.length?tr('مرتبط'):'',r.advances.join(' · '),r.matched/unit,r.left/unit,
      r.legs.flatMap(l=>l.parts.map(m=>[l.paymentRef,m.ref,m.date,((m.allocatedAmount ?? l.net)/unit).toFixed(r.account.precision)]
        .join(' · '))).join(' / '),r.account.currency,r.paymentFxRate || '',r.paymentRateRef || '',
      paymentLabel(tr,r),status(tr,r,day),sourceLabel(ctx,r),r.headerRef,r.postingDate || r.date,r.date,r.templateRef || '',r.note || ''];
  }));
}

function availablePanel(ctx,report) {
  const {state,tr,table,E,panel,btn,M,link}=ctx;
  const {profiles,templates}=state.banking;
  const add=!profiles.length?link('bank-accounts',tr('ربط حساب مصرفي'),{},'btn small primary'):
    !templates.length?btn(tr('إضافة قالب'),'acc-banking-template','','small primary','plus'):
    link('payments',tr('سندات القبض والصرف'),{side:'ap'},'btn small');
  const body=table([tr('مرجع سند الصرف'),tr('الحساب'),tr('الطرف'),tr('الفاتورة'),tr('صافي الشيك'),baseLabel(ctx),''],
    report.eligible.map(r=>[detail(ctx,r.ref)+'<small>'+E(r.date)+'</small>',E(r.account.label),E(r.party),detail(ctx,r.invoice),
      bankMoney(ctx,r.account,r.net),M(r.value),templates.length?btn(tr('تسجيل شيك'),'acc-banking-issue',r.ref,'small primary'):'—']),
    {empty:tr('سجّل السداد بحساب مرتبط بالبنك.'),mobileLabels:true});
  return panel(tr('سندات الصرف المتاحة'),tr('مبلغ الشيك هو صافي سند الصرف بعد الاستقطاع. لا تتكرر حركة البنك.'),body,add);
}

function batchScope(ctx,r) {
  if (!r.key || !r.rows.length) return;
  const a=r.accounts.get(r.key);
  if (a.bank?.disabled || !ctx.state.events) return;
  const scope={...r.key.startsWith('fx:')?{fxAccount:r.key.slice(3)}:{cashAccount:r.key},
    currency:a.currency,precision:a.precision,from:ctx.state.start,to:r.day,basis:'posting',includeCleared:true,includeInvoices:true};
  const records=clearanceRows(ctx.state,scope);
  return {scope,records:new Map(records.map(row=>[clearanceKey(row),row]))};
}

function lineActions(ctx,l,group,batch,i) {
  const {btn,state,tr,E}=ctx;
  const closed=state.closedThrough || '';
  const future=state.mode==='live' && l.confirmed && l.chequeDate>ctx.today?.();
  const disabled=group.account.bank?.disabled;
  let control='';
  if (!l.clearance && l.matched<l.net && !disabled && !future) {
    control=l.fxAccount?l.source==='issue'?btn(tr('مطابقة'),'acc-banking-clear',l.ref,'small'):
      btn(tr('مطابقة'),'acc-fx-clear',l.paymentRef,'small'):
      btn(tr('مطابقة'),'acc-clear',cashMovementKey(l.cashAccount,l.paymentRef,l.lineNo),'small');
  }
  const row=batch?.records.get(clearanceKey({transactionRef:l.paymentRef,lineNo:l.lineNo}));
  if (row && !row.allocated && (!row.previousDate || row.previousDate>closed) && !future) {
    control='<input type="checkbox" data-br-date-select="'+i+'" value="'+E(JSON.stringify(row))+'" aria-label="'+
      E(lineLabel(tr,l.paymentRef,l.lineNo))+'">'+control;
    batch.count=(batch.count || 0)+1;
  }
  const money=n=>bankMoney(ctx,group.account,n);
  const history=l.parts.map(p=>'<div class="cq-part">'+detail(ctx,p.ref)+'<small>'+E(p.date)+'</small>'+
    (p.allocatedAmount?money(p.allocatedAmount):'')+
    (p.date>closed?btn(tr('إلغاء المطابقة'),'void',p.ref,'small danger'):'')+'</div>').join('');
  const unlink=l.unlinked?'<div>'+E(tr('فُك الارتباط'))+' '+detail(ctx,l.advance)+'</div>':
    l.advance?'<small>'+E(tr('دفعة مقدمة'))+'</small>':'';
  const line=group.legs.length>1?detail(ctx,l.paymentRef)+money(l.net):'';
  return '<div class="cq-leg">'+line+control+history+unlink+'</div>';
}

function list(ctx,report) {
  const {tr,E,btn,panel,state,table,link,M}=ctx;
  const batch=batchScope(ctx,report);
  const templates=new Map(state.banking.templates.map(t=>[t.ref,t]));
  const money=(r,n)=>bankMoney(ctx,r.account,n);
  let index=0;
  const rows=report.rows.map(r=>{
    const legs=r.legs.map(l=>lineActions(ctx,l,r,batch,index++)).join('');
    const printed=r.source==='issue'?btn(tr('طباعة'),'acc-banking-print',r.ref,'small'):
      r.confirmed && r.payee && r.chequeDate && templates.size?
        btn(tr('طباعة'),'acc-banking-reference',r.key,'small'):'';
    const canVoid=r.source==='issue' && !r.matched && r.date>(state.closedThrough || '');
    const more='<details class="cq-details"><summary>'+E(tr('التفاصيل'))+'</summary>'+
      (r.source==='issue'?detail(ctx,r.ref):'')+
      '<small>'+E([sourceLabel(ctx,r),r.date,r.mode,r.printTemplate?.name || templates.get(r.templateRef)?.name,r.paymentFxRate,r.note].filter(Boolean).join(' · '))+'</small>'+
      r.invoices.map(ref=>detail(ctx,ref)).join('')+
      link('bank-reconciliation',tr('التسوية البنكية'),{...bankField(r),bfView:'manual',bfTerm:r.headerRef},'btn small ghost')+
      (canVoid?btn(tr('إلغاء تسجيل الشيك'),'void',r.ref,'small danger'):'')+'</details>';
    return ['<bdi class="cq-number">'+E(r.chequeNo)+'</bdi><small>'+E(paymentLabel(tr,r))+'</small>',
      E(r.chequeDate || '—')+'<small>'+E(r.postingDate || r.date)+'</small>',
      E(r.payee || r.parties.join(' · ') || '—')+'<small>'+E(r.account.label)+'</small>',detail(ctx,r.headerRef),
      money(r,r.net)+(r.fxAccount?'<small>'+M(r.value)+' '+E(baseCurrency(state))+'</small>':''),
      '<span class="cq-status '+(r.invalid?'invalid':r.status)+'">'+E(status(tr,r,report.day))+'</span>'+
        (r.clearedOn?'<small>'+E(r.clearedOn)+'</small>':''),
      money(r,r.left)+(r.matched?'<small>'+E(tr('المبلغ المطابق'))+' '+money(r,r.matched)+'</small>':''),
      '<div class="cq-lines">'+legs+'</div>','<div class="cq-actions">'+printed+more+'</div>'];
  });
  const dates=batch?.count?btn(tr('تحديد الكل'),'acc-br-dates','all','small')+
    btn(tr('تحديث تواريخ المطابقة'),'acc-br-dates','','small primary'):'';
  const body=table([tr('رقم الشيك'),tr('تاريخ الشيك')+' / '+tr('تاريخ الترحيل'),tr('الطرف')+' / '+tr('الحساب'),
    tr('المرجع'),tr('صافي الشيك'),tr('الحالة'),tr('المتبقي للمطابقة'),tr('تفاصيل المطابقة'),''],rows,
    {empty:tr('لا توجد شيكات مطابقة للفلاتر.'),mobileLabels:true,compact:true});
  const message=report.view==='references'?tr('هذه مراجع لم تُحدّد طريقتها كشيك. لا تدخل في إجمالي الشيكات.'):
    !report.key?tr('اختر حسابًا واحدًا لتحديث تواريخ المطابقة دفعة واحدة.'):'';
  return panel(menu(tr)[report.view]+' · '+rows.length,message,
    batch?'<div data-br-dates="'+E(JSON.stringify(batch.scope))+'">'+body+'</div>':body,dates);
}

export function printReference(ctx,key) {
  const r=chequeData(ctx.state).rows.find(r=>r.key===key && r.confirmed && r.source!=='issue');
  const t=printTemplates(ctx.state,true).at(-1) || printTemplates(ctx.state).at(-1);
  if (r && t && r.payee && r.chequeDate)
    return preview(ctx,t,{...r,paymentNet:r.net,templateRef:t.ref});
}

export function renderCheques(ctx,exporting) {
  const {tr,state,link,btn,E,panel}=ctx;
  const params=ctx.params || new URLSearchParams();
  const month=state.month || ctx.month;
  const day=invoiceCutoff({state,month,today:ctx.today || (()=>'2099-12-31')});
  let report;
  try {
    report=chequeReport(state,params,day);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    const error=tr('تجاوز مجموع الأرصدة دقة الحساب.');
    return exporting?ctx.toast(error,true):panel(tr('سجل الشيكات'),error,'');
  }
  if (params.has('chInvalid') || report.key && !report.accounts.has(report.key))
    return exporting?ctx.toast(invalid(tr),true):panel(tr('سجل الشيكات'),invalid(tr),'',link(page,tr('مسح الفلاتر'),{},'btn small'));
  if (exporting) return exportRegister(ctx,report);
  const tools=link('payments',tr('سندات القبض والصرف'),{},'btn small primary')+
    btn(tr('إضافة طريقة شيك'),'acc-setup-payment_mode','cheque','small','plus')+
    link('bank-accounts',tr('حساب مصرفي'),{},'btn small')+
    link('cheque-templates',tr('قوالب طباعة الشيكات'),{},'btn small')+
    link('bank-reconciliation',tr('التسوية البنكية'),report.key?bankField(report.accounts.get(report.key)):{},'btn small');
  const totals=report.totals.map(t=>'<div class="gl-balances cq-totals">'+
    [[tr('وارد'),t.in],[tr('صادر'),t.out],[tr('المبلغ المطابق'),t.matched],[tr('المتبقي للمطابقة'),t.left]]
      .map(([label,n])=>'<div><span>'+E(label)+'</span><strong>'+bankMoney(ctx,t,n)+'</strong></div>').join('')+'</div>').join('');
  const main=report.view==='available'?'':totals+list(ctx,report);
  const eligible=report.view==='available' || report.view==='all' && (report.eligible.length || !report.rows.length) &&
    ![...params.keys()].some(k=>k.startsWith('ch') && k!=='chView');
  return '<div class="cq-register">'+filters({...ctx,params},report)+'<div class="actions cq-tools">'+tools+'</div>'+
    main+(eligible?availablePanel(ctx,report):'')+'</div>';
}
