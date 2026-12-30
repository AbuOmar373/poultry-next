import {salesTemplates,purchaseTemplates} from '../../../../public/sales-tax-templates.js';
import {matchesSearch} from '../../../../public/search-text.js';
import {dimensionDefinitions,dimensionPairs} from '../../../../public/accounting-dimensions.js';
import {validateSalesCharges} from '../../../../public/sales-charges.js';
import {validatePurchaseCharges} from '../../../../public/purchase-charges.js';
import {chargeLabels, openEditor, purchaseLabels} from './sales-tax-editor.js';
import {deliveryDialog} from '../invoices/sales-details.js';

export {payload} from './sales-tax-editor.js';

function templateContext(ctx,purchase) {
  const {tr,state}=ctx;
  return {...ctx,purchase,section:purchase?'purchase-tax-template':'sales-tax-template',
    prefix:purchase?'acc-ptpl-':'acc-stax-',templates:purchase?purchaseTemplates(state):salesTemplates(state),
    chargeTitle:purchase?tr('ضرائب ورسوم المشتريات'):tr('ضرائب ورسوم المبيعات')};
}
const company=state=>state.professional?.find(row=>row.kind==='company')?.name || state.name;
const statuses=tr=>({active:tr('نشط'),default:tr('افتراضي'),disabled:tr('معطّل')});
const status=t=>t.disabled?'disabled':t.isDefault?'default':'active';

function filterTemplates(ctx,templates) {
  const {params:p,tr,state}=ctx;
  const term=p.get('stTerm'),key=p.get('stStatus'),order=p.get('stOrder');
  const labels=chargeLabels(tr),effects=purchaseLabels(tr);
  const found=templates.filter(t=>(!p.has('stRef') || t.code===p.get('stRef')) &&
    (!key || (key==='active'?!t.disabled:status(t)===key)) &&
    (!p.has('stCategory') || t.taxCategory===p.get('stCategory')) &&
    matchesSearch(term,t.code,t.name,t.taxCategory,...t.rows.flatMap(row=>[row.description,row.account,
      state.accounts?.[row.account]?.[0],labels[row.chargeType],row.center,row.project,
      effects.categories[row.category],effects.directions[row.addDeductTax]])));
  return found.sort((a,b)=>order==='name'?a.name.localeCompare(b.name,undefined,{numeric:true}):
    order==='old'?a.date.localeCompare(b.date):b.date.localeCompare(a.date));
}

