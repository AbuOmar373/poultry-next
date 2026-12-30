import {taxCategoryKey as norm} from '../../../../public/sales-tax-templates.js';
import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {focusDialogField} from '../../../../public/dialog-focus.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {matchesSearch} from '../../../../public/search-text.js';
import {withholdingAccounts,withholdingQuote} from '../../../../public/withholding-categories.js';
import {withholdingHistory} from '../../../../public/withholding-history.js';
import {invoiceParties} from '../parties/statements.js';

const kind='tax-withholding-category';
const categories=state=>(state.professional ?? []).filter(c=>c.kind===kind && !c.deleted);
// Keep the fixed-rate report for farms that haven't created categories.
// A filtered category export must never fall back to unrelated templates.
export function useCategoryExport({state,params}) {
  return categories(state).length>0 || ['stStatus','stRef','stCategory','stTerm'].some(key=>params.get(key));
}
const company=state=>state.professional?.find(c=>c.kind==='company')?.name || state.name;
const accountName=(state,code)=>state.accounts?.[code]?.[0] || state.chartOfAccounts.find(a=>a.code===code)?.name || code;
const monthDate=ctx=>ctx.defaultDate?.('tax_template') || ctx.today?.() || '';
const statuses=tr=>({active:tr('نشط'),disabled:tr('معطّل'),upcoming:tr('قادم'),expired:tr('منتهي')});
const bases=tr=>({net:tr('صافي المبلغ'),gross:tr('إجمالي المبلغ')});
const sides=tr=>({supplier:tr('مورد'),customer:tr('عميل')});
const partySide=side=>side==='supplier'?'ap':'ar';
const flags=tr=>({
  roundOff:tr('تقريب الاستقطاع إلى أقرب عدد صحيح'),
  taxOnExcess:tr('استقطاع المبلغ الزائد عن الحد التراكمي فقط'),
  disableCumulativeThreshold:tr('تعطيل الحد التراكمي'),
  disableTransactionThreshold:tr('تعطيل حد العملية'),
});
const rateKeys=['fromDate','toDate','group','rate','singleThreshold','cumulativeThreshold'];
const partyKeys=['side','party','group'];
const decimal=v=>String(v ?? '').replace(/^\./,'0.').replace(/\.$/,'');
const groupLabel=(tr,group)=>group || tr('افتراضي');
const limits={rate:50,association:500};

function status(row,date) {
  if (row.disabled) return 'disabled';
  if (row.rates.some(r=>r.fromDate<=date && r.toDate>=date)) return 'active';
  return row.rates.some(r=>r.fromDate>date)?'upcoming':'expired';
}

function filters(ctx,rows) {
  const {tr,E,params:p,view,link}=ctx;
  const select=(name,title,values)=>'<label>'+E(title)+'<select name="'+name+'"><option value="">'+E(tr('الكل'))+
    '</option>'+values.map(([value,label])=>'<option value="'+E(value)+'"'+(p.get(name)===value?' selected':'')+'>'+
      E(label)+'</option>').join('')+'</select></label>';
  const groups=[...new Set(rows.flatMap(c=>c.rates.map(r=>r.group)).filter(Boolean))];
  return '<form id="acc-wh-filters" class="stax-filters"><input type="hidden" name="section" value="'+kind+'">'+
    '<label>'+E(tr('بحث'))+'<input type="search" name="stTerm" maxlength="160" value="'+E(p.get('stTerm') || p.get('stRef') || '')+
    '" placeholder="'+E(tr('الفئة أو الحساب أو الطرف'))+'"></label>'+
    select('stStatus',tr('الحالة'),Object.entries(statuses(tr)))+
    select('stCategory',tr('مجموعة الاستقطاع'),groups.map(g=>[g,g]))+
    '<div class="actions"><button class="btn small" type="submit">'+E(tr('تطبيق'))+'</button>'+
    link(view,tr('مسح الفلاتر'),{section:kind},'btn small ghost')+'</div></form>';
}

function linked(ctx,row,parties) {
  const {tr,E,link}=ctx;
  if (!row.associations?.length) return '';
  return '<details class="wh-parties"><summary>'+E(tr('الأطراف المرتبطة'))+' · '+row.associations.length+
    '</summary>'+row.associations.map(({party,side,group})=>{
      const list=parties[side].filter(p=>p.party===party);
      const label=list.length===1?link(side==='supplier'?'suppliers':'customers',party,{party:list[0].key},'acc-link'):E(party);
      return '<p>'+E(sides(tr)[side])+' · '+label+' · '+E(groupLabel(tr,group))+'</p>';
    }).join('')+'</details>';
}

