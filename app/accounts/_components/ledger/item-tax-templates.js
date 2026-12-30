import {itemTaxAccounts} from '../../../../public/item-tax-accounts.js';
import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {focusDialogField} from '../../../../public/dialog-focus.js';
import {matchesSearch} from '../../../../public/search-text.js';
import {taxCategoryKey} from '../../../../public/sales-tax-templates.js';
import {calculateSalesCharges} from '../../../../public/sales-charges.js';
import {deliveryDialog} from '../invoices/sales-details.js';

const kind='item-tax-template';
const records=state=>(state.professional ?? []).filter(t=>t.kind===kind && !t.deleted);
const company=state=>state.professional?.find(t=>t.kind==='company')?.name || state.name;
const statuses=tr=>({active:tr('نشط'),disabled:tr('معطّل')});
const limits={row:50,assignment:500};
const targets=['item','itemGroup'];
const assignmentKeys=[...targets,'taxCategory','validFrom','minimumNetRate','maximumNetRate'];
const accountsOf=state=>itemTaxAccounts(state.chartOfAccounts);
const accountName=(state,code)=>state.accounts?.[code]?.[0] || state.chartOfAccounts.find(a=>a.code===code)?.name || code;

function lookup({state,tr}) {
  return {
    item:new Map(state.items.map(i=>[i.code,i.name])),
    itemGroup:new Map([['all',tr('كل مجموعات الأصناف')],...state.itemGroups.map(g=>[g.code,g.name])]),
  };
}

function filtered({params:p,state,tr},templates,names) {
  const status=p.get('stStatus'),order=p.get('stOrder'),category=p.get('stCategory');
  const matches=templates.filter(t=>
    (!p.has('stRef') || t.code===p.get('stRef')) &&
    (!status || status===(t.disabled?'disabled':'active')) &&
    (!category || t.assignments.some(a=>a.taxCategory===category)) &&
    matchesSearch(p.get('stTerm'),t.code,t.name,
      t.rows.flatMap(r=>[r.account,accountName(state,r.account),r.notApplicable?tr('غير منطبق'):r.rate]),
      t.assignments.flatMap(a=>[a.item,a.itemGroup,names.item.get(a.item),names.itemGroup.get(a.itemGroup),a.taxCategory])));
  const compare=(a,b)=>a.localeCompare(b,undefined,{numeric:true});
  return matches.sort((a,b)=>order==='old'?compare(a.code,b.code):order==='recent'?compare(b.code,a.code):compare(a.name,b.name));
}

