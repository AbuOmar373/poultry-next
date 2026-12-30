import {invoiceTemplates,templateLabel} from '../../../../public/sales-tax-templates.js';
import {invoiceTax,taxRuleMatches} from '../../../../public/professional-tax.js';
import {partyTaxDetails,taxAddressFields} from '../../../../public/tax-rule-details.js';
import {matchesSearch} from '../../../../public/search-text.js';

const kind='tax-rule';
const groups=['customerGroup','supplierGroup'];
const rules=state=>(state.professional ?? []).filter(r=>r.kind===kind && !r.deleted);
const sources=state=>invoiceTemplates(state).filter(t=>['sale','purchase'].includes(t.appliesTo));
const company=state=>state.professional?.find(row=>row.kind==='company')?.name || state.name;
const groupFor=side=>side==='sale'?'customerGroup':'supplierGroup';
const status=(row,date,source)=>row.disabled || !source?'disabled':row.fromDate>date?'upcoming':row.toDate && row.toDate<date?'expired':'active';
const statuses=tr=>({active:tr('نشط'),disabled:tr('معطّل'),upcoming:tr('قادم'),expired:tr('منتهي')});
const sides=ctx=>[['sale',ctx.TYPE.sale],['purchase',ctx.TYPE.purchase]];
const templateSection=side=>side==='sale'?'sales-tax-template':'purchase-tax-template';
const fields=['name','appliesTo','template','priority','party','item',...groups,'taxCategory',
  ...taxAddressFields,'fromDate','toDate','useForShoppingCart','disabled'];
const placeNames=tr=>({City:tr('المدينة'),County:tr('المحافظة'),State:tr('المنطقة'),Zipcode:tr('الرمز البريدي'),Country:tr('الدولة')});
const addressText=(row,key)=>taxAddressFields.filter(k=>k.startsWith(key)).map(k=>row[k]).filter(Boolean).join(' · ');
const monthDate=ctx=>ctx.defaultDate?.('tax_template') || ctx.today?.() || '';

function headers(tr) {
  const places=placeNames(tr);
  return [tr('الرمز'),tr('الاسم'),tr('العملية'),tr('قالب ضريبة'),tr('الأولوية'),tr('الطرف'),tr('الصنف'),
    tr('مجموعة العملاء'),tr('مجموعة الموردين'),tr('الفئة الضريبية'),
    ...taxAddressFields.map(key=>(key.startsWith('billing')?tr('عنوان الفوترة'):tr('عنوان الشحن'))+
      ' · '+places[key.replace(/^(billing|shipping)/,'')]),
    tr('من تاريخ'),tr('إلى تاريخ'),tr('استخدام في سلة التسوق'),tr('معطّل')];
}

function findRows(ctx,templates) {
  const {params:p=new URLSearchParams(),state}=ctx;
  const date=monthDate(ctx);
  const rows=rules(state).filter(r=>
    (!p.get('trRef') || r.code===p.get('trRef')) &&
    (!p.get('stRef') || r.template===p.get('stRef')) &&
    (!p.get('stCategory') || r.taxCategory===p.get('stCategory')) &&
    (!p.get('stStatus') || status(r,date,templates.get(r.template))===p.get('stStatus')) &&
    (!p.get('trSide') || r.appliesTo===p.get('trSide')) &&
    matchesSearch(p.get('stTerm'),r.name,r.code,r.party,r.item,r.template,r.taxCategory,
      templates.get(r.template)?.name,groups.map(k=>r[k]),taxAddressFields.map(k=>r[k])));
  const order=p.get('stOrder');
  return rows.sort((a,b)=>(order==='recent'?(b.fromDate || '').localeCompare(a.fromDate || ''):
    order==='name'?0:b.priority-a.priority) || a.name.localeCompare(b.name,undefined,{numeric:true}));
}