function card(ctx,row,parties,count) {
  const {state,tr,E,btn,link,view}=ctx;
  const action=(name,label,cls='small')=>btn(label,'acc-wh-'+name,row.code,cls);
  const date=monthDate(ctx),key=status(row,date);
  const summary=Object.entries(flags(tr)).filter(([k])=>row[k]).map(([,label])=>label).join(' · ');
  const amount=(value,off)=>off?'—':E(value || '0');
  const rates=row.rates.map((r,i)=>'<li><span class="stax-index">'+(i+1)+'</span><div><strong>'+
    E(groupLabel(tr,r.group))+'</strong><small><bdi>'+E(r.fromDate)+' – '+E(r.toDate)+'</bdi></small></div>'+
    '<bdi>'+E(r.rate)+'%</bdi><small class="stax-tags">'+E(tr('حد العملية'))+' '+amount(r.singleThreshold,row.disableTransactionThreshold)+
    ' · '+E(tr('الحد التراكمي'))+' '+amount(r.cumulativeThreshold,row.disableCumulativeThreshold)+'</small></li>').join('');
  return '<article class="panel stax-card" data-wh-code="'+E(row.code)+'"><header><div><h3>'+E(row.name)+'</h3>'+
    '<small><bdi>'+E(row.code)+'</bdi> · '+E(bases(tr)[row.basis])+' · '+E(baseCurrency(state))+'</small></div>'+
    '<span class="stax-badge '+key+'">'+E(statuses(tr)[key])+'</span></header>'+
    '<p class="wh-account">'+E(tr('حساب الاستقطاع'))+' · <bdi>'+E(row.account)+'</bdi> '+E(accountName(state,row.account))+'</p>'+
    (summary?'<small>'+E(summary)+'</small>':'')+'<ol>'+rates+'</ol><div class="actions">'+action('edit',tr('تعديل'))+
    action('copy',tr('نسخ'))+(row.disabled?'':action('test',tr('تجربة الاستقطاع')))+
    (count?action('documents',tr('المستندات المرتبطة')+' · '+count):'')+'</div>'+linked(ctx,row,parties)+
    '<details><summary>'+E(tr('خيارات إضافية'))+'</summary><div class="actions">'+
    link(view,tr('رابط الفئة'),{section:kind,stRef:row.code},'btn small')+
    action('download',tr('تنزيل الفئة')+' · JSON')+action('delete',tr('حذف الفئة'),'small danger')+'</div></details></article>';
}

const source=e=>e.withholdingCategory || e.postedWithholding?.category;

export function render(ctx,exporting) {
  const {state,params:p,tr,E,panel,btn,I}=ctx;
  const all=categories(state),date=monthDate(ctx);
  const rows=all.filter(c=>(!p.get('stStatus') || status(c,date)===p.get('stStatus')) &&
    (!p.get('stRef') || p.get('stRef')===c.code) && (!p.get('stCategory') || c.rates.some(r=>p.get('stCategory')===r.group)) &&
    matchesSearch(p.get('stTerm'),c.code,c.name,c.account,accountName(state,c.account),c.rates.map(r=>r.group),
      (c.associations ?? []).map(a=>a.party))).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}));
  if (exporting) return exportRows(ctx,rows);
  const parties={supplier:invoiceParties(state,'ap'),customer:invoiceParties(state,'ar')};
  const counts=new Map();
  for (const e of state.events ?? []) if (source(e)) counts.set(source(e),(counts.get(source(e)) || 0)+1);
  const tools=btn(tr('إضافة فئة'),'acc-wh-new','','primary','plus')+btn(tr('استيراد فئة'),'acc-wh-import','','small');
  const intro=panel(tr('فئات الاستقطاع الضريبي')+' · '+rows.length,company(state)+' · '+date,all.length?filters(ctx,all):'',tools);
  const cards='<div class="stax-cards">'+rows.map(c=>card(ctx,c,parties,counts.get(c.code))).join('')+'</div>';
  const empty=all.length?'<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<div class="panel stax-start"><span>'+I('percent')+'</span><div><h3>'+E(tr('الاستقطاع حسب الفترة والمجموعة'))+'</h3>'+
    '<p>'+E(tr('حدّد الحساب والنسبة وحدود الاستقطاع، ثم اربط الفئة بالمورد أو العميل.'))+'</p></div></div>';
  return '<div class="stax-desk wh-desk">'+intro+(rows.length?cards:empty)+'</div>';
}
const rows=(form,type)=>[...form.querySelectorAll('[data-wh-row="'+type+'"]')];
function read(form,type) {
  const rates=type==='rate',keys=rates?rateKeys:partyKeys;
  return rows(form,type).map((el,i)=>Object.fromEntries(keys.map(key=>{
    const value=form.elements[(rates?'r':'a')+i+'_'+key].value;
    if (key==='rate') return [key,decimal(value)];
    return [key,['singleThreshold','cumulativeThreshold'].includes(key)?decimal(value) || '0':value.trim()];
  })));
}

