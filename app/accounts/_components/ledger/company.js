import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {companyFlags,companyLinks,abbreviation} from '../../../../public/company-settings.js';
import {branchFields,companyFields,companyTabs,countryName} from './company-fields.js';
import {companyDashboard,companySales} from './company-dashboard.js';
import {shareDocument} from './share-document.js';
import {invoiceDocuments} from '../parties/invoice-documents.js';

const companyRow=state=>state.professional?.find(r=>r.kind==='company') ?? {};
const edit='acc-pconfig-company';
const tabLink=(ctx,tab,label,css='btn small')=>ctx.link('settings',label,{section:'company',...(tab!=='profile' && {coTab:tab})},css);
const display=f=>f.options?.find(([key])=>key===f.value)?.[1] || f.value || f.emptyLabel || '—';
const label=(ctx,ref,type)=>ctx.state.setup.find(x=>x.type===type && x.ref===ref)?.name || ref;
const active=(row,key)=>{
  const flags={defaultAdvanceReceivedAccount:'bookAdvancePaymentsInSeparatePartyAccount',
    defaultAdvancePaidAccount:'bookAdvancePaymentsInSeparatePartyAccount',autoErrFrequency:'autoExchangeRateRevaluation',
    submitErrJv:'autoExchangeRateRevaluation',disableSdbnbInSr:'enableStockDeliveredButNotBilled',
    stockDeliveredButNotBilled:'enableStockDeliveredButNotBilled',defaultProvisionalAccount:'enableProvisionalAccountingForNonStockItems'};
  return !flags[key] || !!row[flags[key]];
};

function information(ctx,tab,row) {
  const {tr,E,month,monthName,state,link,M,panel}=ctx;
  const groups=companyFields(ctx,tab,row);
  if (tab==='trade') groups[0].fields.push({label:tr('إجمالي المبيعات الشهرية')+' · '+monthName(month),amount:companySales(ctx).current});
  if (tab==='closing') groups[0].fields.push({label:tr('إقفال الشهر'),value:state.closedThrough || tr('لم يتم الإقفال')});
  const sections=groups.map(({title,fields})=>{
    const entries=fields.filter(f=>(f.name!=='periodicFrom' || f.value) && active(row,f.name) && (tab!=='profile' || f.value)).map(f=>
      '<div'+(f.full?' class="co-wide"':'')+'><dt>'+E(f.label)+'</dt><dd>'+
      (f.amount!==undefined ? M(f.amount) : E(display(f)))+'</dd></div>').join('');
    return entries?panel(title,'','<dl class="co-info">'+entries+'</dl>'):'';
  }).join('');
  const related=tab==='closing'?link('period-closing',tr('إقفال الشهر'),{},'btn small'):
    tab==='accounts'?link('chart-of-accounts',tr('الشجرة المحاسبية'),{},'btn small')+
      link('cost-centers',tr('مراكز التكلفة'),{},'btn small')+link('settings',tr('البعد المحاسبي'),{section:'accounting-dimension'},'btn small'):
    tab==='trade'?link('sales-invoices',tr('فاتورة مبيعات'),{},'btn small')+link('purchase-invoices',tr('فاتورة شراء'),{},'btn small'):'';
  const preview=state.companyRevaluation;
  const exchange=tab==='accounts' && preview ? panel(tr('إعادة تقييم العملات'),preview.date,
    preview.failed?'<p class="bad" role="alert">'+E(tr('تعذّر إتمام إعادة التقييم. راجع أسعار الصرف وحسابات الشركة.'))+'</p>':
    ctx.table([tr('حساب العملة'),tr('العملة'),tr('سعر الصرف'),tr('القيمة الدفترية'),tr('القيمة الجديدة'),tr('فرق التقييم'),''],
      preview.rows.map(r=>[E(r.fxAccount),E(r.currency),E(r.fxRate),M(r.book),M(r.value),M(r.difference),
        preview.submitted?ctx.btn(r.ref,'detail',r.ref,'small ghost'):ctx.isOwner?
          ctx.btn(tr('إعادة تقييم العملة'),'acc-fx-revalue',r.fxAccount,'small primary'):''])),
    link('exchange-rate-revaluation',tr('إعادة تقييم العملات'),{},'btn small')):'';
  return sections+exchange+(related?'<div class="actions">'+related+'</div>':'');
}