function filters(ctx,templates) {
  const {tr,E,params:p,view,link,state}=ctx;
  const select=(key,title,values,all=true)=>'<label>'+E(title)+'<select name="'+key+'">'+
    (all?'<option value="">'+E(tr('الكل'))+'</option>':'')+values.map(([value,label])=>
      '<option value="'+E(value)+'"'+(p.get(key)===value?' selected':'')+'>'+E(label)+'</option>').join('')+'</select></label>';
  const categories=[...new Set(rules(state).map(r=>r.taxCategory).filter(Boolean))];
  return '<form id="acc-trule-filters" class="stax-filters"><input type="hidden" name="section" value="tax-rule">'+
    '<label>'+E(tr('بحث'))+'<input type="search" name="stTerm" maxlength="160" value="'+E(p.get('stTerm') || p.get('trRef') || '')+
    '" placeholder="'+E(tr('القاعدة أو الطرف أو العنوان'))+'"></label>'+
    select('trSide',tr('العملية'),sides(ctx))+select('stStatus',tr('الحالة'),Object.entries(statuses(tr)))+
    select('stRef',tr('قالب ضريبة'),[...templates].map(([key,t])=>[key,t.name+' · '+key]))+
    select('stCategory',tr('الفئة الضريبية'),categories.map(c=>[c,c]))+
    select('stOrder',tr('الترتيب'),[['priority',tr('الأولوية')],['name',tr('الاسم')],['recent',tr('الأحدث أولًا')]],false)+
    '<div class="actions"><button class="btn small" type="submit">'+E(tr('تطبيق'))+'</button>'+
    link(view,tr('مسح الفلاتر'),{section:kind},'btn small ghost')+'</div></form>';
}

function card(ctx,row,source) {
  const {btn,E,tr,view,link,TYPE}=ctx;
  const key=status(row,monthDate(ctx),source),sale=row.appliesTo==='sale';
  const group=row[groupFor(row.appliesTo)];
  const info=(label,value)=>value?'<div><dt>'+E(label)+'</dt><dd>'+E(value)+'</dd></div>':'';
  const action=(op,label,cls='small')=>btn(label,'acc-trule-'+op,row.code,cls);
  const target=link(view,source?templateLabel(source,tr):row.template+' · '+tr('غير متاح'),{section:templateSection(row.appliesTo),stRef:row.template},'acc-link');
  return '<article class="panel stax-card" data-trule-row="'+E(row.code)+'"><header><div><h3>'+E(row.name)+'</h3>'+
    '<small>'+E(TYPE[row.appliesTo])+' · <bdi>'+E(row.code)+'</bdi> · '+E(tr('الأولوية'))+' '+E(row.priority)+'</small></div>'+
    '<span class="stax-badge '+key+'">'+E(statuses(tr)[key])+'</span></header><dl><div><dt>'+E(tr('قالب ضريبة'))+
    '</dt><dd>'+target+'</dd></div>'+info(tr('فترة السريان'),(row.fromDate || '—')+' – '+(row.toDate || tr('مفتوح')))+
    info(tr('الطرف'),row.party || (!group && tr('الكل')))+info(sale?tr('مجموعة العملاء'):tr('مجموعة الموردين'),group)+
    info(tr('الصنف'),row.item)+info(tr('الفئة الضريبية'),row.taxCategory)+
    info(tr('عنوان الفوترة'),addressText(row,'billing'))+info(tr('عنوان الشحن'),addressText(row,'shipping'))+
    info(tr('استخدام في سلة التسوق'),row.useForShoppingCart===false?tr('لا'):tr('نعم'))+'</dl><div class="actions">'+
    btn(tr('تعديل'),'acc-ptax-tax-rule',row.code,'small')+action('copy',tr('نسخ'))+action('test',tr('اختبار القاعدة'))+
    link(sale?'sales-invoices':'purchase-invoices',sale?tr('فواتير المبيعات'):tr('فواتير المشتريات'),{trRef:row.code},'btn small ghost')+
    '</div><details><summary>'+E(tr('خيارات إضافية'))+'</summary><div class="actions">'+
    link(view,tr('رابط القاعدة'),{section:kind,trRef:row.code},'btn small')+
    action('download',tr('تنزيل القاعدة')+' · JSON')+action('delete',tr('حذف القاعدة'),'small danger')+'</div></details></article>';
}