export function payload(form,raw) {
  const del=form.id==='acc-wh-delete';
  const values=del?{deleted:true}:{name:raw.name,account:raw.account,basis:raw.basis,disabled:!!raw.disabled,
    taxOnExcess:!!raw.taxOnExcess,roundOff:!!raw.roundOff,disableCumulativeThreshold:!!raw.disableCumulativeThreshold,
    disableTransactionThreshold:!!raw.disableTransactionThreshold,rates:read(form,'rate'),associations:read(form,'association')};
  return ['accounting/professional',{kind,code:del?form.dataset.code:raw.code,version:Number(form.dataset.version),values}];
}

function editor(ctx,row) {
  const {tr,E,I,state,tf,nf,sf,df,field,dialog,formHTML,newRef}=ctx;
  const accounts=withholdingAccounts(state.chartOfAccounts).map(a=>[a.code,a.code+' · '+accountName(state,a.code)]);
  const options=flags(tr),digits=currencyPrecision(state);
  const fields=[tf('name',tr('اسم الفئة'),row.name),
    {...tf('code',tr('الرمز'),row.code || newRef('WHT')),readOnly:!!row.code,maxLength:50},
    sf('basis',tr('أساس الاستقطاع'),Object.entries(bases(tr)),row.basis || 'net'),
    sf('account',tr('حساب الاستقطاع'),accounts,row.account || 'WH1')];
  const check=(key,label)=>'<label class="stax-check"><input type="checkbox" name="'+key+'"'+(row[key]?' checked':'')+'>'+E(label)+'</label>';
  const section=(type,title,text,label)=>'<section class="stax-charges"><h3>'+E(title)+'</h3><p class="caption">'+E(text)+
    '</p><div data-wh-list="'+type+'"></div><button type="button" class="btn small" data-wh-add="'+type+'">'+I('plus')+E(label)+'</button></section>';
  const list=(key,values)=>'<datalist id="wh-'+key+'">'+[...new Set(values)].filter(Boolean).map(v=>'<option value="'+E(v)+'"></option>').join('')+'</datalist>';
  const extra=Object.keys(sides(tr)).map(s=>list(s,invoiceParties(state,partySide(s)).map(p=>p.party))).join('')+
    '<datalist id="wh-groups"></datalist><div class="stax-flags">'+Object.entries(options).map(([k,v])=>check(k,v)).join('')+
    check('disabled',tr('معطّل'))+'</div>'+section('rate',tr('نسب الاستقطاع'),
      tr('أضف فترة لكل نسبة ومجموعة. اترك المجموعة فارغة للنسبة الافتراضية. أدخل الحدود بعملة الشركة.'),tr('إضافة نسبة'))+
    section('association',tr('الأطراف المرتبطة'),tr('اختر الطرف ومجموعته لاقتراح الفئة تلقائيًا.'),tr('إضافة طرف'));
  dialog(row.code?tr('تعديل الفئة'):tr('إضافة فئة'),tr('الشركة')+' · '+company(state)+' · '+baseCurrency(state),
    formHTML('acc-wh-save',fields,extra,'class="stax-form" data-version="'+(row.version || 0)+'"'));
  const form=document.getElementById('acc-wh-save'),f=form.elements;
  const year=monthDate(ctx).slice(0,4);
  const fresh=()=>({fromDate:year+'-01-01',toDate:year+'-12-31',group:'',rate:'',singleThreshold:'0',cumulativeThreshold:'0'});
  const add=type=>form.querySelector('[data-wh-add="'+type+'"]');
  const op=(type,label)=>'<button type="button" class="btn small ghost" data-wh-op="'+type+'">'+E(label)+'</button>';
  const group=(prefix,value)=>field({...tf(prefix+'group',tr('مجموعة الاستقطاع'),value,false),list:'wh-groups'});
  function rate(r,i) {
    const k='r'+i+'_';
    const date=(key,label)=>field({...df(k+key,label,r[key]),min:'2000-01-01',max:'2099-12-31'});
    const threshold=(key,label)=>field({...nf(k+key,label,r[key]),required:false});
    return '<section data-wh-row="rate"><header><span class="stax-index">'+(i+1)+'</span><div class="actions">'+
      op('copy',tr('نسخ'))+op('remove',tr('حذف'))+'</div></header><div class="wh-inputs">'+date('fromDate',tr('من تاريخ'))+
      date('toDate',tr('إلى تاريخ'))+group(k,r.group)+field({...nf(k+'rate',tr('نسبة الاستقطاع')+' (%)',r.rate,'0.01'),max:99.99})+
      threshold('singleThreshold',tr('حد العملية'))+threshold('cumulativeThreshold',tr('الحد التراكمي'))+'</div></section>';
  }
  function party(a,i) {
    const k='a'+i+'_';
    return '<section data-wh-row="association">'+field(sf(k+'side',tr('نوع الطرف'),Object.entries(sides(tr)),a.side))+
      field({...tf(k+'party',tr('الطرف'),a.party),list:'wh-'+a.side})+group(k,a.group)+op('remove',tr('حذف'))+'</section>';
  }
  function draw(type,data) {
    const container=form.querySelector('[data-wh-list="'+type+'"]');
    container.innerHTML=data.map(type==='rate'?rate:party).join('');
    add(type).disabled=data.length>=limits[type];
    if (type==='rate') for (const el of rows(form,type)) {
      el.querySelector('[data-wh-op=remove]').disabled=data.length===1;
      el.querySelector('[data-wh-op=copy]').disabled=add(type).disabled;
    }
  }
  function validate() {
    const groups=new Set(categories(state).flatMap(c=>c.rates.map(r=>r.group)));
    const rates=rows(form,'rate'),validGroups=new Set(),periods=new Map();
    rates.forEach((_,i)=>{
      const input=key=>f['r'+i+'_'+key];
      const from=input('fromDate'),to=input('toDate'),g=input('group');
      const single=input('singleThreshold'),cumulative=input('cumulativeThreshold');
      single.readOnly=f.disableTransactionThreshold.checked;
      cumulative.readOnly=f.disableCumulativeThreshold.checked;
      if (single.readOnly) single.value='0';
      if (cumulative.readOnly) cumulative.value='0';
      const limit=minorUnits(decimal(cumulative.value),digits);
      cumulative.setCustomValidity(limit && limit<minorUnits(decimal(single.value),digits)?
        tr('الحد التراكمي أصغر من حد العملية.'):'');
      const key=norm(g.value),previous=periods.get(key) || [];
      const overlap=previous.some(([a,b])=>a<to.value && b>from.value);
      to.setCustomValidity(from.value && to.value && from.value>=to.value?tr('يجب أن يكون تاريخ النهاية بعد تاريخ البداية.'):
        overlap?tr('تتداخل فترتان للمجموعة نفسها.'):'');
      if (from.value && to.value) previous.push([from.value,to.value]);
      periods.set(key,previous);
      validGroups.add(key);
      groups.add(g.value.trim());
    });
    form.querySelector('#wh-groups').innerHTML=[...groups].filter(Boolean).map(v=>'<option value="'+E(v)+'"></option>').join('');
    const seen=new Set();
    rows(form,'association').forEach((_,i)=>{
      const side=f['a'+i+'_side'].value,g=f['a'+i+'_group'],p=f['a'+i+'_party'];
      const key=side+'/'+norm(p.value);
      p.setAttribute('list','wh-'+side);
      p.setCustomValidity(seen.has(key)?tr('تكرّر الطرف في الفئة.'):'');
      seen.add(key);
      g.setCustomValidity(validGroups.has(norm(g.value))?'':tr('اختر مجموعة لها نسبة في هذه الفئة.'));
    });
  }
  draw('rate',row.rates || [fresh()]);
  draw('association',row.associations || []);
  validate();
  form.addEventListener('click',event=>{
    const button=event.target.closest('[data-wh-add],[data-wh-op]');
    if (!button) return;
    const el=button.closest('[data-wh-row]'),type=button.dataset.whAdd || el.dataset.whRow;
    const values=read(form,type);
    let index=el?rows(form,type).indexOf(el):values.length;
    if (!el) values.push(type==='rate'?fresh():{side:'supplier'});
    else if (button.dataset.whOp==='copy') {
      values.splice(index+1,0,values[index]);
      index++;
    }
    else values.splice(index,1);
    draw(type,values);
    validate();
    const current=rows(form,type)[Math.min(index,values.length-1)];
    focusDialogField(current?.querySelector('input,select') || add(type));
  });
  form.addEventListener('input',event=>{
    // The workspace clears the target's validity on bubbling. This editor
    // must retain validation across sibling dates and threshold columns.
    event.stopPropagation();
    const {target}=event;
    target.setCustomValidity?.('');
    if (target.checked && target===f.disableTransactionThreshold) f.disableCumulativeThreshold.checked=false;
    if (target.checked && target===f.disableCumulativeThreshold) f.disableTransactionThreshold.checked=false;
    validate();
  });
}
function simulator(ctx,row) {
  const {tr,E,state,tf,df,nf,sf,field,dialog}=ctx;
  const dates=monthDate(ctx),digits=currencyPrecision(state);
  const party=row.associations?.[0];
  const current=row.rates.find(r=>dates>=r.fromDate && dates<=r.toDate && (!party || norm(party.group)===norm(r.group))) ||
    row.rates.find(r=>party && norm(party.group)===norm(r.group)) || row.rates[0];
  const start=current.fromDate<=dates && current.toDate>=dates?dates:current.fromDate;
  const groups=[...new Set(row.rates.map(r=>r.group).filter(Boolean))];
  const controls=[df('date',tr('التاريخ'),start),sf('side',tr('نوع الطرف'),Object.entries(sides(tr)),party?.side || 'supplier'),
    {...tf('party',tr('الطرف'),party?.party,false),list:'wh-trial-parties'},
    {...sf('group',tr('مجموعة الاستقطاع'),groups.map(g=>[g,g]),current.group,false),emptyLabel:tr('افتراضي')},
    nf('net',tr('صافي المبلغ'),'1000'),nf('gross',tr('إجمالي المبلغ'),'1150')];
  dialog(tr('تجربة الاستقطاع'),row.name+' · '+bases(tr)[row.basis]+' · '+baseCurrency(state),
    '<form class="stax-form" id="acc-wh-preview"><div class="form-grid">'+controls.map(field).join('')+
    '</div><datalist id="wh-trial-parties"></datalist><section class="stax-preview"><h3>'+E(tr('معاينة الحساب'))+'</h3>'+
    '<div data-wh-result aria-live="polite"></div></section><div class="form-foot"><button class="btn" type="button" data-action="close-dialog">'+
    E(tr('رجوع'))+'</button></div></form>');
  const form=document.getElementById('acc-wh-preview'),f=form.elements;
  const output=form.querySelector('[data-wh-result]');
  const money=n=>E((n/10**digits).toFixed(digits));
  const metric=(k,v)=>'<span>'+E(k)+'<strong>'+money(v)+'</strong></span>';
  function update({target}={}) {
    const side=f.side.value,party=f.party.value.trim();
    if (!target || target===f.side) {
      const options=new Set([...invoiceParties(state,partySide(side)).map(p=>p.party),
        ...(row.associations ?? []).filter(p=>p.side===side).map(p=>p.party)]);
      form.querySelector('datalist').innerHTML=[...options].map(v=>'<option value="'+E(v)+'"></option>').join('');
    }
    if (target===f.side || target===f.party) {
      const assigned=row.associations?.find(p=>p.side===side && norm(p.party)===norm(party));
      if (assigned) f.group.value=groups.find(g=>norm(g)===norm(assigned.group)) || '';
    }
    const date=f.date.value,group=f.group.value;
    const net=minorUnits(decimal(f.net.value),digits),gross=minorUnits(decimal(f.gross.value),digits);
    const history=party?withholdingHistory(state,row,{date,group,party,side}):{prior:0,priorTax:0};
    const result=withholdingQuote(row,{date,group,net,gross,digits,...history});
    if (!result) {
      output.innerHTML='<p class="warn">'+E(tr('راجع المبالغ وفترة السريان ومجموعة الاستقطاع.'))+'</p>';
      return;
    }
    output.innerHTML='<div class="stax-totals">'+metric(tr('المبلغ السابق'),history.prior)+
      metric(tr('المبلغ الخاضع'),result.taxable)+metric(tr('الاستقطاع')+' · '+result.rate+'%',result.tax)+'</div>'+
      '<p class="caption">'+E(tr('الاستقطاع السابق'))+' '+money(history.priorTax)+' · <bdi>'+E(result.fromDate+' – '+result.toDate)+'</bdi></p>';
  }
  form.addEventListener('input',update);
  form.addEventListener('submit',e=>{
    e.preventDefault();
    e.stopPropagation();
  });
  update();
}

