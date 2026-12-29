import {baseCurrency} from '../../../../public/base-currency.js';
import {focusDialogField} from '../../../../public/dialog-focus.js';

const editorId='acc-ba-save';
const editors=new WeakMap();
const detailKeys={address:['title','address'],contact:['name','phone','email']};
const privateKeys=['iban','accountNumber','statementPassword'];
const details=(form,kind)=>Array.from(form.querySelectorAll('[data-ba-row="'+kind+'"]'),row=>
  Object.fromEntries(detailKeys[kind].map(key=>[key,form.elements[key+row.dataset.index].value.trim()])));

export function editorPayload(form,raw) {
  const f=form.elements;
  const isCompanyAccount=f.isCompanyAccount.checked;
  const disabled=f.disabled.checked;
  const account={
    ref:raw.ref.trim(),date:raw.date,version:Number(form.dataset.version),
    accountName:raw.accountName.trim(),bank:raw.bank.trim(),accountType:raw.accountType.trim(),
    subtype:raw.subtype.trim(),branchCode:raw.branchCode.trim(),
    swift:raw.swift.trim().toUpperCase(),website:raw.website.trim(),
    isCompanyAccount,isDefault:!disabled && f.isDefault.checked,disabled,
    isCreditCard:isCompanyAccount && f.isCreditCard.checked,
    addresses:details(form,'address').map(row=>({...row,address:row.address.replace(/[\r\n\t]+/g,' ')})),
    contacts:details(form,'contact'),
  };
  if (isCompanyAccount) {
    if (f.fxAccount.value) account.fxAccount=f.fxAccount.value;
    else account.cashAccount=f.cashAccount.value;
    account.lastIntegrationDate=raw.lastIntegrationDate || '';
  } else {
    account.partyType=raw.partyType;
    account.party=raw.party.trim();
    if (raw.partyRef) account.partyRef=raw.partyRef;
  }
  // Saved secrets never enter this form. Only an explicit choice may
  // overwrite or remove a previously stored field.
  for (const key of privateKeys) {
    if (key==='statementPassword' && !isCompanyAccount) continue;
    const mode=f[key+'Mode']?.value;
    if (mode==='remove') account[key]='';
    else if (mode!=='keep' && raw[key]) account[key]=raw[key];
  }
  if (raw.accountTail!==undefined && !account.accountNumber) account.accountTail=raw.accountTail.trim();
  return ['accounting/bank-account',{action:'save',account}];
}

export function captureEditor(form) {
  const addresses=details(form,'address'),contacts=details(form,'contact');
  const {version}=form.dataset;
  const {partyRef,party}=form.elements;
  const selected=partyRef.value,name=party.value;
  return ()=>{
    const next=document.getElementById(editorId);
    if (next && next!==form) {
      next.dataset.version=version;
      editors.get(next)?.(addresses,contacts,selected,name);
    }
  };
}

function partyOptions(state,type,saved) {
  const parties=new Map();
  for (const i of state.invoices || []) {
    if (!i.party || !['ar','ap'].includes(i.side) ||
        type!==(i.side==='ar'?'customer':i.account==='212'?'employee':'supplier')) continue;
    const key=i.partyKey || i.party;
    if (!parties.has(key) || i.ref===saved?.partyRef) parties.set(key,i);
  }
  const options=[...parties.values()].map(i=>[i.ref,i.party]);
  if (saved?.partyRef && type===saved.partyType && !options.some(([ref])=>ref===saved.partyRef))
    options.push([saved.partyRef,saved.party]);
  return options.sort((a,b)=>a[1].localeCompare(b[1]));
}

function accountOptions(state,rows,fixed) {
  const cash=state.chartOfAccounts.filter(a=>fixed?a.code===fixed.cashAccount:
    a.cash && !a.isGroup && !a.disabled && !a.frozen && (a.code==='111' || !a.accountType || a.accountType==='Bank') &&
    !rows.some(row=>row.cashAccount===a.code)).map(a=>[a.code,[a.code,a.name || state.accounts[a.code][0]].join(' · ')]);
  const wallets=(state.fx?.accounts || []).filter(a=>fixed?a.ref===fixed.fxAccount:
    !rows.some(row=>row.fxAccount===a.ref)).map(a=>[a.ref,[a.currency,a.fxName,a.ref].join(' · ')]);
  return {cash,wallets};
}