export function render(ctx,exporting) {
  const {state,tr,E,btn,panel,csv,link,view,I}=ctx;
  const templates=new Map(sources(state).map(t=>[t.ref,t]));
  const rows=findRows(ctx,templates);
  if (exporting) return csv(kind,headers(tr),rows.map(row=>[row.code,...fields.map(key=>
    key==='disabled'?Number(!!row.disabled):key==='useForShoppingCart'?Number(row[key]!==false):row[key] ?? '')]));
  const tools=btn(tr('إضافة قاعدة'),'acc-ptax-tax-rule','','primary','plus')+
    btn(tr('اختبار القواعد'),'acc-trule-preview','','small')+btn(tr('استيراد قاعدة'),'acc-trule-import','','small');
  const title=tr('القواعد الضريبية')+' · '+rows.length;
  const intro=panel(title,company(state)+' · '+monthDate(ctx),rules(state).length?filters(ctx,templates):'',tools);
  const cards='<div class="stax-cards">'+rows.map(row=>card(ctx,row,templates.get(row.template))).join('')+'</div>';
  const empty=rules(state).length?'<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<div class="panel stax-start"><span>'+I('percent')+'</span><div><h3>'+E(tr('اختيار القالب تلقائيًا'))+'</h3><p>'+
    E(tr('تُطبّق القاعدة الأكثر تطابقًا مع الفاتورة، ثم الأعلى أولوية.'))+'</p></div></div>';
  return '<div class="stax-desk trule-desk">'+intro+(!templates.size?'<div class="actions">'+
    link(view,tr('قالب ضريبة المبيعات'),{section:'sales-tax-template'},'btn small')+
    link(view,tr('قالب ضريبة المشتريات'),{section:'purchase-tax-template'},'btn small')+'</div>':'')+(rows.length?cards:empty)+'</div>';
}

export function payload(form,raw) {
  const deletion=form.id==='acc-trule-delete';
  const {code,disabled,useForShoppingCart,...values}=raw;
  values.disabled=disabled==='yes';
  values.useForShoppingCart=!!useForShoppingCart;
  if (values.appliesTo) {
    const scope=groupFor(values.appliesTo);
    for (const key of groups) if (key!==scope || values.party?.trim()) delete values[key];
  }
  return ['accounting/professional',{kind,code:deletion?form.dataset.code:code,version:Number(form.dataset.version),
    values:deletion?{deleted:true}:values}];
}

function nextCode(ctx) {
  const prefix='ACC-TAX-RULE-'+monthDate(ctx).slice(0,4)+'-';
  let last=0;
  for (const row of ctx.state.professional ?? []) {
    if (row.kind!==kind || !row.code.startsWith(prefix)) continue;
    const serial=row.code.slice(prefix.length);
    if (/^\d{5,9}$/.test(serial)) last=Math.max(last,Number(serial));
  }
  return prefix+String(last+1).padStart(5,'0');
}