const settings=['disabled','roundOff','taxOnExcess','disableCumulativeThreshold','disableTransactionThreshold'];
function headers(tr) {
  return [tr('الرمز'),tr('اسم الفئة'),tr('حساب الاستقطاع'),tr('أساس الاستقطاع'),tr('معطّل'),...Object.values(flags(tr)),
    tr('من تاريخ'),tr('إلى تاريخ'),tr('مجموعة الاستقطاع'),tr('نسبة الاستقطاع'),tr('حد العملية'),tr('الحد التراكمي'),
    tr('نوع الطرف'),tr('الطرف'),tr('مجموعة الطرف')];
}

// Rates and default party mappings can change independently. Keep them
// on different rows so importing does not create a cross product.
function exportRows({tr,csv},rows) {
  return csv(kind,headers(tr),rows.flatMap(row=>{
    const common=[row.code,row.name,row.account,row.basis,...settings.map(k=>Number(!!row[k]))];
    return [...row.rates.map(r=>[...common,...rateKeys.map(k=>r[k]),'','','']),
      ...(row.associations ?? []).map(a=>[...common,'','','','','','',...partyKeys.map(k=>a[k])])];
  }));
}

function parseCsv(text,tr) {
  const expected=headers(tr),found=new Map();
  const fields=/(?:"((?:[^"]|"")*)"|([^",\n]*))(,|\n|$)/y;
  const content=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trimEnd();
  let values=[],header=true;
  for (;;) {
    const m=fields.exec(content);
    if (!m || values.length>=expected.length) throw RangeError();
    values.push((m[1]?.replaceAll('""','"') ?? m[2]).trim());
    if (m[3]===',') continue;
    if (values.length!==expected.length) throw RangeError();
    if (header) {
      if (values.some((value,i)=>expected[i]!==value)) throw RangeError();
      header=false;
    } else {
      const [code,name,account,basis]=values;
      const category={name,account,basis};
      for (const [i,k] of settings.entries()) {
        if (!['1','0'].includes(values[i+4])) throw RangeError();
        category[k]=values[i+4]==='1';
      }
      if (!found.has(code)) found.set(code,{...category,rates:[],associations:[]});
      const current=found.get(code);
      if (!code || Object.entries(category).some(([k,v])=>current[k]!==v)) throw RangeError();
      const rate=values.slice(9,15),association=values.slice(15);
      if (rate.some(Boolean)===association.some(Boolean)) throw RangeError();
      if (rate.some(Boolean)) current.rates.push(Object.fromEntries(rateKeys.map((k,i)=>[k,rate[i]])));
      else current.associations.push(Object.fromEntries(partyKeys.map((k,i)=>[k,association[i]])));
    }
    if (!m[3]) return [...found.values()];
    values=[];
  }
}