export function openAccountEditor(ctx,account,copy=false) {
  const {tr,E,state,field,formHTML,dialog,tf,sf,df}=ctx;
  const editing=!!account && !copy;
  const saved=editing?account:undefined;
  const rows=state.bankDirectory?.accounts || state.banking?.profiles || [];
  const {cash,wallets}=accountOptions(state,rows,saved?.isCompanyAccount && saved);
  const count=cash.length+wallets.length;
  const company=account?.isCompanyAccount ?? count>0;
  const firstOpen=state.closedThrough?new Date(Date.parse(state.closedThrough)+86400000).toISOString().slice(0,10):state.start;
  const earliest=[firstOpen,state.start].sort().at(-1);
  const max=state.mode==='live'?ctx.today():undefined;
  const fields=[
    {...tf('accountName',tr('اسم الحساب'),copy?'':account?.accountName),maxLength:160},
    {...tf('bank',tr('اسم البنك'),account?.bank),list:'ba-banks'},
    {...tf('ref',tr('المرجع'),saved?.ref || ctx.newRef('BANK')),readOnly:editing,maxLength:80},
    {...df('date',tr('تاريخ التسجيل'),saved?.date || ctx.defaultDate('bank_profile')),readOnly:editing,
      min:editing?undefined:earliest,max},
  ];
  const grid=(...items)=>'<div class="form-grid">'+items.map(field).join('')+'</div>';
  const checkbox=(key,text,checked,locked=false)=>'<label class="checkbox-row"><input type="checkbox" name="'+key+'"'+
    (checked?' checked':'')+(locked?' disabled':'')+'> '+E(text)+'</label>';
  const section=(title,body,attrs='')=>'<fieldset class="ba-section" '+attrs+'><legend>'+E(title)+'</legend>'+body+'</fieldset>';
  const choices=(id,key,options=[])=>'<datalist id="'+id+'">'+[...new Set([...rows.map(r=>r[key]),...options].filter(Boolean))]
    .map(value=>'<option value="'+E(value)+'"></option>').join('')+'</datalist>';
  const flags='<div class="ba-flags">'+checkbox('isCompanyAccount',tr('حساب الشركة'),company,editing)+
    checkbox('isDefault',tr('الحساب الافتراضي'),saved?.isDefault)+checkbox('disabled',tr('تعطيل'),saved?.disabled)+'</div>';
  const sole=count===1 && !editing;
  const companyPanel=section(tr('ربط حساب الشركة'),
    '<p class="caption">'+E(state.name)+'</p>'+grid(
      {...sf('cashAccount',tr('حساب نقدي')+' · '+baseCurrency(state),cash,saved?.cashAccount || (sole && cash[0]?.[0]),false),
        disabled:editing || !cash.length},
      {...sf('fxAccount',tr('حساب العملة'),wallets,saved?.fxAccount || (sole && wallets[0]?.[0]),false),
        disabled:editing || !wallets.length})+
    (editing?'':'<p class="caption">'+E(count?tr('اختر حسابًا واحدًا بالعملة الأساسية أو الأجنبية.'):
      tr('لا يوجد حساب متاح. أضف حسابًا مصرفيًا في الشجرة المحاسبية أو افتح حساب عملة أجنبية.'))+'</p>')+
    checkbox('isCreditCard',tr('بطاقة ائتمان'),account?.isCreditCard),'data-ba-company');
  const partyPanel=section(tr('بيانات الطرف'),grid(
    sf('partyType',tr('نوع الطرف'),[['customer',tr('العميل')],['supplier',tr('المورد')],['employee',tr('الموظف')]],
      account?.partyType || 'customer'),
    {...sf('partyRef',tr('طرف مسجّل'),[],undefined,false),emptyLabel:tr('إدخال اسم يدويًا')},
    {...tf('party',tr('اسم الطرف'),saved?.party),full:true}),'data-ba-party');
  const bankFields=section(tr('تفاصيل البنك'),grid(
    {...tf('accountType',tr('نوع الحساب المصرفي'),account?.accountType,false),maxLength:60,list:'ba-types'},
    {...tf('subtype',tr('النوع الفرعي'),account?.subtype,false),maxLength:60,list:'ba-subtypes'},
    {...tf('branchCode',tr('رمز الفرع'),account?.branchCode,false),maxLength:60},
    {...tf('swift',tr('رمز سويفت')+' · SWIFT',account?.swift,false),maxLength:11},
    {...tf('website',tr('موقع البنك'),account?.website,false),type:'url',full:true})+
    choices('ba-banks','bank')+choices('ba-types','accountType',[tr('جاري'),tr('ادخار'),tr('ائتمان')])+
    choices('ba-subtypes','subtype'));
  const secret=(key,title,present,tail,length)=>{
    const mode=present?field({...sf(key+'Mode',title+(tail?' · •••• '+tail:''),[
      ['keep',tr('الاحتفاظ بالقيمة المحفوظة')],['replace',tr('استبدال')],['remove',tr('إزالة')]],'keep')}):'';
    return '<div class="ba-private">'+mode+field({...tf(key,title,'',false),
      type:key==='statementPassword'?'password':'text',maxLength:length,autocomplete:key==='statementPassword'?'new-password':'off'})+'</div>';
  };
  const identifiers=section(tr('تفاصيل الحساب'),'<div class="form-grid">'+
    secret('iban',tr('رقم الآيبان')+' · IBAN',saved?.hasIban,saved?.ibanTail,80)+
    secret('accountNumber',tr('رقم الحساب المصرفي'),saved?.hasAccountNumber,saved?.accountTail,64)+
    field({...tf('accountTail',tr('آخر أربعة أرقام'),saved?.hasAccountNumber?'':saved?.accountTail,false,
      tr('يمكن الاكتفاء بآخر أربعة أرقام بدلًا من إدخال رقم الحساب كاملًا.')),maxLength:4,inputMode:'numeric',full:true})+
    '</div>');
  const integration=section(tr('إعدادات كشف البنك'),grid(
    {...df('lastIntegrationDate',tr('تاريخ آخر مزامنة'),saved?.lastIntegrationDate,false),min:state.start,max,
      help:tr('عدّل التاريخ لتحديد بداية المزامنة القادمة.'),full:true})+
    secret('statementPassword',tr('كلمة مرور كشف PDF'),saved?.hasStatementPassword,'',256),'data-ba-company');
  const group=(kind,label,button)=>section(label,'<div data-ba-list="'+kind+'"></div>'+
    '<button type="button" class="btn small" data-ba-add="'+kind+'">'+E(button)+'</button>');
  const extra=flags+companyPanel+partyPanel+bankFields+identifiers+integration+
    group('address',tr('العناوين'),tr('إضافة عنوان'))+group('contact',tr('جهات الاتصال'),tr('إضافة جهة اتصال'));
  const title=editing?tr('تعديل حساب مصرفي'):copy?tr('نسخ حساب مصرفي'):tr('إضافة حساب مصرفي');
  dialog(title,state.name,formHTML(editorId,fields,extra,'autocomplete="off" data-version="'+E(saved?.version ?? 0)+'"'));
  const form=globalThis.document?.getElementById(editorId);
  if (!form) return;
  const f=form.elements;
  const show=(key,visible)=>{
    for (const el of form.querySelectorAll('[data-ba-'+key+']')) el.hidden=el.disabled=!visible;
  };
  const list=kind=>form.querySelector('[data-ba-list="'+kind+'"]');
  function refreshParties(selected='',name='') {
    const items=partyOptions(state,f.partyType.value,saved);
    f.partyRef.innerHTML='<option value="">'+E(tr('إدخال اسم يدويًا'))+'</option>'+
      items.map(([ref,party])=>'<option value="'+E(ref)+'" data-name="'+E(party)+'">'+E(party+' · '+ref)+'</option>').join('');
    f.partyRef.value=items.some(([ref])=>ref===selected)?selected:'';
    f.party.value=name;
    chooseParty();
  }
  function chooseParty() {
    f.party.readOnly=!!f.partyRef.value;
    if (f.party.readOnly) f.party.value=f.partyRef.selectedOptions[0].dataset.name;
  }
  function suggestBank() {
    const existing=rows.find(r=>r.bank===f.bank.value.trim() && (r.swift || r.website));
    for (const key of ['swift','website']) {
      const input=f[key];
      if (!input.value || input.value===input.dataset.suggestion) {
        input.value=existing?.[key] || '';
        input.dataset.suggestion=input.value;
      }
    }
  }
  function update(target) {
    const company=f.isCompanyAccount.checked;
    show('company',company);
    show('party',!company);
    f.isDefault.disabled=f.disabled.checked;
    if (f.isDefault.disabled) f.isDefault.checked=false;
    if (target===f.cashAccount && target.value) f.fxAccount.value='';
    if (target===f.fxAccount && target.value) f.cashAccount.value='';
    const wallet=state.fx?.accounts?.find(a=>a.ref===f.fxAccount.value);
    if (!editing) {
      f.date.min=company && wallet?.date>earliest?wallet.date:earliest;
      if (target===f.fxAccount && f.date.value<f.date.min) f.date.value=f.date.min;
      f.cashAccount.required=company && !f.fxAccount.value && cash.length>0;
      f.fxAccount.required=company && !f.cashAccount.value && !cash.length;
    }
    const unavailable=company && !count;
    form.querySelector('[type=submit]').disabled=unavailable;
    for (const key of privateKeys) {
      const mode=f[key+'Mode']?.value;
      const input=f[key];
      input.disabled=input.closest('.field').hidden=!!mode && mode!=='replace';
      input.required=mode==='replace';
      if (input.disabled) input.value='';
    }
    const tail=f.accountTail;
    tail.closest('.field').hidden=tail.disabled=!!f.accountNumber.value.trim() || f.accountNumberMode?.value==='keep';
    for (const kind of Object.keys(detailKeys))
      form.querySelector('[data-ba-add="'+kind+'"]').disabled=list(kind).children.length>=10;
  }
  let sequence=0;
  function append(kind,item={}) {
    const i=sequence++;
    const fields=kind==='address'?
      [{...tf('title'+i,tr('عنوان مختصر'),item.title,false),full:true},
        {...tf('address'+i,tr('العنوان'),item.address),type:'textarea',full:true}]:
      [{...tf('name'+i,tr('الاسم'),item.name),full:true},
        {...tf('phone'+i,tr('رقم الهاتف'),item.phone,false),maxLength:40,inputMode:'tel'},
        {...tf('email'+i,tr('البريد الإلكتروني'),item.email,false),type:'email'}];
    list(kind).insertAdjacentHTML('beforeend','<div data-ba-row="'+kind+'" data-index="'+i+'">'+grid(...fields)+
      '<button type="button" class="btn small danger" data-ba-remove>'+E(tr('إزالة'))+'</button></div>');
    return list(kind).lastElementChild;
  }
  function restore(addresses=[],contacts=[],ref,name) {
    sequence=0;
    for (const [kind,entries] of [['address',addresses],['contact',contacts]]) {
      list(kind).replaceChildren();
      for (const item of entries) append(kind,item);
    }
    refreshParties(ref,name);
    update();
  }
  editors.set(form,restore);
  form.addEventListener('click',event=>{
    const button=event.target.closest('button');
    if (button?.hasAttribute('data-ba-add')) {
      const kind=button.dataset.baAdd;
      if (list(kind).children.length<10) focusDialogField(append(kind).querySelector('input'));
    } else if (button?.hasAttribute('data-ba-remove')) button.closest('[data-ba-row]').remove();
    else return;
    update();
  });
  form.addEventListener('input',event=>update(event.target));
  form.addEventListener('change',({target})=>{
    if (target===f.partyType) refreshParties();
    if (target===f.partyRef) chooseParty();
    if (target===f.bank) suggestBank();
    update(target);
  });
  f.accountTail.pattern='[0-9٠-٩۰-۹]{4}';
  f.swift.pattern='[A-Za-z]{6}[A-Za-z0-9]{2}([A-Za-z0-9]{3})?';
  f.website.maxLength=254;
  f.statementPassword.maxLength=256;
  restore(saved?.addresses,saved?.contacts,saved?.partyRef,saved?.party);
}