function editor(ctx,row,testing=false) {
  const {tr,E,dialog,sf,tf,nf,df,field,state,formHTML}=ctx;
  const templates=sources(state);
  const side=row.appliesTo || templates[0]?.appliesTo || 'sale';
  const choices=type=>templates.filter(t=>t.appliesTo===type).map(t=>[t.ref,templateLabel(t,tr)+' · '+t.ref]);
  const party={...tf('party',tr('الطرف'),row.party,false),partyType:kind,partyKey:row.partyKey};
  const items=state.items.filter(i=>!i.disabled || i.code===row.item).map(i=>[i.code,i.code+' · '+i.name]);
  const day=(key,label,value,required=false)=>({...df(key,label,value,required),min:'2000-01-01',max:'2099-12-31'});
  const list=(key,label)=>({...tf(key,label,row[key],false),list:'trule-'+key,maxLength:key==='taxCategory'?160:120});
  const start=testing?[day('date',tr('تاريخ الفاتورة'),row.fromDate || monthDate(ctx),true)]:
    [tf('name',tr('الاسم'),row.name),{...tf('code',tr('الرمز'),row.code || nextCode(ctx)),readOnly:!!row.code,maxLength:50}];
  const controls=[...start,sf('appliesTo',tr('العملية'),sides(ctx),side),
    ...(testing?[]:[sf('template',tr('قالب ضريبة'),choices(side),row.template),
      {...nf('priority',tr('الأولوية'),row.priority ?? 1,'1'),max:9999},
      sf('disabled',tr('الحالة'),[['no',tr('نشط')],['yes',tr('معطّل')]],row.disabled?'yes':'no'),
      day('fromDate',tr('من تاريخ'),row.fromDate),day('toDate',tr('إلى تاريخ'),row.toDate)]),
    party,sf('item',tr('الصنف'),items,row.item,false),
    list('customerGroup',tr('مجموعة العملاء')),list('supplierGroup',tr('مجموعة الموردين')),
    list('taxCategory',tr('الفئة الضريبية')),
    ...(testing?[{...sf('useForShoppingCart',tr('استخدام في سلة التسوق'),[['yes',tr('نعم')],['no',tr('لا')]],
      row.code?row.useForShoppingCart===false?'no':'yes':'',false),emptyLabel:tr('الكل')}]:[])];
  const hints=[...rules(state),...templates,...(state.events ?? [])];
  const lists=[...groups,'taxCategory'].map(k=>{
    const options=new Set(hints.map(r=>r[k]).filter(Boolean));
    if (k==='taxCategory') for (const i of state.items) {
      if (i.salesTaxCategory) options.add(i.salesTaxCategory);
      if (i.purchaseTaxCategory) options.add(i.purchaseTaxCategory);
    }
    return '<datalist id="trule-'+k+'">'+[...options].map(v=>'<option value="'+E(v)+'"></option>').join('')+'</datalist>';
  }).join('');
  const places=placeNames(tr);
  const address=(prefix,label)=>'<details class="trule-address"'+(addressText(row,prefix)?' open':'')+'><summary>'+E(label)+
    '</summary><div class="stax-scope">'+taxAddressFields.filter(k=>k.startsWith(prefix)).map(k=>
      field({...tf(k,places[k.slice(prefix.length)],row[k],false),maxLength:120})).join('')+'</div></details>';
  const extra=lists+'<p class="caption">'+E(tr('اترك الحقول الاختيارية فارغة للتعميم. اكتب تسلسل المجموعة مثل الجملة / المتاجر.'))+'</p>'+
    (testing?'':'<div class="stax-flags"><label class="stax-check"><input type="checkbox" name="useForShoppingCart"'+
      (row.useForShoppingCart===false?'':' checked')+'>'+E(tr('استخدام في سلة التسوق'))+'</label></div>')+
    address('billing',tr('عنوان الفوترة'))+address('shipping',tr('عنوان الشحن'))+
    '<section class="stax-preview"><h3>'+E(testing?tr('نتيجة المطابقة'):tr('قالب ضريبة'))+'</h3>'+
    '<div data-trule-result aria-live="polite"></div></section>';
  const id=testing?'acc-trule-preview':'acc-ptax-tax-rule';
  const html=testing?'<form id="'+id+'" class="stax-form trule-form"><div class="form-grid">'+controls.map(field).join('')+
    '</div>'+extra+'<div class="form-foot"><button class="btn" type="button" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>':
    formHTML(id,controls,extra,'class="stax-form trule-form" data-version="'+(row.version || 0)+'"');
  dialog(testing?tr('اختبار القواعد'):row.code?tr('تعديل القاعدة'):tr('إضافة قاعدة'),tr('الشركة')+' · '+company(state),html);
  const form=document.getElementById(id),f=form.elements;
  const output=form.querySelector('[data-trule-result]');
  const autofill=new Map();
  let lastParty='';
  const refresh=target=>{
    const type=f.appliesTo.value,party=f.party.value.trim(),partyKey=form.partyPicker?.selected()?.key;
    const date=f.date?.value || f.fromDate?.value || monthDate(ctx);
    if (target===f.party && lastParty!==party) {
      lastParty=party;
      for (const [key,value] of autofill) if (f[key].value===value) f[key].value='';
      autofill.clear();
      const info=party && partyTaxDetails(state,{type,party,partyKey,date});
      if (info) for (const key of [...taxAddressFields,'taxCategory',...(testing?groups:[])]) {
        if (info[key] && !f[key].value) {
          f[key].value=info[key];
          autofill.set(key,info[key]);
          const details=f[key].closest('details');
          if (details) details.open=true;
        }
      }
    }
    for (const key of groups) {
      f[key].disabled=groupFor(type)!==key || (!testing && !!party);
      if (!testing && party) f[key].value='';
      f[key].closest('.field').hidden=f[key].disabled;
    }
    if (testing) {
      const raw=Object.fromEntries(new FormData(form));
      const header={...raw,partyKey,type};
      const found=invoiceTax(state,header);
      const matches=taxRuleMatches(state,header);
      output.innerHTML='<strong>'+E(found?found.name+' · '+found.code:tr('لا توجد قاعدة مطابقة'))+'</strong>'+
        (found?.source?'<p>'+E(templateLabel(found.source,tr))+'</p>':'')+
        (matches.length?'<ol>'+matches.map(m=>'<li>'+E(m.name)+' · '+E(tr('الأولوية'))+' '+E(m.priority)+'</li>').join('')+'</ol>':'');
      return;
    }
    const source=templates.find(t=>t.appliesTo===type && t.ref===f.template.value);
    const min=source?.date || '2000-01-01';
    f.fromDate.min=min;
    f.toDate.min=f.fromDate.value || min;
    f.toDate.setCustomValidity(f.toDate.value && f.toDate.value<f.toDate.min?tr('راجع فترة سريان الضريبة.'):'');
    output.innerHTML=source?'<strong>'+E(templateLabel(source,tr))+'</strong> · '+E(tr('من تاريخ'))+' '+E(min)+
      '<p>'+E(tr('تُطبّق القاعدة الأكثر تطابقًا مع الفاتورة، ثم الأعلى أولوية.'))+'</p>':
      '<p>'+E(choices(type).length?tr('اختر قالب الضريبة.'):tr('أنشئ قالب ضريبة لهذه العملية أولًا.'))+'</p>';
  };
  form.addEventListener('input',({target})=>{
    if (target===f.appliesTo) {
      f.party.value='';
      for (const k of [...groups,...taxAddressFields,'taxCategory']) f[k].value='';
      lastParty='';
      autofill.clear();
      if (!testing) {
        f.template.replaceChildren(new Option(tr('— اختر —'),''),...choices(f.appliesTo.value).map(([v,l])=>new Option(l,v)));
        f.template.dispatchEvent(new Event('input',{bubbles:true}));
      }
    }
    refresh(target);
  });
  form.addEventListener('invalid',({target})=>{
    const details=target.closest('details');
    if (details) details.open=true;
  },true);
  refresh();
}