function validateFile(row,digits) {
  const text=v=>typeof v==='string' && v.length<=160;
  const amount=(v,n)=>['number','string'].includes(typeof v) && minorUnits(v,n)!==null;
  const date=v=>text(v) && /^20\d\d-\d\d-\d\d$/.test(v);
  if (!text(row.name) || !row.name.trim() || !text(row.account) || !['net','gross'].includes(row.basis) ||
      settings.some(k=>typeof row[k]!=='boolean') || (row.disableTransactionThreshold && row.disableCumulativeThreshold) ||
      !Array.isArray(row.rates) || !row.rates.length || row.rates.length>limits.rate ||
      row.rates.some(r=>!date(r.fromDate) || !date(r.toDate) || !text(r.group) || !amount(r.rate,2) || Number(r.rate)>=100 ||
        !amount(r.cumulativeThreshold,digits) || !amount(r.singleThreshold,digits)) ||
      !Array.isArray(row.associations) || row.associations.length>limits.association ||
      row.associations.some(a=>!text(a.party) || !text(a.group) || !['supplier','customer'].includes(a.side))) throw RangeError();
}

function importCategory(ctx) {
  const {dialog,tr,E,state}=ctx;
  dialog(tr('استيراد فئة'),tr('راجع الحساب والنسب والأطراف قبل الحفظ.'),
    '<div class="field"><label for="wh-file">'+E(tr('ملف الفئة'))+' · CSV / JSON</label>'+
    '<input type="file" id="wh-file" accept=".json,.csv,text/csv,application/json"></div><div id="wh-pick"></div>'+
    '<div class="form-error" role="alert"></div>');
  const input=document.getElementById('wh-file');
  input.onchange=async()=>{
    const file=input.files[0],panel=input.closest('dialog');
    if (!file) return;
    const error=panel.querySelector('.form-error'),pick=panel.querySelector('#wh-pick');
    pick.replaceChildren();
    error.textContent='';
    let data;
    try {
      if (file.size>1024*1024) throw RangeError();
      const text=await file.text();
      if (/\.csv$/i.test(file.name)) data=parseCsv(text,tr);
      else {
        const row=JSON.parse(text);
        if (row.kind!==kind) throw RangeError();
        data=[row];
      }
      if (!data.length) throw RangeError();
      for (const row of data) validateFile(row,currencyPrecision(state));
    } catch {
      if (input.isConnected && input.files[0]===file) error.textContent=tr('اختر ملف JSON أو CSV صالحًا لفئة الاستقطاع.');
      return;
    }
    if (!input.isConnected || !panel.open || input.files[0]!==file) return;
    const load=row=>editor(ctx,{...row,code:'',version:0});
    if (data.length===1) return load(data[0]);
    pick.innerHTML='<div class="field"><label for="wh-source">'+E(tr('اسم الفئة'))+'</label><select id="wh-source">'+
      data.map((r,i)=>'<option value="'+i+'">'+E(r.name)+'</option>').join('')+'</select></div>'+
      '<button type="button" class="btn small">'+E(tr('استيراد فئة'))+'</button>';
    pick.querySelector('button').onclick=()=>load(data[pick.querySelector('select').value]);
  };
}