function filters({tr,E,params,view,link,templates,prefix,section}) {
  const select=(name,title,options,all=true)=>'<label>'+E(title)+'<select name="'+name+'">'+
    (all?'<option value="">'+E(tr('الكل'))+'</option>':'')+options.map(([key,text])=>
      '<option value="'+E(key)+'"'+(params.get(name)===key?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  const categories=[...new Set(templates.map(t=>t.taxCategory).filter(Boolean))];
  return '<form id="'+prefix+'filters" class="stax-filters"><input type="hidden" name="section" value="'+section+'">'+
    '<label>'+E(tr('بحث'))+'<input type="search" name="stTerm" maxlength="160" value="'+
    E(params.get('stTerm') || params.get('stRef') || '')+'" placeholder="'+E(tr('اسم القالب أو الرمز أو الحساب'))+'"></label>'+
    select('stStatus',tr('الحالة'),Object.entries(statuses(tr)))+
    select('stCategory',tr('الفئة الضريبية'),categories.map(name=>[name,name]))+
    select('stOrder',tr('الترتيب'),[['recent',tr('الأحدث أولًا')],['old',tr('الأقدم أولًا')],['name',tr('اسم القالب')]],false)+
    '<div class="actions"><button type="submit" class="btn small">'+E(tr('تطبيق'))+'</button>'+
    link(view,tr('مسح الفلاتر'),{section},'btn small ghost')+'</div></form>';
}

function exportRows({tr,csv,state,section,purchase},rows) {
  const labels=chargeLabels(tr),dimensions=dimensionDefinitions(state);
  const effects=purchaseLabels(tr);
  const yes=value=>value?tr('نعم'):tr('لا');
  return csv(section,[tr('الرمز'),tr('اسم القالب'),tr('الشركة'),tr('من تاريخ'),tr('الفئة الضريبية'),tr('افتراضي'),
    tr('معطّل'),tr('رقم البند'),tr('نوع الاحتساب'),tr('البند المرجعي'),tr('الحساب'),tr('الوصف'),
    tr('النسبة المئوية'),tr('مبلغ ثابت'),tr('المبلغ لكل وحدة'),tr('مشمول في السعر'),tr('مشمول في المبلغ المدفوع'),
    ...(purchase?[effects.category,effects.direction,effects.allocate]:[]),
    tr('مركز تكلفة'),tr('المشروع'),...dimensions.map(rule=>rule.name)],
    rows.flatMap(t=>t.rows.map((row,i)=>[t.code,t.name,company(state),t.date,t.taxCategory,yes(t.isDefault),yes(t.disabled),
      i+1,labels[row.chargeType],row.rowId || '',row.account,row.description,
      row.chargeType.startsWith('On ') && row.chargeType!=='On Item Quantity'?row.rate:'',
      row.chargeType==='Actual'?row.amount:'',row.chargeType==='On Item Quantity'?row.rate:'',
      yes(row.includedInPrintRate),yes(row.includedInPaidAmount),
      ...(purchase?[effects.categories[row.category],effects.directions[row.addDeductTax],
        row.chargeType==='Actual' && row.category!=='Total'?yes(row.allocateFullAmountToStockItems):'']:[]),
      row.center,row.project,
      ...dimensions.map(rule=>row.dimensions?.[rule.code] || '')])));
}

// A purchase order number belongs to the invoice in Bayyad. A receipt
// can cover multiple invoices, and an invoice can use several templates.
function purchaseDocuments(state) {
  const grouped=new Map(),received=new Map();
  for (const doc of state.purchaseReceipts ?? []) if (!doc.cancelled)
    for (const ref of doc.invoices) received.set(ref,doc.ref);
  for (const event of state.events ?? []) if (event.type==='purchase' && !event.voided) {
    const codes=new Set((event.lines ?? [event]).map(line=>line.taxTemplate).filter(Boolean));
    for (const code of codes) {
      if (!grouped.has(code)) grouped.set(code,[]);
      grouped.get(code).push({event,receipt:received.get(event.ref)});
    }
  }
  return grouped;
}

function card(ctx,t,linkedRules,documents) {
  const {tr,E,state,link,btn,view,section,prefix,purchase}=ctx;
  const labels=chargeLabels(tr),dimensions=dimensionDefinitions(state);
  const effects=purchaseLabels(tr);
  const lines=t.rows.map((row,i)=>{
    const tags=[row.includedInPrintRate && tr('مشمول في السعر'),row.includedInPaidAmount && tr('مشمول في المبلغ المدفوع'),
      row.center && tr('مركز تكلفة')+' · '+row.center,row.project && tr('المشروع')+' · '+row.project,
      ...dimensions.map(rule=>row.dimensions?.[rule.code] && rule.name+' · '+row.dimensions[rule.code])].filter(Boolean);
    if (purchase) {
      tags.unshift(effects.directions[row.addDeductTax]+' · '+effects.categories[row.category]);
      if (row.chargeType==='Actual' && row.category!=='Total' && row.allocateFullAmountToStockItems)
        tags.push(effects.allocate);
    }
    const deduct=purchase && row.addDeductTax==='Deduct';
    const value=(deduct?'−':'')+(row.chargeType==='Actual'?row.amount:row.rate+(row.chargeType==='On Item Quantity'?'':'%'));
    if (row.chargeType==='Actual' || row.chargeType==='On Item Quantity') tags.push(tr('بعملة الفاتورة'));
    return '<li><span class="stax-index">'+(i+1)+'</span><div><strong>'+E(row.description)+'</strong>'+
      '<small>'+E([row.account,state.accounts?.[row.account]?.[0]].filter(Boolean).join(' · '))+'</small></div>'+
      '<span>'+E(labels[row.chargeType])+(row.rowId?' · '+E(row.rowId):'')+'</span><bdi dir="ltr"'+
      (deduct?' class="stax-deduct"':'')+'>'+E(value)+'</bdi>'+
      (tags.length?'<small class="stax-tags">'+E(tags.join(' / '))+'</small>':'')+'</li>';
  }).join('');
  const action=(key,label,cls='small')=>btn(label,prefix+key,t.code,cls);
  return '<article class="panel stax-card" data-stax-row="'+E(t.code)+'"><header><div><h3>'+E(t.name)+'</h3>'+
    '<small><bdi>'+E(t.code)+'</bdi> · <bdi>'+E(t.date)+'</bdi>'+(t.taxCategory?' · '+E(t.taxCategory):'')+'</small></div>'+
    '<span class="stax-badge '+status(t)+'">'+E(statuses(tr)[status(t)])+'</span></header>'+
    '<ol>'+lines+'</ol><div class="actions">'+action('edit',tr('تعديل'))+action('copy',tr('نسخ'))+
    link(purchase?'purchase-invoices':'sales-invoices',purchase?tr('فواتير المشتريات'):tr('فواتير المبيعات'),{stRef:t.code},'btn small ghost')+
    (documents?.length?action('documents',tr('المستندات المرتبطة')+' · '+documents.length,'small ghost'):'')+
    (linkedRules.length?link(view,tr('القاعدة الضريبية')+' · '+linkedRules.length,{section:'tax-rule',stRef:t.code},'btn small ghost'):'')+
    '</div><details><summary>'+E(tr('خيارات إضافية'))+'</summary>'+
    (linkedRules.length?'<p>'+E(linkedRules.map(rule=>rule.name).join('، '))+'</p>':'')+
    '<div class="actions">'+link(view,tr('رابط القالب'),{section,stRef:t.code},'btn small')+
    action('download',tr('تنزيل القالب'))+action('delete',tr('حذف القالب'),'small danger')+'</div></details></article>';
}

export function render(context,exporting) {
  const ctx=templateContext(context,context.params.get('section')==='purchase-tax-template');
  const {state,tr,E,I,btn,panel,link,view,templates,prefix,purchase,chargeTitle}=ctx;
  const rows=filterTemplates(ctx,templates);
  if (exporting) return exportRows(ctx,rows);
  const rules=(state.professional || []).filter(r=>r.kind==='tax-rule' && !r.deleted && r.appliesTo===(purchase?'purchase':'sale'));
  const documents=purchase && purchaseDocuments(state);
  const tools=btn(tr('إضافة قالب'),prefix+'new','','primary','plus')+
    btn(tr('استيراد قالب'),prefix+'import','','small')+link(view,tr('القاعدة الضريبية'),{section:'tax-rule'},'btn small');
  const title=chargeTitle+(templates.length?' · '+rows.length:'');
  const intro=panel(title,company(state),templates.length?filters(ctx):'',tools);
  const cards='<div class="stax-cards">'+rows.map(t=>card(ctx,t,rules.filter(r=>r.template===t.code),
    purchase && documents.get(t.code))).join('')+'</div>';
  const empty=templates.length?'<div class="empty">'+E(tr('لا توجد نتائج'))+'</div>':
    '<div class="panel stax-start"><span>'+I('percent')+'</span><div><h3>'+
    E(purchase?tr('أنشئ أول قالب للمشتريات'):tr('أنشئ أول قالب للمبيعات'))+'</h3>'+
    '<p>'+E(tr('أضف الضرائب والرسوم وعاين إجمالي الفاتورة قبل حفظ القالب.'))+'</p></div></div>';
  return '<div class="stax-desk">'+intro+(rows.length?cards:empty)+'</div>';
}

function importTemplate(ctx) {
  const {tr,E,dialog,section,purchase}=ctx;
  dialog(tr('استيراد قالب'),tr('راجع بيانات القالب واختر حسابات الشركة قبل الحفظ.'),
    '<div class="field"><label for="stax-file">'+E(tr('ملف القالب'))+' · JSON</label>'+
    '<input type="file" accept=".json,application/json" id="stax-file"></div><div class="form-error" role="alert"></div>');
  const fileInput=document.getElementById('stax-file');
  fileInput.addEventListener('change',async()=>{
    const file=fileInput.files[0];
    if (!file) return;
    const dialog=fileInput.closest('dialog');
    let data;
    try {
      if (file.size>512*1024) throw RangeError();
      data=JSON.parse(await file.text());
      const valid=(v,n)=>typeof v==='string' && v.length<=n;
      if (data?.kind!==section || !valid(data.name,160) || !valid(data.taxCategory ?? '',160) ||
          !Array.isArray(data.rows) || !data.rows.length || data.rows.length>50 ||
          data.rows.some(r=>!r || !valid(r.account,80) || !valid(r.description,300) ||
            !valid(r.center ?? '',80) || !valid(r.project ?? '',160) || !dimensionPairs(r.dimensions))) throw RangeError();
      if (purchase) validatePurchaseCharges(data.rows,3);
      else validateSalesCharges(data.rows,3);
    } catch {
      if (fileInput.isConnected) dialog.querySelector('.form-error').textContent=tr('راجع ملف القالب واختر ملف JSON صالحًا.');
      return;
    }
    // A file can populate a new form only. Never inherit an identifier, a
    // default flag or write permissions from another company.
    if (fileInput.isConnected && dialog.open && fileInput.files[0]===file)
      openEditor(ctx,company(ctx.state),{name:data.name,rows:data.rows,taxCategory:data.taxCategory || ''});
  });
}

export function open(context,action,code) {
  const ctx=templateContext(context,action.startsWith('acc-ptpl-'));
  const {state,tr,E,dialog,download,prefix,templates,section,purchase}=ctx;
  if (action===prefix+'import') return importTemplate(ctx);
  if (purchase && action===prefix+'receipt')
    return deliveryDialog({...ctx,sales:{purchase:true}},'delivery-view',code);
  const t=code && templates.find(row=>row.code===code);
  if (code && !t) return;
  if (purchase && action===prefix+'documents' && t) {
    const rows=purchaseDocuments(state).get(code) ?? [];
    const posted=new Set(state.invoices.map(bill=>bill.ref));
    return dialog(tr('المستندات المرتبطة'),t.name,ctx.table(
      [tr('فاتورة شراء'),tr('التاريخ'),tr('المورد'),tr('رقم أمر الشراء'),tr('إشعار الاستلام')],
      rows.map(({event,receipt})=>[
        ctx.btn(event.ref,posted.has(event.ref)?'acc-invoice':'detail',event.ref,'small ghost'),
        E(event.date),E(event.party),E(event.purchaseOrder || '—'),
        receipt?ctx.btn(receipt,prefix+'receipt',receipt,'small ghost'):'—',
      ])));
  }
  if (action===prefix+'download' && t) {
    const {name,taxCategory,rows}=t;
    return download((purchase?'bayyad-purchase-tax-':'bayyad-sales-tax-')+t.code+'.json',
      JSON.stringify({kind:section,name,taxCategory,rows},null,2),'application/json');
  }
  if (action===prefix+'delete' && t) {
    dialog(tr('حذف القالب'),t.name+' · '+t.code,
      '<form id="'+prefix+'delete" data-code="'+E(t.code)+'" data-version="'+t.version+'">'+
      '<p>'+E(tr('هل تريد حذف القالب؟ لا يمكن حذف قالب مرتبط بمستندات أو قواعد ضريبية.'))+'</p>'+
      '<div class="form-error" role="alert"></div><div class="form-foot"><button type="submit" class="btn danger">'+
      E(tr('حذف القالب'))+'</button><button type="button" class="btn" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
    return;
  }
  if (action===prefix+'new') return openEditor(ctx,company(state),{});
  if (action===prefix+'copy' && t) return openEditor(ctx,company(state),{rows:t.rows});
  if (action===prefix+'edit' && t) return openEditor(ctx,company(state),t);
}