function branches(ctx,row) {
  const {state,tr,E,pill,link,panel,isOwner,btn}=ctx;
  const members=row.branches ?? [];
  const invoices=new Map();
  for (const doc of invoiceDocuments(state,ctx.month,true)) {
    const key=doc.event.branch;
    if (!key || doc.month!==ctx.month || doc.event.opening || doc.event.voided) continue;
    if (!invoices.has(key)) invoices.set(key,{sales:0,purchases:0,docs:[]});
    const summary=invoices.get(key);
    summary[doc.sale?'sales':'purchases']+=doc.total;
    summary.docs.push(doc);
  }
  const tiles=members.map(b=>{
    const center=b.center?link('general-ledger',label(ctx,b.center,'cost_center'),{center:b.center}):'—';
    const location=state.locations.find(x=>x.code===b.warehouse)?.name || b.warehouse;
    const totals=invoices.get(b.code);
    const ledger=totals?'<details class="co-docs"><summary>'+E(tr('الحركات')+' · '+totals.docs.length)+'</summary>'+
      totals.docs.map(doc=>'<div>'+btn(doc.ref,doc.returned || doc.note?'detail':'acc-invoice',doc.ref,'small ghost')+
        '<span>'+E(doc.date)+'</span>'+ctx.M(doc.total)+'</div>').join('')+'</details>':'';
    const fields=[[tr('مركز التكلفة'),center],[tr('المستودع'),E(location || '—')],[tr('العنوان'),E(b.address)],
      [tr('الهاتف'),E(b.phone)],[tr('البريد الإلكتروني'),E(b.email)]];
    return '<article class="co-branch"><header><h3>'+E(b.name)+'</h3>'+
      pill(b.disabled?tr('معطّل'):row.defaultBranch===b.code?tr('الفرع الافتراضي'):tr('نشط'),b.disabled?'closed':'open')+'</header>'+
      '<bdi class="caption">'+E(b.code)+'</bdi><dl class="co-info">'+fields.filter(([,v])=>v).map(([k,v])=>
        '<div><dt>'+E(k)+'</dt><dd>'+v+'</dd></div>').join('')+'</dl>'+
      '<div class="co-balance"><div>'+E(tr('المبيعات'))+'<strong>'+ctx.M(totals?.sales || 0)+'</strong></div>'+
      '<div>'+E(tr('المشتريات'))+'<strong>'+ctx.M(totals?.purchases || 0)+'</strong></div></div>'+ledger+
      (isOwner?btn(tr('تعديل'),'acc-co-branch',b.code,'small','edit'):'')+'</article>';
  }).join('');
  const body=tiles?'<div class="co-branches">'+tiles+'</div>':'<p class="co-empty">'+
    E(row.version?tr('لا توجد فروع مسجلة.'):tr('احفظ بيانات الشركة أولًا لإضافة الفروع.'))+'</p>';
  return panel(tr('الفروع')+' · '+members.length,ctx.monthName(ctx.month)+' · '+baseCurrency(state)+' · '+
    tr('تستخدم الفروع الهوية القانونية والعملة الأساسية للشركة.'),body,
    !row.version?tabLink(ctx,'profile',tr('بيانات الشركة')):isOwner?btn(tr('إضافة فرع'),'acc-co-branch','','primary','plus'):'');
}

export function companyPage(ctx) {
  const {tr,E,btn,state,isOwner,tenant,params,link}=ctx;
  const row=companyRow(state),tabs=companyTabs(tr);
  const tab=params.get('coTab') || 'profile';
  const currency=baseCurrency(state);
  const name=row.name || state.name;
  const activeTab=tab==='dashboard'?'trade':!row.version?'profile':tab;
  const actions=[];
  if (isOwner && tab!=='branches') actions.push(btn(!row.version && tab!=='profile'?tr('بيانات الشركة'):
    tab==='dashboard'?tr('هدف المبيعات الشهري'):tr('تعديل'),
    edit,activeTab,'primary','edit'));
  if (tab==='profile' && isOwner && row.version) actions.push(btn(tr('إنشاء قوالب الضريبة'),'acc-co-taxes','','small','plus'));
  actions.push(btn(tr('مشاركة'),'acc-co-share','','small'));
  const intro='<div class="co-intro panel"><div class="co-emblem" aria-hidden="true">'+E(row.abbr || abbreviation(name))+
    '</div><div class="co-title"><h2>'+E(name)+'</h2><p>'+E([countryName(row.country || 'SA'),currency,tenant].filter(Boolean).join(' · '))+
    '</p></div><div class="actions">'+actions.join('')+'</div></div>';
  const nav='<nav class="co-tabs" aria-label="'+E(tr('الشركة'))+'">'+Object.entries(tabs).map(([id,title])=>
    tabLink(ctx,id,title,'co-tab'+(tab===id?' selected':'')).replace('<a ',tab===id?'<a aria-current="page" ':'<a ')).join('')+'</nav>';
  const content=tab==='dashboard'?companyDashboard(ctx,row):tab==='branches'?branches(ctx,row):information(ctx,tab,row);
  const setup=tab!=='profile'?'':ctx.panel(tr('بيانات المزرعة'),tr('تُحفظ بيانات الشركة مع الفواتير الجديدة وتظهر عند طباعة النسخة الإدارية.'),
    '<dl class="co-info">'+[[tr('اسم المزرعة'),state.name],[tr('رمز المزرعة'),tenant],[tr('تاريخ بداية التسجيل'),state.start],
      [tr('منازل العملة العشرية'),currencyPrecision(state)]].map(([k,v])=>'<div><dt>'+E(k)+'</dt><dd>'+E(v)+'</dd></div>').join('')+'</dl>',
    (isOwner?btn(tr('الإعدادات العامة'),'nav','settings','small'):'')+link('settings',tr('إعدادات المحاسبة'),{},'btn small'));
  return '<div class="co-desk" data-company-tab="'+E(tab)+'">'+intro+nav+content+setup+'</div>';
}