export function open(ctx,action,code) {
  const {tr,E,state,dialog,btn,table,download,TYPE}=ctx;
  if (action==='acc-wh-new') return editor(ctx,{});
  if (action==='acc-wh-import') return importCategory(ctx);
  const row=categories(state).find(r=>r.code===code);
  if (!row) return;
  if (action==='acc-wh-edit') return editor(ctx,row);
  if (action==='acc-wh-copy') return editor(ctx,{...row,code:'',version:0,name:'',associations:[]});
  if (action==='acc-wh-test') return simulator(ctx,row);
  if (action==='acc-wh-download') {
    const {name,account,basis,rates,associations=[]}=row;
    const data={kind,name,account,basis,rates,associations,...Object.fromEntries(settings.map(k=>[k,!!row[k]]))};
    return download('bayyad-withholding-'+row.code+'.json',JSON.stringify(data,null,2),'application/json');
  }
  if (action==='acc-wh-documents') {
    const docs=state.events.filter(e=>source(e)===row.code);
    return dialog(tr('المستندات المرتبطة'),row.name,table([tr('العملية'),tr('المرجع'),tr('التاريخ'),tr('الطرف')],
      docs.map(e=>[E(TYPE[e.type] || e.type),btn(e.ref,'detail',e.ref,'small ghost'),E(e.date),E(e.party || e.postedWithholding?.party || '—')]),
      {mobileLabels:true}));
  }
  if (action==='acc-wh-delete') dialog(tr('حذف الفئة'),row.name+' · '+row.code,
    '<form id="acc-wh-delete" data-code="'+E(row.code)+'" data-version="'+row.version+'"><p>'+
    E(tr('هل تريد حذف الفئة؟ لا يمكن حذف فئة مرتبطة بمستند.'))+'</p><div class="form-error" role="alert"></div>'+
    '<div class="form-foot"><button type="submit" class="btn danger">'+E(tr('حذف الفئة'))+'</button>'+
    '<button type="button" class="btn" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
}
