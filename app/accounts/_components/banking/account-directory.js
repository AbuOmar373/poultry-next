import {matchesSearch} from '../../../../public/search-text.js';
import {ledgerDate} from '../../../../public/ledger-filters.js';
import {invoiceCutoff} from '../parties/statements.js';
import {bankField,bankMoney,sourceKey,balanceDialog} from './review.js';
import {localAccounts} from './local-statement.js';
import {bankMovements} from '../../../../public/bank-fx.js';
import {openAccountEditor,editorPayload,captureEditor} from './account-editor.js';
import {openBankImport,importPayload,downloadTemplate} from './account-import.js';
import {bookView} from '../ledger/books.js';

const page='bank-accounts';
const labels=tr=>({company:tr('حساب الشركة'),customer:tr('العميل'),supplier:tr('المورد'),employee:tr('الموظف')});
const ownerType=row=>row.isCompanyAccount?'company':row.partyType;
const masked=tail=>tail?'•••• '+tail:'—';
const titleOf=row=>row.accountName+' - '+row.bank;
const ownerName=(state,row)=>row.isCompanyAccount?state.name:state.invoices.find(r=>r.partyKey===row.partyKey)?.party || row.party;
const number=({state},row)=>row.fxAccount || row.cashAccount || ownerName(state,row);
const filters=['baTerm','baOwner','baStatus','baBank','baOrder'];
const formValues=params=>Object.fromEntries(filters.filter(k=>params.has(k)).map(k=>[k,params.get(k)]));
const actions=tr=>({default:tr('تعيين كافتراضي'),enable:tr('تفعيل'),disable:tr('تعطيل'),
  delete:tr('حذف الحساب المصرفي'),unlink:tr('فصل الربط الخارجي'),link:tr('إعادة الربط')});

export function accountRows(ctx) {
  const {state,params:p}=ctx;
  const owner=p.get('baOwner'),bank=p.get('baBank'),status=p.get('baStatus');
  const rows=(state.bankDirectory?.accounts || []).filter(r=>
    (!owner || owner===ownerType(r) || owner==='parties' && !r.isCompanyAccount) && (!bank || bank===r.bank) &&
    (!status || {active:!r.disabled,disabled:r.disabled,default:r.isDefault,linked:r.linked,card:r.isCreditCard}[status]) &&
    matchesSearch(p.get('baTerm'),r.ref,r.accountName,r.bank,r.accountType,r.subtype,r.swift,r.branchCode,r.currency,
      ownerName(state,r),number(ctx,r),r.accountTail,r.ibanTail));
  const sort=p.get('baOrder');
  return rows.sort((a,b)=>(sort==='name'?a.accountName.localeCompare(b.accountName):
    sort==='bank'?a.bank.localeCompare(b.bank):sort==='recent'?0:Number(b.isDefault)-Number(a.isDefault)) ||
    b.date.localeCompare(a.date) || a.ref.localeCompare(b.ref));
}