function filters({tr,E,params,view,link},templates) {
  const select=(name,title,options,all=true)=>'<label>'+E(title)+'<select name="'+name+'">'+
    (all?'<option value="">'+E(tr('الكل'))+'</option>':'')+options.map(([key,text])=>
      '<option value="'+E(key)+'"'+(params.get(name)===key?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  const categories=new Set(templates.flatMap(t=>t.assignments.map(a=>a.taxCategory)).filter(Boolean));
  return '<form id="acc-itpl-filters" class="stax-filters"><input type="hidden" name="section" value="'+kind+'">'+
    '<label>'+E(tr('بحث'))+'<input type="search" name="stTerm" maxlength="160" value="'+
    E(params.get('stTerm') || params.get('stRef') || '')+'" placeholder="'+E(tr('القالب أو الحساب أو الصنف أو المجموعة'))+'"></label>'+
    select('stStatus',tr('الحالة'),Object.entries(statuses(tr)))+
    select('stCategory',tr('الفئة الضريبية'),[...categories].map(name=>[name,name]))+
    select('stOrder',tr('الترتيب'),[['name',tr('اسم القالب')],['old',tr('الرمز تصاعديًا')],['recent',tr('الرمز تنازليًا')]],false)+
    '<div class="actions"><button type="submit" class="btn small">'+E(tr('تطبيق'))+'</button>'+
    link(view,tr('مسح الفلاتر'),{section:kind},'btn small ghost')+'</div></form>';
}

// Keep account rows and item assignments independent. A cartesian product
// would duplicate rates when the CSV is imported back into a new template.
const headers=tr=>[tr('الرمز'),tr('اسم القالب'),tr('الشركة'),tr('معطّل'),tr('الحساب'),tr('النسبة المئوية'),
  tr('غير منطبق'),tr('الصنف'),tr('مجموعة الأصناف'),tr('الفئة الضريبية'),tr('من تاريخ'),tr('أدنى سعر صافٍ'),tr('أعلى سعر صافٍ')];
function exportRows({tr,csv,state},templates) {
  return csv(kind,headers(tr),templates.flatMap(t=>{
    const common=[t.code,t.name,company(state),Number(t.disabled)];
    return [
      ...t.rows.map(r=>[...common,r.account,r.rate,Number(r.notApplicable),'','','','','','']),
      ...t.assignments.map(a=>[...common,'','','',...assignmentKeys.map(key=>a[key])]),
    ];
  }));
}

function documents(state) {
  const refs=new Map(),linked=new Map();
  for (const d of [...(state.salesDeliveries ?? []),...(state.purchaseReceipts ?? [])]) if (!d.cancelled)
    for (const ref of d.invoices) refs.set(ref,d.ref);
  for (const e of state.events ?? []) if (!e.voided && ['sale','purchase'].includes(e.type)) {
    const codes=new Set((e.lines ?? [e]).map(r=>r.itemTaxTemplate).filter(Boolean));
    for (const code of codes) {
      if (!linked.has(code)) linked.set(code,[]);
      linked.get(code).push({event:e,delivery:refs.get(e.ref)});
    }
  }
  return linked;
}

function assignmentLink({E,tr,withPeriod},a,names) {
  const group=!!a.itemGroup,code=a.item || a.itemGroup;
  const name=names[group?'itemGroup':'item'].get(code) || code;
  const text=E(name)+(code!=='all'?' · <bdi>'+E(code)+'</bdi>':'');
  const path=group?'/item-groups?code='+encodeURIComponent(code):'/items?code='+encodeURIComponent(code)+'#tax';
  const target=group && code==='all'?text:'<a class="acc-link" href="'+E(withPeriod(path))+'">'+text+'</a>';
  const terms=[a.taxCategory,a.validFrom,Number(a.minimumNetRate)>0 && tr('أدنى سعر صافٍ')+' '+a.minimumNetRate,
    Number(a.maximumNetRate)>0 && tr('أعلى سعر صافٍ')+' '+a.maximumNetRate].filter(Boolean);
  return '<div><span>'+E(group?tr('مجموعة الأصناف'):tr('الصنف'))+'</span><div>'+target+
    (terms.length?'<small>'+E(terms.join(' · '))+'</small>':'')+'</div></div>';
}

function card(ctx,t,names,docs) {
  const {tr,E,state,link,btn,view}=ctx;
  const status=t.disabled?'disabled':'active';
  const rows=t.rows.map((row,i)=>'<li><span class="stax-index">'+(i+1)+'</span><div><strong>'+
    E(accountName(state,row.account))+'</strong><small>'+E(row.account)+'</small></div>'+
    (row.notApplicable?'<span class="itpl-exempt">'+E(tr('غير منطبق'))+'</span>':'<bdi dir="ltr">'+E(row.rate)+'%</bdi>')+'</li>').join('');
  const action=(key,label,cls='small')=>btn(label,'acc-itpl-'+key,t.code,cls);
  const linked=t.assignments.length?'<details class="itpl-assigned"'+(t.assignments.length<=3?' open':'')+'><summary>'+
    E(tr('الأصناف والمجموعات'))+' · '+t.assignments.length+'</summary><div>'+
    t.assignments.map(a=>assignmentLink(ctx,a,names)).join('')+'</div></details>':'<p class="caption">'+E(tr('اختيار يدوي في الفاتورة'))+'</p>';
  return '<article class="panel stax-card" data-itpl-row="'+E(t.code)+'"><header><div><h3>'+E(t.name)+'</h3>'+
    '<small><bdi>'+E(t.code)+'</bdi> · '+E(company(state))+'</small></div>'+
    '<span class="stax-badge '+status+'">'+E(statuses(tr)[status])+'</span></header>'+
    '<ol>'+rows+'</ol>'+linked+'<div class="actions">'+action('edit',tr('تعديل'))+action('copy',tr('نسخ'))+
    link('sales-invoices',tr('فواتير المبيعات'),{itRef:t.code},'btn small ghost')+
    link('purchase-invoices',tr('فواتير المشتريات'),{itRef:t.code},'btn small ghost')+
    (docs?.length?action('documents',tr('المستندات المرتبطة')+' · '+docs.length,'small ghost'):'')+
    '</div><details class="itpl-more"><summary>'+E(tr('خيارات إضافية'))+'</summary>'+
    '<div class="actions">'+link(view,tr('رابط القالب'),{section:kind,stRef:t.code},'btn small')+
    action('download',tr('تنزيل القالب')+' · JSON')+action('csv',tr('تنزيل القالب')+' · CSV')+
    action('delete',tr('حذف القالب'),'small danger')+'</div></details></article>';
}

export function render(ctx,exporting) {
  const {state,tr,E,I,btn,panel}=ctx;
  const templates=records(state),names=lookup(ctx);
  const rows=filtered(ctx,templates,names);
  if (exporting) return exportRows(ctx,rows);
  const linked=documents(state);
  const tools=btn(tr('إضافة قالب'),'acc-itpl-new','','primary','plus')+btn(tr('استيراد قالب'),'acc-itpl-import','','small');
  const intro=panel(tr('قوالب ضريبة الأصناف')+(templates.length?' · '+rows.length:''),company(state),
    templates.length?filters(ctx,templates):'',tools);
  const cards='<div class="stax-cards">'+rows.map(t=>card(ctx,t,names,linked.get(t.code))).join('')+'</div>';
  const empty=templates.length?'<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<div class="panel stax-start"><span>'+I('percent')+'</span><div><h3>'+E(tr('أنشئ أول قالب لضريبة الصنف'))+'</h3>'+
    '<p>'+E(tr('حدّد نسبة كل حساب ضريبي واربط القالب بصنف أو مجموعة لتطبيقه تلقائيًا.'))+'</p></div></div>';
  return '<div class="stax-desk itpl-desk">'+intro+(rows.length?cards:empty)+'</div>';
}

const checked=(ctx,key,label,value)=>'<label class="stax-check"><input type="checkbox" name="'+key+'"'+
  (value?' checked':'')+'>'+ctx.E(label)+'</label>';
const lines=(form,type)=>[...form.querySelectorAll('[data-itpl-'+type+']')];
const decimal=value=>String(value ?? '').replace(/^\./,'0.').replace(/\.$/,'');
function readRows(form,raw) {
  return lines(form,'row').map((_,i)=>{
    const notApplicable=!!raw['notApplicable'+i];
    return {account:raw['account'+i],rate:notApplicable?'0':decimal(raw['rate'+i]) || '0',notApplicable};
  });
}
function readAssignments(form,raw) {
  return lines(form,'assignment').map((_,i)=>({
    item:raw['item'+i] || '',itemGroup:raw['itemGroup'+i] || '',taxCategory:raw['taxCategory'+i],
    validFrom:raw['validFrom'+i],minimumNetRate:decimal(raw['minimumNetRate'+i]),maximumNetRate:decimal(raw['maximumNetRate'+i]),
  }));
}

export function payload(form,raw) {
  const deletion=form.id==='acc-itpl-delete';
  const values=deletion?{deleted:true}:{name:raw.name,disabled:!!raw.disabled,
    rows:readRows(form,raw),assignments:readAssignments(form,raw)};
  return ['accounting/professional',{kind,code:deletion?form.dataset.code:raw.code,
    version:Number(form.dataset.version),values}];
}

function rateField(ctx,r,i) {
  const {field,sf,nf,E,tr,accounts}=ctx;
  const choices=accounts.map(a=>[a.code,a.code+' · '+a.name]);
  return '<section data-itpl-row="'+i+'">'+field(sf('account'+i,tr('الحساب'),choices,r.account))+
    field({...nf('rate'+i,tr('النسبة المئوية'),r.notApplicable?'0':r.rate,'0.000001'),max:100,readOnly:r.notApplicable})+
    checked(ctx,'notApplicable'+i,tr('غير منطبق'),r.notApplicable)+
    '<button type="button" class="btn small ghost" data-itpl-remove="row">'+E(tr('حذف'))+'</button></section>';
}

function assignmentField(ctx,a,i) {
  const {tr,E,field,sf,tf,df,nf,options}=ctx;
  const scope=a.itemGroup?'itemGroup':'item';
  const target=(key,title)=>{
    const data=options[key];
    const control=data.length>250 ? {...tf(key+i,title,a[key]),list:'itpl-'+key} : sf(key+i,title,data,a[key]);
    return field({...control,disabled:key!==scope});
  };
  return '<section data-itpl-assignment="'+i+'"><header><strong>'+E(tr('الربط'))+' '+(i+1)+'</strong>'+
    '<button type="button" class="btn small ghost" data-itpl-remove="assignment">'+E(tr('إزالة الربط'))+'</button></header>'+
    '<div class="itpl-targets">'+field(sf('scope'+i,tr('تطبيق على'),[['item',tr('الصنف')],['itemGroup',tr('مجموعة الأصناف')]],scope))+
    target('item',tr('الصنف'))+target('itemGroup',tr('مجموعة الأصناف'))+
    field({...tf('taxCategory'+i,tr('الفئة الضريبية'),a.taxCategory,false),list:'itpl-categories'})+
    field({...df('validFrom'+i,tr('من تاريخ'),a.validFrom,false),min:'2000-01-01',max:'2099-12-31'})+
    field({...nf('minimumNetRate'+i,tr('أدنى سعر صافٍ'),a.minimumNetRate,'0.000001'),required:false})+
    field({...nf('maximumNetRate'+i,tr('أعلى سعر صافٍ'),a.maximumNetRate,'0.000001'),required:false})+'</div></section>';
}

function preview(ctx,form) {
  const {E,M,state,tr}=ctx;
  const panel=form.querySelector('[data-itpl-result]'),amount=form.querySelector('[data-itpl-net]');
  const precision=currencyPrecision(state);
  const net=Math.round(Number(amount.value)*10**precision);
  if (!amount.value || !amount.validity.valid || !Number.isSafeInteger(net)) {
    panel.textContent=tr('راجع المبلغ التجريبي.');
    return;
  }
  // A template can contain input VAT and output VAT at the same time.
  // Illustrate each account separately, never as one combined charge.
  const rows=readRows(form,Object.fromEntries(new FormData(form)));
  panel.innerHTML='<div><span>'+E(tr('الحساب'))+'</span><span>'+E(tr('النسبة المئوية'))+'</span><span>'+E(tr('الضريبة'))+'</span></div>'+
    rows.map((r,i)=>{
      const name=r.account?accountName(state,r.account):'—';
      const rate=form.elements.namedItem('rate'+i);
      let tax='—';
      if (r.account && !r.notApplicable && rate.value && rate.validity.valid && /^\d{1,12}(\.\d{1,6})?$/.test(r.rate)) {
        const result=calculateSalesCharges([{chargeType:'On Net Total',rate:r.rate}],[{net,qty:'1'}],precision);
        tax=M(result.tax);
      }
      return '<div><span>'+E(name)+'</span><span>'+E(r.notApplicable?tr('غير منطبق'):rate.value?r.rate+'%':'—')+'</span><span>'+tax+'</span></div>';
    }).join('');
}

function mount(ctx,form,t) {
  const {tr,accounts,state,options}=ctx;
  const input=name=>form.elements.namedItem(name);
  const add=type=>form.querySelector('[data-itpl-add="'+type+'"]');
  const rates=form.querySelector('[data-itpl-rates]'),links=form.querySelector('[data-itpl-links]');
  const accountMap=new Map(accounts.map(a=>[a.code,a]));
  const nextRate=code=>accountMap.get(code)?.taxRate ||
    (code==='213'?state.accountingSettings?.saleTax:code==='113'?state.accountingSettings?.purchaseTax:'') || '0';
  const blank=rows=>{
    const used=new Set(rows.map(r=>r.account));
    const account=['213','113',...accountMap.keys()].find(code=>accountMap.has(code) && !used.has(code)) || '';
    return {account,rate:nextRate(account)};
  };
  const available=Object.fromEntries(targets.map(key=>[key,new Set(options[key].map(([code])=>code))]));
  const update=()=>{
    const seen=new Set();
    const rows=lines(form,'row');
    rows.forEach((row,i)=>{
      const account=input('account'+i),rate=input('rate'+i);
      const duplicate=seen.has(account.value) && account.value;
      account.setCustomValidity(duplicate?tr('تكرّر الحساب {account} في قالب ضريبة الصنف.',{account:account.value}):'');
      seen.add(account.value);
      rate.readOnly=input('notApplicable'+i).checked;
      if (rate.readOnly) rate.value='0';
      row.querySelector('button').disabled=rows.length===1;
    });
    add('row').disabled=rows.length>=Math.min(accounts.length,limits.row);
    const assignments=lines(form,'assignment'),assigned=new Set();
    assignments.forEach((_,i)=>{
      const scope=input('scope'+i).value;
      for (const key of targets) {
        const el=input(key+i);
        el.disabled=scope!==key;
        el.closest('.field').hidden=el.disabled;
      }
      const field=input(scope+i);
      if (!field) return;
      const key=JSON.stringify([scope,field.value,taxCategoryKey(input('taxCategory'+i).value)]);
      field.setCustomValidity(field.value && !available[scope].has(field.value)?tr('غير متاح'):
        field.value && assigned.has(key)?tr('تكرّر ربط القالب بالصنف أو المجموعة لنفس الفئة الضريبية في السطر {row}.',{row:i+1}):'');
      assigned.add(key);
      const max=input('maximumNetRate'+i),min=input('minimumNetRate'+i);
      max.setCustomValidity(Number(max.value)<Number(min.value)?
        tr('الحد الأعلى لصافي سعر الوحدة أقل من الحد الأدنى في السطر {row}.',{row:i+1}):'');
    });
    add('assignment').disabled=assignments.length>=limits.assignment;
    preview(ctx,form);
  };
  const replace=(type,values,focus)=>{
    const row=type==='row',target=row?rates:links;
    target.innerHTML=values.map((v,i)=>row?rateField(ctx,v,i):assignmentField(ctx,v,i)).join('');
    if (focus!==undefined) {
      update();
      focusDialogField(values.length?input((row?'account':'scope')+Math.min(focus,values.length-1)):add(type));
    }
  };
  replace('row',t.rows || [blank([])]);
  replace('assignment',t.assignments || []);
  update();
  form.addEventListener('click',event=>{
    const button=event.target.closest('[data-itpl-add],[data-itpl-remove]');
    if (!button || button.disabled) return;
    const type=button.dataset.itplAdd || button.dataset.itplRemove;
    const raw=Object.fromEntries(new FormData(form));
    const values=type==='row'?readRows(form,raw):readAssignments(form,raw);
    if (button.dataset.itplAdd) {
      values.push(type==='row'?blank(values):{});
      replace(type,values,values.length-1);
    } else {
      const i=Number(button.closest('section').getAttribute('data-itpl-'+type));
      values.splice(i,1);
      replace(type,values,i);
    }
  });
  // This editor owns cross-row validation. The workspace's generic input
  // and change handlers would clear the messages set by update() below.
  form.addEventListener('input',event=>{
    event.stopPropagation();
    const {target}=event;
    target.setCustomValidity('');
    const index=target.closest('[data-itpl-row]')?.dataset.itplRow;
    if (index!==undefined && target===input('account'+index)) input('rate'+index).value=nextRate(target.value);
    if (target===input('code') && !target.readOnly)
      target.setCustomValidity(state.professional.some(r=>r.kind===kind && r.code===target.value.trim())?tr('مرجع مكرر'):'');
    if (target===input('name')) target.setCustomValidity(records(state).some(r=>
      r.code!==t.code && taxCategoryKey(r.name)===taxCategoryKey(target.value))?tr('اسم قالب ضريبة الصنف مستخدم بالفعل.'):'');
    update();
  });
  form.addEventListener('change',event=>{
    event.stopPropagation();
    const {target}=event;
    const index=target.closest('[data-itpl-row]')?.dataset.itplRow;
    if (index!==undefined && target===input('rate'+index) && !target.value && !target.validity.badInput) {
      target.value=nextRate(input('account'+index).value);
      update();
    }
  });
}

function editor(ctx,t) {
  const {state,tr,E,I,tf,newRef,dialog,formHTML}=ctx;
  const accounts=accountsOf(state),names=lookup(ctx);
  const permitted=new Set(state.items.filter(i=>!i.disabled).map(i=>i.code));
  if (t.code) for (const a of t.assignments) if (a.item) permitted.add(a.item);
  const categories=new Set([...state.items,...state.itemGroups].flatMap(i=>[i.salesTaxCategory,i.purchaseTaxCategory]));
  for (const row of state.professional ?? []) {
    if (row.taxCategory) categories.add(row.taxCategory);
    if (row.kind===kind) for (const a of row.assignments ?? []) categories.add(a.taxCategory);
  }
  const options=Object.fromEntries(targets.map(key=>[key,[...names[key]]
    .filter(([code])=>key==='itemGroup' || permitted.has(code)).map(([code,name])=>[code,code+' · '+name])]));
  const list=(name,data)=>'<datalist id="itpl-'+name+'">'+data.map(([value,label])=>
    '<option value="'+E(value)+'">'+E(label)+'</option>').join('')+'</datalist>';
  const fields=[tf('name',tr('اسم القالب'),t.name),
    {...tf('code',tr('الرمز'),t.code || newRef('ITAX')),readOnly:!!t.code,maxLength:50}];
  const section=(type,title,hint,key,label)=>'<section class="stax-charges"><h3>'+E(title)+'</h3><p class="caption">'+E(hint)+'</p>'+
    '<div data-itpl-'+key+'></div><button type="button" class="btn small" data-itpl-add="'+type+'">'+I('plus')+E(label)+'</button></section>';
  const extra=list('categories',[...categories].filter(Boolean).map(value=>[value,value]))+
    targets.filter(key=>options[key].length>250).map(key=>list(key,options[key])).join('')+
    '<div class="stax-flags">'+checked(ctx,'disabled',tr('معطّل'),t.disabled)+'</div>'+
    section('row',tr('نسب الضريبة'),tr('اختر «غير منطبق» لاستبعاد الضريبة. أدخل صفرًا إذا كانت الضريبة تنطبق بنسبة صفرية.'),'rates',tr('إضافة حساب'))+
    section('assignment',tr('الأصناف والمجموعات'),tr('يمكنك اختيار القالب يدويًا أو ربطه بالأصناف حسب الفئة والتاريخ وصافي سعر الوحدة.'),'links',tr('إضافة ربط'))+
    '<section class="stax-preview"><h3>'+E(tr('معاينة الحساب'))+' · '+E(baseCurrency(state))+'</h3><div class="stax-sample">'+
    '<label>'+E(tr('المبلغ التجريبي'))+'<input data-itpl-net type="number" min="0" max="10000000000" step="'+
    (currencyPrecision(state)===3?'0.001':'0.01')+'" value="100"></label><p class="caption">'+
    E(tr('تظهر ضريبة كل حساب على حدة. تحدّد الفاتورة الحسابات المطبّقة.'))+'</p></div>'+
    '<div data-itpl-result class="stax-breakdown" aria-live="polite"></div></section>';
  dialog(t.code?tr('تعديل القالب'):tr('إضافة قالب'),tr('الشركة')+' · '+company(state)+' · '+baseCurrency(state),
    formHTML('acc-itpl-save',fields,extra,'class="stax-form" data-version="'+(t.version || 0)+'"'));
  mount({...ctx,accounts,options},document.getElementById('acc-itpl-save'),t);
}

function parseCsv(source,tr) {
  const text=source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trimEnd();
  const expected=headers(tr),templates=new Map();
  const cell=/(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/y;
  let head=true,row=[];
  for (;;) {
    const match=cell.exec(text);
    if (!match || row.length>=expected.length) throw RangeError();
    row.push((match[1]?.replaceAll('""','"') ?? match[2]).trim());
    if (match[3]===',') continue;
    if (row.length!==expected.length) throw RangeError();
    if (head) {
      if (row.some((v,i)=>v!==expected[i])) throw RangeError();
      head=false;
    } else {
      const [code,name,,disabled,account,rate,skip,...link]=row;
      if (!code || !['0','1'].includes(disabled)) throw RangeError();
      if (!templates.has(code)) templates.set(code,{kind,name,disabled:disabled==='1',rows:[],assignments:[]});
      const t=templates.get(code);
      if (name!==t.name || t.disabled!==(disabled==='1')) throw RangeError();
      if (account) {
        if (link.some(Boolean) || !['0','1'].includes(skip)) throw RangeError();
        t.rows.push({account,rate,notApplicable:skip==='1'});
      } else {
        if (rate || skip) throw RangeError();
        t.assignments.push(Object.fromEntries(assignmentKeys.map((key,i)=>[key,link[i]])));
      }
    }
    if (!match[3]) break;
    row=[];
  }
  return [...templates.values()];
}

function validateFile(data) {
  const text=(value,max=160)=>typeof value==='string' && value.length<=max;
  const amount=v=>typeof v==='string' && (!v || /^\d{1,11}(\.\d{1,6})?$/.test(v));
  if (data?.kind!==kind || !text(data.name) || !data.name.trim() ||
      (data.disabled!==undefined && typeof data.disabled!=='boolean') ||
      !Array.isArray(data.rows) || !data.rows.length || data.rows.length>limits.row ||
      data.rows.some(r=>!r || !text(r.account,12) || !r.account || !amount(r.rate) || Number(r.rate)>100 ||
        typeof r.notApplicable!=='boolean') ||
      !Array.isArray(data.assignments) || data.assignments.length>limits.assignment ||
      data.assignments.some(a=>!a || !text(a.item,50) || !text(a.itemGroup,50) || !!a.item===!!a.itemGroup ||
        !text(a.taxCategory) || !text(a.validFrom,10) || (a.validFrom && !/^20\d\d-\d\d-\d\d$/.test(a.validFrom)) ||
        !amount(a.minimumNetRate) || !amount(a.maximumNetRate))) throw RangeError();
}

function importTemplate(ctx) {
  const {tr,E,dialog}=ctx;
  dialog(tr('استيراد قالب'),tr('راجع بيانات القالب واختر حسابات الشركة قبل الحفظ.'),
    '<div class="field"><label for="itpl-file">'+E(tr('ملف القالب'))+' · JSON / CSV</label>'+
    '<input type="file" accept=".json,.csv,application/json,text/csv" id="itpl-file"></div>'+
    '<div id="itpl-pick"></div><div class="form-error" role="alert"></div>');
  const input=document.getElementById('itpl-file');
  const pick=document.getElementById('itpl-pick');
  input.addEventListener('change',async()=>{
    const file=input.files[0],panel=input.closest('dialog');
    pick.replaceChildren();
    if (!file) return;
    const error=panel.querySelector('.form-error');
    error.textContent='';
    let templates;
    try {
      if (file.size>1024*1024) throw RangeError();
      const text=await file.text();
      templates=/\.csv$/i.test(file.name)?parseCsv(text,tr):[JSON.parse(text)];
      if (!templates.length) throw RangeError();
      templates.forEach(validateFile);
    } catch {
      if (input.isConnected && input.files[0]===file)
        error.textContent=tr('اختر ملف JSON أو CSV صالحًا لقالب ضريبة الصنف.');
      return;
    }
    // A file can prefill a new record only. Never accept a target code or
    // revision from the source farm. Let the user inspect all links first.
    if (!input.isConnected || !panel.open || input.files[0]!==file) return;
    const load=({name,disabled,rows,assignments})=>editor(ctx,{name,disabled,rows,assignments});
    if (templates.length===1) return load(templates[0]);
    pick.innerHTML='<div class="field"><label for="itpl-source">'+E(tr('اسم القالب'))+'</label><select id="itpl-source">'+
      templates.map((t,i)=>'<option value="'+i+'">'+E(t.name)+'</option>').join('')+'</select></div>'+
      '<button type="button" class="btn small">'+E(tr('استيراد قالب'))+'</button>';
    pick.querySelector('button').onclick=()=>load(templates[pick.querySelector('select').value]);
  });
}

function showDocuments(ctx,t) {
  const {state,tr,E,table,dialog,btn}=ctx;
  const posted=new Set(state.invoices.map(bill=>bill.ref));
  const rows=documents(state).get(t.code) || [];
  dialog(tr('المستندات المرتبطة'),t.name,table(
    [tr('العملية'),tr('الفاتورة'),tr('التاريخ'),tr('الطرف'),tr('رقم الطلب'),tr('الإشعار')],
    rows.map(({event:e,delivery})=>[
      E(e.type==='sale'?tr('فاتورة مبيعات'):tr('فاتورة شراء')),
      btn(e.ref,posted.has(e.ref)?'acc-invoice':'detail',e.ref,'small ghost'),
      E(e.date),E(e.party),E(e.purchaseOrder || e.customerOrder || '—'),
      delivery?btn(delivery,e.type==='sale'?'acc-itpl-delivery':'acc-itpl-receipt',delivery,'small ghost'):'—',
    ]),{mobileLabels:true}));
}

export function open(ctx,action,code) {
  const {state,tr,E,dialog,download}=ctx;
  if (action==='acc-itpl-import') return importTemplate(ctx);
  if (action==='acc-itpl-new') return editor(ctx,{});
  if (action==='acc-itpl-receipt' || action==='acc-itpl-delivery')
    return deliveryDialog({...ctx,sales:{purchase:action==='acc-itpl-receipt'}},'delivery-view',code);
  const t=records(state).find(row=>row.code===code);
  if (!t) return;
  if (action==='acc-itpl-documents') return showDocuments(ctx,t);
  if (action==='acc-itpl-edit') return editor(ctx,t);
  if (action==='acc-itpl-copy') return editor(ctx,{rows:t.rows,assignments:t.assignments});
  if (action==='acc-itpl-csv') return exportRows(ctx,[t]);
  if (action==='acc-itpl-download') {
    const {name,disabled,rows,assignments}=t;
    return download('bayyad-item-tax-'+t.code+'.json',
      JSON.stringify({kind,name,disabled,rows,assignments},null,2),'application/json');
  }
  if (action==='acc-itpl-delete') {
    const message=t.assignments.length?tr('أزل روابط الأصناف والمجموعات قبل حذف قالب ضريبة الصنف.'):
      tr('هل تريد حذف القالب؟ لا يمكن حذف قالب مرتبط بفاتورة أو مسودة.');
    dialog(tr('حذف القالب'),t.name+' · '+t.code,
      '<form id="acc-itpl-delete" data-code="'+E(t.code)+'" data-version="'+t.version+'"><p>'+E(message)+'</p>'+
      '<div class="form-error" role="alert"></div><div class="form-foot"><button type="submit" class="btn danger"'+
      (t.assignments.length?' disabled':'')+'>'+E(tr('حذف القالب'))+'</button>'+
      '<button type="button" class="btn" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
  }
}