// The register can contain several rules. Choose one to inspect before
// saving it with a fresh code and revision in the current company.
function parseCsv(text,tr) {
  const titles=headers(tr),records=[];
  const cell=/(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/y;
  const content=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trimEnd();
  let row=[],head=true;
  for (;;) {
    const m=cell.exec(content);
    if (!m || row.length>=titles.length) throw RangeError();
    row.push((m[1]?.replaceAll('""','"') ?? m[2]).trim());
    if (m[3]===',') continue;
    if (row.length!==titles.length) throw RangeError();
    if (head) {
      if (row.some((v,i)=>v!==titles[i])) throw RangeError();
      head=false;
    } else {
      const record=Object.fromEntries(fields.map((key,i)=>[key,row[i+1]]));
      for (const key of ['disabled','useForShoppingCart']) {
        if (!['0','1'].includes(record[key])) throw RangeError();
        record[key]=record[key]==='1';
      }
      records.push(record);
    }
    if (!m[3]) return records;
    row=[];
  }
}

function valid(row) {
  const flag=key=>typeof row[key]==='boolean';
  return row && typeof row.name==='string' && row.name.trim() && row.template && ['sale','purchase'].includes(row.appliesTo) &&
    /^\d{1,4}$/.test(String(row.priority)) && flag('disabled') && flag('useForShoppingCart') &&
    fields.filter(k=>!['priority','disabled','useForShoppingCart'].includes(k)).every(k=>{
      const v=row[k] ?? '';
      return typeof v==='string' && v.length<=([...groups,...taxAddressFields].includes(k)?120:160) &&
        (!k.endsWith('Date') || !v || /^20\d\d-\d\d-\d\d$/.test(v));
    });
}

function importRule(ctx) {
  const {dialog,tr,E}=ctx;
  dialog(tr('استيراد قاعدة'),tr('راجع القالب والشروط قبل الحفظ.'),
    '<div class="field"><label for="trule-file">'+E(tr('ملف القاعدة'))+' · JSON / CSV</label>'+
    '<input type="file" accept=".json,.csv,application/json,text/csv" id="trule-file"></div>'+
    '<div id="trule-pick"></div><div class="form-error" role="alert"></div>');
  const input=document.getElementById('trule-file');
  const pick=document.getElementById('trule-pick');
  input.addEventListener('change',async()=>{
    const file=input.files[0],panel=input.closest('dialog');
    if (!file) return;
    const error=panel.querySelector('.form-error');
    error.textContent='';
    pick.replaceChildren();
    let data;
    try {
      if (file.size>1024*1024) throw RangeError();
      const text=await file.text();
      if (/\.csv$/i.test(file.name)) data=parseCsv(text,tr);
      else {
        const record=JSON.parse(text);
        if (record?.kind!==kind) throw RangeError();
        data=[record];
      }
      if (!data.length || !data.every(valid)) throw RangeError();
    } catch {
      if (input.isConnected && input.files[0]===file) error.textContent=tr('اختر ملف JSON أو CSV صالحًا للقاعدة الضريبية.');
      return;
    }
    if (!input.isConnected || !panel.open || input.files[0]!==file) return;
    const load=r=>editor(ctx,Object.fromEntries(fields.map(key=>[key,r[key]])));
    if (data.length===1) return load(data[0]);
    pick.innerHTML='<div class="field"><label for="trule-source">'+E(tr('الاسم'))+'</label><select id="trule-source">'+
      data.map((r,i)=>'<option value="'+i+'">'+E(r.name)+'</option>').join('')+'</select></div>'+
      '<button type="button" class="btn small">'+E(tr('استيراد قاعدة'))+'</button>';
    pick.querySelector('button').onclick=()=>load(data[pick.querySelector('select').value]);
  });
}

export function open(ctx,action,code) {
  const {state,E,tr,dialog,download}=ctx;
  const row=code && rules(state).find(r=>r.code===code);
  if (action==='acc-trule-import') return importRule(ctx);
  if (action==='acc-trule-preview') return editor(ctx,{},true);
  if (action==='acc-ptax-tax-rule' && !code) {
    const t=sources(state).find(t=>t.ref===ctx.params?.get('stRef'));
    return editor(ctx,{appliesTo:t?.appliesTo || ctx.params?.get('trSide'),template:t?.ref});
  }
  if (!row) return;
  if (action==='acc-ptax-tax-rule') return editor(ctx,row);
  if (action==='acc-trule-test') return editor(ctx,row,true);
  if (action==='acc-trule-copy') return editor(ctx,{...row,name:'',version:0,code:''});
  if (action==='acc-trule-download') {
    const values=Object.fromEntries(fields.map(key=>[key,row[key]]));
    values.useForShoppingCart??=true;
    return download('bayyad-tax-rule-'+row.code+'.json',JSON.stringify({kind,...values},null,2),'application/json');
  }
  if (action==='acc-trule-delete') dialog(tr('حذف القاعدة'),row.name+' · '+row.code,
    '<form id="acc-trule-delete" data-code="'+E(row.code)+'" data-version="'+row.version+'"><p>'+
    E(tr('هل تريد حذف القاعدة؟ لا يمكن حذف قاعدة مرتبطة بفاتورة أو مسودة.'))+'</p>'+
    '<div class="form-error" role="alert"></div><div class="form-foot"><button type="submit" class="btn danger">'+
    E(tr('حذف القاعدة'))+'</button><button type="button" class="btn" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
}