function filterPanel(ctx) {
  const {tr,E,params:p,link,state}=ctx;
  const select=(key,label,options)=>'<label class="gl-field"><span>'+E(label)+'</span><select name="'+key+'">'+
    options.map(([id,text])=>'<option value="'+E(id)+'"'+(p.get(key)===id?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  const all=['',tr('الكل')];
  const banks=[...new Set(state.bankDirectory.accounts.map(a=>a.bank))].sort();
  return '<form class="ba-filters" id="acc-ba-filters">'+
    '<label class="gl-field"><span>'+E(tr('بحث'))+'</span><input type="search" maxlength="160" name="baTerm" value="'+E(p.get('baTerm') || '')+
    '" placeholder="'+E(tr('الاسم أو المرجع أو رمز الفرع'))+'"></label>'+
    select('baOwner',tr('صاحب الحساب'),[all,['parties',tr('حسابات الأطراف')],...Object.entries(labels(tr))])+
    select('baBank',tr('اسم البنك'),[all,...banks.map(s=>[s,s])])+
    select('baStatus',tr('الحالة'),[all,['active',tr('نشط')],['disabled',tr('معطّل')],['default',tr('الحساب الافتراضي')],
      ['linked',tr('مرتبط')],['card',tr('بطاقة ائتمان')]])+
    select('baOrder',tr('الترتيب'),[['',tr('الافتراضي أولًا')],['recent',tr('الأحدث أولًا')],['name',tr('اسم الحساب')],['bank',tr('اسم البنك')]])+
    '<div class="actions"><button type="submit" class="btn small primary">'+E(tr('تطبيق الفلاتر'))+'</button>'+
    link(page,tr('مسح الفلاتر'),{},'btn small ghost')+'</div></form>';
}
const badges=({tr,pill},a)=>[
  a.disabled?pill(tr('معطّل'),'closed'):pill(tr('نشط'),'active'),
  a.isDefault?pill(tr('الحساب الافتراضي'),'active'):'',
  a.isCreditCard?pill(tr('بطاقة ائتمان'),'neutral'):'',
  a.linked?pill(tr('مرتبط'),'active'):'',
].join(' ');

function summary(ctx,rows) {
  const {tr,E,link}=ctx;
  return '<div class="ba-summary">'+[
    [tr('الحسابات'),rows.length,{}],[tr('حساب الشركة'),rows.filter(a=>a.isCompanyAccount).length,{baOwner:'company'}],
    [tr('حسابات الأطراف'),rows.filter(a=>!a.isCompanyAccount).length,{baOwner:'parties'}],
    [tr('الربط البنكي'),rows.filter(a=>a.linked).length,{baStatus:'linked'}],
    [tr('معطّل'),rows.filter(a=>a.disabled).length,{baStatus:'disabled'}],
  ].map(([label,n,fields])=>'<div>'+link(page,label,fields)+'<strong>'+E(n)+'</strong></div>').join('')+'</div>';
}

function exportRows(ctx,rows) {
  const {tr,csv}=ctx,types=labels(tr);
  return csv(page,[tr('المرجع'),tr('تاريخ التسجيل'),tr('اسم الحساب'),tr('اسم البنك'),tr('صاحب الحساب'),tr('الاسم'),
    tr('الحساب'),tr('رمز العملة'),tr('نوع الحساب المصرفي'),tr('النوع الفرعي'),tr('رمز الفرع'),'SWIFT',tr('رقم الحساب المصرفي'),
    tr('رقم الآيبان'),tr('الحالة'),tr('الحساب الافتراضي'),tr('بطاقة ائتمان'),tr('الربط البنكي'),tr('تاريخ آخر مزامنة')],
    rows.map(r=>[r.ref,r.date,r.accountName,r.bank,types[ownerType(r)],ownerName(ctx.state,r),
      r.cashAccount || r.fxAccount || '',r.isCompanyAccount?r.currency:'',r.accountType,r.subtype,r.branchCode,r.swift,
      masked(r.accountTail),masked(r.ibanTail),r.disabled?tr('معطّل'):tr('نشط'),+r.isDefault,+r.isCreditCard,+r.linked,r.lastIntegrationDate]));
}

function ledgerPanel(ctx,a,day) {
  const {state,btn,tr,E,panel,table,link}=ctx;
  const c=localAccounts(ctx).find(c=>sourceKey(c)===sourceKey(a));
  if (!c) return '';
  const checkpoints=(state.bankFeed?.balances || []).filter(b=>sourceKey(b)===sourceKey(a) && b.currency===a.currency &&
    b.precision===a.precision && b.amount!=null && b.date<=day).sort((x,y)=>y.date.localeCompare(x.date));
  const latest=checkpoints[0];
  const editable=!a.disabled && day>(state.closedThrough || '');
  const tools=editable?btn(latest?.date===day?tr('تعديل الرصيد'):tr('تحديد الرصيد'),'acc-ba-balance',a.ref,'small primary')+
    (latest?.date===day?btn(tr('حذف رصيد الكشف'),'acc-ba-drop',a.ref,'small danger'):''):'';
  const form='<form class="actions" id="acc-ba-day"><label>'+E(tr('حتى تاريخ'))+
    ' <input type="date" name="day" min="'+E(a.date)+'" max="'+E(invoiceCutoff(ctx))+'" value="'+E(day)+'" required></label>'+
    '<button type="submit" class="btn small">'+E(tr('عرض'))+'</button></form>';
  const history=checkpoints.length?'<details><summary>'+E(tr('سجل أرصدة الكشف'))+' · '+checkpoints.length+'</summary>'+
    table([tr('التاريخ'),tr('الرصيد الختامي لكشف البنك'),''],checkpoints.map(b=>[
      E(b.date),bankMoney(ctx,c,b.amount),link(page,tr('عرض'),{baRef:a.ref,day:b.date},'btn small')]))+'</details>':'';
  return panel(tr('الرصيد الختامي لكشف البنك'),tr('آخر رصيد مسجل في التاريخ المختار أو قبله.'),
    '<div class="ba-balance">'+form+'<strong>'+bankMoney(ctx,c,latest?.amount)+'</strong>'+
    '<span>'+E(latest?.date || '—')+'</span></div>'+history,tools);
}

function related(ctx,a) {
  const {tr,link,state,table,panel,E,btn}=ctx;
  const links=[],docs=new Set();
  const parties=state.invoices.filter(r=>r.partyKey===a.partyKey &&
    (a.partyType==='customer'?r.side==='ar':a.partyType==='employee'?r.account==='212':r.side==='ap' && r.account!=='212'));
  if (a.isCompanyAccount) {
    const fields=bankField(a);
    links.push(link('bank-feed',tr('الخدمات المصرفية'),fields,'btn small'),
      link('bank-reconciliation',tr('التسوية البنكية'),fields,'btn small'),
      link('cheque-register',tr('سجل الشيكات'),fields,'btn small'),
      link('bank-reconciliation',tr('كشف التسوية البنكية'),{...fields,bfView:'reconciliation'},'btn small'),
      link('bank-feed',tr('سجل المطابقة'),{...fields,bfView:'history'},'btn small'));
    if (a.fxAccount) {
      links.push(link('currency-ledger',tr('دفتر العملات'),fields,'btn small'));
      for (const m of state.fx.movements) if (m.fxAccount===a.fxAccount) docs.add(m.ref);
    } else {
      links.push(link('general-ledger',tr('دفتر الأستاذ العام'),fields,'btn small'),
        link('journal-entry',tr('القيود اليومية'),{...fields,period:'all'},'btn small'));
      for (const m of bankMovements(state)) if (m.account===a.cashAccount) docs.add(m.ref);
    }
    for (const cheque of state.banking.cheques) if (sourceKey(cheque)===sourceKey(a)) docs.add(cheque.ref);
    for (const e of state.events) if (e.bankAccountRef===a.ref) docs.add(e.ref);
  } else {
    const filters={party:a.partyKey};
    links.push(link('payments',tr('تدوينات المدفوعات'),{...filters,period:'all'},'btn small'));
    if (parties.length && a.partyType!=='employee') links.push(a.partyType==='customer'?
      link('customers',tr('كشوف حساب العملاء'),filters,'btn small'):link('suppliers',tr('كشوف حساب الموردين'),filters,'btn small'));
    for (const b of parties) docs.add(b.ref);
    for (const e of state.events) if (docs.has(e.invoice) || e.party===a.party && e.type==='bank_guarantee') docs.add(e.ref);
  }
  const records=state.records.filter(r=>docs.has(r.ref)).sort((a,b)=>b.date.localeCompare(a.date));
  return panel(tr('المستندات المرتبطة'),tr('الحركات')+' · '+records.length,table(
    [tr('التاريخ'),tr('نوع المستند'),tr('المرجع'),tr('البيان')],
    records.map(r=>[E(r.date),E(ctx.TYPE[r.type] || r.type),
      btn(r.ref,['payment_request','payment_order'].includes(r.type)?'acc-collections-preview':'detail',r.ref,'small ghost'),E(r.detail || '')]),
    {compact:true,empty:tr('لا توجد حركات في الفترة')}),links.join(''));
}

function details(ctx,a) {
  const {tr,btn,panel,link,params,E,state}=ctx;
  const edit=btn(tr('تعديل'),'acc-ba-edit',a.ref,'small primary')+btn(tr('نسخ'),'acc-ba-copy',a.ref,'small');
  const command=key=>btn(actions(tr)[key],'acc-ba-'+key,a.ref,'small '+(['delete','unlink'].includes(key)?'danger':''));
  const buttons=edit+(!a.disabled && !a.isDefault?command('default'):'')+command(a.disabled?'enable':'disable')+
    (a.configured && (!a.disabled || !a.unlinked)?command(a.unlinked?'link':'unlink'):'')+command('delete');
  const grid=entries=>'<dl class="ba-details">'+entries.map(([k,v])=>'<div><dt>'+E(k)+'</dt><dd>'+
    E(v || '—')+'</dd></div>').join('')+'</dl>';
  const rows=[[tr('المرجع'),a.ref],[tr('تاريخ التسجيل'),a.date],[labels(tr)[ownerType(a)],ownerName(state,a)],
    [tr('اسم البنك'),a.bank],[tr('نوع الحساب المصرفي'),a.accountType],[tr('النوع الفرعي'),a.subtype],
    [tr('رمز الفرع'),a.branchCode],['SWIFT',a.swift],[tr('موقع البنك'),a.website],
    [tr('رقم الحساب المصرفي'),masked(a.accountTail)],[tr('رقم الآيبان'),masked(a.ibanTail)]];
  if (a.isCompanyAccount) rows.push([tr('الحساب'),number(ctx,a)],[tr('رمز العملة'),a.currency],
    [tr('الربط البنكي'),a.linked?tr('مرتبط'):tr('غير مرتبط')],[tr('تاريخ آخر مزامنة'),a.lastIntegrationDate],
    [tr('كلمة مرور كشف PDF'),a.hasStatementPassword?tr('محفوظة'):tr('غير محفوظة')]);
  const reveal=a.hasAccountNumber || a.hasIban?btn(tr('عرض الأرقام الكاملة'),'acc-ba-reveal',a.ref,'small'):'';
  const cards=grid(rows)+reveal;
  const contacts=(a.contacts || []).map(c=>[c.name,[c.phone,c.email].filter(Boolean).join(' · ')]);
  const addresses=(a.addresses || []).map(c=>[c.title || tr('العنوان'),c.address]);
  const day=selectedDay(ctx,a);
  return link(page,tr('جميع الحسابات'),formValues(params),'btn small')+
    panel(titleOf(a),a.isCompanyAccount?tr('حساب الشركة'):tr('بيانات الطرف'),badges(ctx,a)+cards,buttons)+
    (contacts.length+addresses.length?panel(tr('العناوين وجهات الاتصال'),'',grid([...addresses,...contacts])):'')+
    (a.isCompanyAccount?ledgerPanel(ctx,a,day):'')+related(ctx,a);
}

function selectedDay(ctx,a) {
  const value=ctx.params.get('day'),max=invoiceCutoff(ctx);
  return ledgerDate(value) && value>=a.date && value<=max?value:max;
}

export function render(ctx,exporting) {
  const {state,params,tr,E,panel,table,link,btn}=ctx;
  const all=state.bankDirectory?.accounts || [];
  const current=all.find(r=>r.ref===params.get('baRef'));
  const rows=accountRows(ctx);
  if (exporting) return exportRows(ctx,params.has('baRef')?current?[current]:[]:rows);
  if (params.has('baRef')) return '<div class="ba-desk">'+(current?details(ctx,current):
    panel(tr('الحساب غير متاح في هذه الفترة.'),'',link(page,tr('جميع الحسابات'),{},'btn small')))+'</div>';
  const fields=formValues(params),owners=labels(tr);
  const tools=btn(tr('إضافة حساب مصرفي'),'acc-ba-new','','primary small','plus')+
    (ctx.isOwner?btn(tr('استيراد الحسابات'),'acc-ba-import','','small'):'');
  const list=table([tr('اسم الحساب'),tr('صاحب الحساب'),tr('الحساب'),tr('نوع الحساب المصرفي'),tr('الحالة'),''],
    rows.map(a=>[
      link(page,titleOf(a),{...fields,baRef:a.ref})+'<small>'+E(a.ref)+'</small>',
      E(owners[ownerType(a)])+'<small>'+E(ownerName(state,a))+'</small>',
      E([a.cashAccount || a.fxAccount,a.isCompanyAccount?a.currency:''].filter(Boolean).join(' · '))+
        '<small dir="ltr">'+E(masked(a.accountTail || a.ibanTail))+'</small>',
      E([a.accountType,a.subtype].filter(Boolean).join(' · ') || '—'),badges(ctx,a),
      '<div class="actions">'+link(page,tr('عرض'),{...fields,baRef:a.ref},'btn small')+
        btn(tr('تعديل'),'acc-ba-edit',a.ref,'small')+'</div>',
    ]),{empty:tr('لا توجد حسابات مصرفية مطابقة.'),hint:tr('أضف حساب الشركة أو حساب أحد الأطراف.')});
  return '<div class="ba-desk">'+summary(ctx,all)+panel(tr('الحسابات المصرفية')+' · '+rows.length,'',filterPanel(ctx)+list,tools)+'</div>';
}

export function open(ctx,action,ref) {
  const {state,tr,E,formHTML,dialog}=ctx;
  if (action==='acc-ba-cash') return bookView({...ctx,view:page},true);
  if (action==='acc-ba-new') return openAccountEditor(ctx);
  if (action==='acc-ba-import') return openBankImport(ctx);
  if (action==='acc-ba-template') return downloadTemplate(ctx);
  const a=state.bankDirectory.accounts.find(a=>a.ref===ref);
  if (!a) return ctx.toast(tr('الحساب غير متاح في هذه الفترة.'),true);
  if (action==='acc-ba-edit' || action==='acc-ba-copy') return openAccountEditor(ctx,a,action==='acc-ba-copy');
  if (action==='acc-ba-reveal') {
    return ctx.api('accounting/bank-account?'+new URLSearchParams({ref,version:a.version})).then(data=>{
      if (!ctx.isCurrent()) return;
      const rows=[[tr('رقم الحساب المصرفي'),data.accountNumber],[tr('رقم الآيبان'),data.iban]];
      dialog(titleOf(a),tr('بيانات الحساب المصرفي'),'<div class="ba-private">'+rows.filter(([,v])=>v).map(([k,v])=>
        '<p>'+E(k)+'</p><strong dir="ltr">'+E(v)+'</strong>').join('')+'</div>');
      const d=document.getElementById('dialog');
      d.reopen=null;
      d.addEventListener('close',()=>d.querySelector('.ba-private')?.remove(),{once:true});
    });
  }
  if (action==='acc-ba-balance' || action==='acc-ba-drop') {
    const c=localAccounts(ctx).find(c=>sourceKey(c)===sourceKey(a));
    if (c && !a.disabled) return balanceDialog(ctx,c,selectedDay(ctx,a),action==='acc-ba-drop');
    return;
  }
  const key=action.slice(7);
  const description=key==='unlink'?tr('يتوقف جلب الحركات والجدولة لهذا الحساب. تبقى الحركات السابقة محفوظة.'):
    key==='link'?tr('سيستخدم الحساب الربط المهيأ على الخادم. تظل الجدولة متوقفة حتى تفعيلها.') :
    key==='delete'?tr('سيُحذف الحساب وعناوينه وأرصدته المسجلة إذا لم توجد ارتباطات تمنع الحذف.') :
    key==='disable'?tr('يتوقف استخدام الحساب كافتراضي وتتوقف جدولة المزامنة.') :
    key==='default'?tr('يُلغى الاختيار الافتراضي السابق لصاحب الحساب نفسه.'):tr('تفعيل الحساب المصرفي');
  const confirm='<label class="checkbox-row"><input type="checkbox" name="confirm" required> '+E(tr('تأكيد'))+'</label>';
  dialog(actions(tr)[key],titleOf(a),formHTML('acc-ba-action',key==='delete'?[{...ctx.tf('reason',tr('سبب الإلغاء')),maxLength:500}]:[],
    '<p class="callout">'+E(description)+'</p>'+confirm,
    'data-command="'+E(key)+'" data-version="'+a.version+'" data-ref="'+E(a.ref)+'"'));
}

export function payload(form,raw) {
  if (form.id==='acc-ba-save') return editorPayload(form,raw);
  if (form.id==='acc-ba-import') return importPayload(form);
  const {ref,command,version}=form.dataset;
  return ['accounting/bank-account',{action:command,ref,version:Number(version),confirm:form.elements.confirm.checked,
    ...(command==='delete'?{reason:raw.reason}:{})}];
}
export {captureEditor as capture};