export function open(ctx,action,value) {
  const {state,isOwner,tr,E,field,dialog,formHTML}=ctx;
  const row=companyRow(state);
  if (action==='acc-co-share') return shareDocument(ctx,tr('الشركة'),location.href);
  if (!isOwner) return;
  const attrs='data-version="'+(row.version || 0)+'"';
  if (action==='acc-co-branch') {
    if (!row.version) return;
    const branch=row.branches?.find(b=>b.code===value);
    if (value && !branch) return;
    dialog(branch?tr('تعديل الفرع'):tr('إضافة فرع'),row.name,formHTML(action,
      branchFields(ctx,branch,!!branch && row.defaultBranch===branch.code),'',attrs+' data-original="'+E(value || '')+'"'));
    const form=globalThis.document?.getElementById(action);
    if (!form) return;
    const sync=()=>{
      const {disabled,primary}=form.elements;
      if (disabled.value==='yes') primary.value='no';
      primary.disabled=disabled.value==='yes';
    };
    form.addEventListener('change',sync);
    form.addEventListener('draft-restored',sync);
    sync();
    return;
  }
  if (action==='acc-co-taxes') {
    if (!row.version) return;
    dialog(tr('إنشاء قوالب الضريبة'),row.name,formHTML(action,[
      {...ctx.df('date',tr('تاريخ السريان'),ctx.defaultDate('tax_template')),min:state.start},
      {...ctx.nf('rate',tr('نسبة الضريبة'),'', '0.0001'),max:100}],
      '<p class="caption">'+E(tr('ينشئ قوالب للمبيعات والمشتريات والأصناف ويحافظ على القوالب الافتراضية السابقة.'))+'</p>',attrs));
    return;
  }
  const tab=['accounts','stock','trade','closing'].includes(value)?value:'profile';
  const groups=companyFields(ctx,tab,row,true);
  const body=groups.map(({title,fields})=>'<fieldset class="co-set"><legend>'+E(title)+'</legend>'+
    '<div class="form-grid">'+fields.map(field).join('')+'</div></fieldset>').join('');
  dialog(companyTabs(tr)[tab],row.name || state.name,formHTML(edit,[],body,
    attrs+' data-links="'+E(JSON.stringify(companyLinks(state).versions))+'"'));
  const form=globalThis.document?.getElementById(edit);
  if (!form) return;
  const fields=form.elements;
  let automatic=!row.abbr;
  function update() {
    if (fields.currency) fields.reportingCurrency.value=fields.currency.value;
    if (fields.periodicFrom) {
      const periodic=fields.enablePerpetualInventory.value==='no';
      fields.periodicFrom.closest('.field').hidden=!periodic;
      fields.periodicFrom.disabled=!periodic;
      fields.periodicFrom.required=periodic;
    }
    const flags=Object.fromEntries(companyFlags.map(key=>[key,fields[key]?.value==='yes']));
    for (const field of form.querySelectorAll('.co-set select')) {
      const visible=active(flags,field.name);
      field.closest('.field').hidden=!visible;
      field.disabled=!visible || field.name==='currency' && !!state.currencyLocked ||
        field.name==='valuationMethod' && !!state.valuationLocked;
    }
  }
  form.addEventListener('input',e=>{
    if (e.target.name==='abbr') automatic=!e.target.value;
    if (e.target.name==='name' && automatic && fields.abbr) fields.abbr.value=abbreviation(e.target.value);
    update();
  });
  form.addEventListener('draft-restored',update);
  update();
}

export function payload(form,values) {
  const body={kind:'company',code:'company',version:Number(form.dataset.version),values:{...values}};
  if (form.id==='acc-co-branch') {
    Object.assign(body.values,{action:'saveBranch',original:form.dataset.original,
      disabled:values.disabled==='yes',primary:values.primary==='yes'});
  } else if (form.id==='acc-co-taxes') body.values.action='createTaxes';
  else {
    body.values.versions=JSON.parse(form.dataset.links);
    for (const flag of companyFlags) if (flag in values) body.values[flag]=values[flag]==='yes';
  }
  return ['accounting/professional',body];
}
