import { postingCenter, postingCenterOptions } from '../../../../public/center-options.js';
import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {collectRowDimensions,dimensionDefinitions,dimensionKey,rowPrefix} from '../../../../public/accounting-dimensions.js';
import {salesTaxAccounts,purchaseTaxAccounts} from '../../../../public/sales-tax-accounts.js';
import {calculateSalesCharges} from '../../../../public/sales-charges.js';
import {calculatePurchaseCharges} from '../../../../public/purchase-charges.js';
import {focusDialogField} from '../../../../public/dialog-focus.js';

export const chargeLabels=tr=>({
  'On Net Total':tr('على صافي الإجمالي'),
  'Actual':tr('مبلغ ثابت'),
  'On Previous Row Amount':tr('على مبلغ بند سابق'),
  'On Previous Row Total':tr('على إجمالي بند سابق'),
  'On Item Quantity':tr('على كمية الصنف'),
});

export const purchaseLabels=tr=>({
  category:tr('أثر الرسم'),direction:tr('إضافة أو خصم'),
  categories:{Total:tr('إجمالي الفاتورة فقط'),Valuation:tr('تقييم المخزون فقط'),
    'Valuation and Total':tr('التقييم والإجمالي')},
  directions:{Add:tr('إضافة'),Deduct:tr('خصم')},
  allocate:tr('تخصيص المبلغ بالكامل لأصناف المخزون'),
});

const previous=type=>type.startsWith('On Previous Row ');
const check=(E,name,title,value)=>'<label class="stax-check"><input type="checkbox" name="'+name+'"'+
  (value?' checked':'')+'>'+E(title)+'</label>';
const rowsOf=form=>[...form.querySelectorAll('[data-stax-line]')];

function getRows(form,raw) {
  const purchase=form.id==='acc-ptpl-save';
  return rowsOf(form).map((_,i)=>{
    const chargeType=raw['chargeType'+i];
    const category=raw['category'+i];
    return {
      chargeType, rowId:previous(chargeType)?Number(raw['rowId'+i]):0,
      ...(purchase && {category,addDeductTax:raw['addDeductTax'+i],allocateFullAmountToStockItems:
        chargeType==='Actual' && category!=='Total' && !!raw['allocateFullAmountToStockItems'+i]}),
      account:raw['account'+i], description:raw['description'+i],
      rate:chargeType==='Actual'?'0':raw['rate'+i], amount:chargeType==='Actual'?raw['amount'+i]:'0',
      includedInPrintRate:!!raw['includedInPrintRate'+i],includedInPaidAmount:!!raw['includedInPaidAmount'+i],
      center:raw['center'+i],project:raw['project'+i],...collectRowDimensions(raw,i),
    };
  });
}

export function payload(form,raw) {
  const deletion=form.id==='acc-stax-delete' || form.id==='acc-ptpl-delete';
  const kind=form.id.startsWith('acc-ptpl-')?'purchase-tax-template':'sales-tax-template';
  const values=deletion?{deleted:true}:{
    name:raw.name,date:raw.date,taxCategory:raw.taxCategory,
    isDefault:!!raw.isDefault,disabled:!!raw.disabled,rows:getRows(form,raw),
  };
  return ['accounting/professional',{kind,code:deletion?form.dataset.code:raw.code,
    version:Number(form.dataset.version),values}];
}

function valuationFields({sf,field,tr,E},row,i) {
  const labels=purchaseLabels(tr);
  const full=row.chargeType==='Actual' && row.category!=='Total';
  return '<div class="stax-valuation">'+
    field(sf('category'+i,labels.category,Object.entries(labels.categories),row.category ?? 'Total'))+
    field(sf('addDeductTax'+i,labels.direction,Object.entries(labels.directions),row.addDeductTax ?? 'Add'))+
    check(E,'allocateFullAmountToStockItems'+i,labels.allocate,!full || row.allocateFullAmountToStockItems!==false)+
    '</div>';
}

function editorRow(ctx,accounts,row,i,count) {
  const {state,tr,E,sf,tf,nf,field,I}=ctx;
  const num=i+1;
  const types=Object.entries(chargeLabels(tr)).filter(([key])=>i || !previous(key));
  const refs=Array.from({length:i},(_,n)=>[n+1,n+1]);
  const controls=(key,title,disabled,icon='')=>'<button type="button" class="btn small" data-stax-op="'+key+
    '" aria-label="'+E(title+' · '+num)+'" title="'+E(title)+'"'+(disabled?' disabled':'')+'>'+
    (icon?I(icon):E(title))+'</button>';
  const centers=postingCenterOptions(state);
  const dimensions=dimensionDefinitions(state).filter(rule=>!rule.disabled).map(rule=>{
    const options=rule.options.filter(o=>!o.disabled).map(o=>[o.code,o.name+' · '+o.code]);
    return field({...sf(rowPrefix(i)+dimensionKey(rule.code),rule.name,options,row.dimensions?.[rule.code],false),
      emptyLabel:tr('حسب المستند')});
  });
  const choices=accounts.map(a=>[a.code,a.code+' · '+a.name]);
  // Imported codes and accounts disabled after the last edit must not be
  // silently replaced by the first account in the current company's chart.
  if (!accounts.some(a=>a.code===row.account)) choices.unshift(['',tr('اختر الحساب')]);
  const configured=row.center || row.project || Object.keys(row.dimensions || {}).length;
  return '<section data-stax-line="'+i+'"><header><span class="stax-index">'+num+'</span><div class="actions">'+
    controls('up',tr('نقل لأعلى'),!i)+controls('down',tr('نقل لأسفل'),num===count)+
    controls('copy',tr('نسخ'),count>=50,'copy')+controls('remove',tr('حذف'),count===1,'trash')+'</div></header>'+
    (ctx.purchase?valuationFields(ctx,row,i):'')+
    '<div class="stax-inputs">'+field(sf('chargeType'+i,tr('نوع الاحتساب'),types,row.chargeType))+
    field(sf('rowId'+i,tr('البند المرجعي'),refs,row.rowId || i))+
    field(sf('account'+i,tr('الحساب'),choices,row.account))+
    field({...tf('description'+i,tr('الوصف'),row.description),maxLength:300})+
    field(nf('rate'+i,tr('النسبة المئوية'),row.rate,'0.000001'))+
    field(nf('amount'+i,tr('مبلغ ثابت'),row.amount,'0.001'))+'</div>'+
    '<div class="stax-flags">'+check(E,'includedInPrintRate'+i,tr('مشمول في السعر'),row.includedInPrintRate)+
    check(E,'includedInPaidAmount'+i,tr('مشمول في المبلغ المدفوع'),row.includedInPaidAmount)+'</div>'+
    '<details'+(configured?' open':'')+'><summary>'+E(tr('الأبعاد المحاسبية'))+'</summary><div class="stax-scope">'+
    field({...sf('center'+i,tr('مركز تكلفة'),centers,row.center,false),emptyLabel:tr('حسب المستند')})+
    field(tf('project'+i,tr('المشروع'),row.project,false))+dimensions.join('')+'</div></details></section>';
}

// Preserve references by identity when a row is inserted or moved. Reject
// changes that would silently retarget a dependent charge to a different row.
function rearrange(rows,i,op) {
  const next=rows.slice();
  if (op==='remove') next.splice(i,1);
  if (op==='up' || op==='down') {
    const dest=op==='up'?i-1:i+1;
    [next[dest],next[i]]=[next[i],next[dest]];
  }
  if (op==='copy') next.splice(i+1,0,{...rows[i]});
  const mapped=next.map(row=>row.rowId?{...row,rowId:next.indexOf(rows[row.rowId-1])+1}:row);
  if (mapped.some((row,index)=>previous(row.chargeType) && (!row.rowId || row.rowId>index))) return;
  return mapped;
}

function syncRow(ctx,form,i,categoryChanged=false) {
  const {tr}=ctx;
  const input=name=>form.elements.namedItem(name+i);
  const type=input('chargeType').value;
  const actual=type==='Actual';
  const visible=(name,on)=>{
    const el=input(name);
    el.disabled=!on;
    el.closest('.field').hidden=!on;
  };
  visible('rowId',previous(type));
  visible('amount',actual);
  visible('rate',!actual);
  input('rate').labels[0].firstChild.data=(type==='On Item Quantity'?tr('المبلغ لكل وحدة'):tr('النسبة المئوية'))+' ';
  let inclusive=!actual;
  if (ctx.purchase) {
    const category=input('category').value;
    const direction=input('addDeductTax');
    // The ERPNext form only offers deductions for Total. Preserve a combined
    // valuation deduction already present in an imported or saved record.
    if (categoryChanged && category!=='Total' && direction.value==='Deduct') direction.value='';
    const deduct=direction.querySelector('option[value="Deduct"]');
    deduct.disabled=category!=='Total' && !(category==='Valuation and Total' && direction.value==='Deduct');
    const allocate=input('allocateFullAmountToStockItems');
    allocate.disabled=!actual || !category || category==='Total';
    allocate.closest('label').hidden=allocate.disabled;
    if (allocate.disabled) allocate.checked=true;
    inclusive=inclusive && category!=='Valuation';
  }
  for (const name of ['includedInPrintRate','includedInPaidAmount']) {
    if (!inclusive) input(name).checked=false;
    input(name).disabled=!inclusive;
  }
}

function previewPanel({tr,E,state,purchase}) {
  const precision=currencyPrecision(state);
  const step=precision===3?'0.001':'0.01';
  return '<section class="stax-preview"><h3>'+E(tr('معاينة الحساب'))+' · '+E(baseCurrency(state))+'</h3>'+
    '<div class="stax-sample"><label>'+E(tr('طريقة المعاينة'))+'<select data-stax-mode><option value="invoice">'+
    E(purchase?tr('فاتورة شراء'):tr('فاتورة مبيعات'))+'</option><option value="paid">'+E(tr('سند الدفع'))+'</option></select></label>'+
    '<label>'+E(purchase?tr('قيمة أصناف المخزون'):tr('المبلغ التجريبي'))+
    '<input data-stax-net type="number" min="0" step="'+step+'" value="100"></label><label>'+E(tr('الكمية'))+
    '<input data-stax-qty type="number" min="0.001" step="0.001" value="1"></label>'+
    (purchase?'<label>'+E(tr('قيمة بند غير مخزني'))+'<input data-stax-service type="number" min="0" step="'+step+'" value="0"></label>':'')+
    '</div>'+
    '<div data-stax-result aria-live="polite"></div></section>';
}

function updatePreview(ctx,form) {
  const {state,tr,E,M,purchase}=ctx;
  const output=form.querySelector('[data-stax-result]');
  const amount=form.querySelector('[data-stax-net]'),quantity=form.querySelector('[data-stax-qty]');
  const paid=form.querySelector('[data-stax-mode]').value==='paid';
  try {
    const rows=getRows(form,Object.fromEntries(new FormData(form)));
    const precision=currencyPrecision(state);
    if (!amount.value || !amount.validity.valid || !quantity.value || !quantity.validity.valid) throw RangeError();
    const net=Math.round(Number(amount.value)*10**precision);
    const items=[{net,qty:quantity.value}];
    if (purchase) {
      const service=form.querySelector('[data-stax-service]');
      if (!service.validity.valid) throw RangeError();
      if (Number(service.value)>0) {
        if (!net) items.pop();
        items.push({net:Math.round(Number(service.value)*10**precision),qty:'1',isStockItem:false});
      }
    }
    const calculate=purchase?calculatePurchaseCharges:calculateSalesCharges;
    const result=calculate(paid?rows.map(row=>({...row,includedInPrintRate:row.includedInPaidAmount})):rows,items,precision);
    const cell=(label,value)=>'<span>'+E(label)+'<strong>'+M(value)+'</strong></span>';
    const effects=purchaseLabels(tr);
    const breakdown=result.charges.map((row,i)=>'<div><span>'+E((i+1)+' · '+(rows[i].description || '—'))+
      (purchase?'<small>'+E(effects.categories[rows[i].category])+'</small>':'')+'</span>'+
      M(rows[i].addDeductTax==='Deduct'?-row.amount:row.amount)+M(row.total)+'</div>').join('');
    const total=purchase?tr('المستحق للمورد'):tr('الإجمالي');
    output.innerHTML='<div class="stax-totals">'+cell(tr('الصافي'),result.net)+
      cell(purchase?tr('صافي الرسوم على الفاتورة'):tr('الضرائب والرسوم'),result.tax)+
      (purchase?cell(tr('أثر الرسوم على المخزون'),result.valuation):'')+
      cell(total,result.total)+'</div><div class="stax-breakdown"><div><span>'+E(tr('البند'))+'</span>'+
      '<span>'+E(tr('المبلغ'))+'</span><span>'+E(total)+'</span></div>'+breakdown+'</div>';
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    output.innerHTML='<p class="warn">'+E(tr('راجع قيم المعاينة ودقة العملة والبنود المشمولة في المبلغ.'))+'</p>';
  }
}

function mountEditor(ctx,form,accounts,initial,templates) {
  const {tr}=ctx;
  const list=form.querySelector('[data-stax-lines]');
  const add=form.querySelector('[data-stax-add]');
  const error=form.querySelector('.form-error');
  const input=name=>form.elements.namedItem(name);
  const centers=new Map(ctx.state.setup.filter(postingCenter).map(c=>[c.ref,c.date]));
  const filterCenters=()=>{
    for (const select of form.querySelectorAll('select[name^="center"]')) {
      for (const option of select.options) option.disabled=!option.selected && centers.get(option.value)>input('date').value;
      // Do not silently erase a selected center if the effective date moves
      // before its creation. Preserve it and require a deliberate change.
      const invalid=centers.get(select.value)>input('date').value;
      select.setCustomValidity(invalid?tr('مركز تكلفة')+' · '+tr('من تاريخ')+' '+centers.get(select.value):'');
      if (invalid) select.closest('details').open=true;
    }
  };
  const blank=()=>{
    const vat=accounts.find(a=>a.code===(ctx.purchase?'113':'213'));
    return {chargeType:'On Net Total',account:vat?.code || '',description:vat?.name || '',
      rate:vat?.taxRate || ctx.state.accountingSettings?.[ctx.purchase?'purchaseTax':'saleTax'] || '0',amount:'0'};
  };
  const replace=(rows,focus)=>{
    list.innerHTML=rows.map((r,i)=>editorRow(ctx,accounts,r,i,rows.length)).join('');
    for (let i=0;i<rows.length;i++) syncRow(ctx,form,i);
    filterCenters();
    add.disabled=rows.length>=50;
    error.textContent='';
    updatePreview(ctx,form);
    if (focus!==undefined) focusDialogField(input('chargeType'+focus));
  };
  replace(initial || [blank()]);
  form.addEventListener('click',event=>{
    const button=event.target.closest('[data-stax-op],[data-stax-add]');
    if (!button || button.disabled) return;
    const rows=getRows(form,Object.fromEntries(new FormData(form)));
    if (button===add) return replace([...rows,blank()],rows.length);
    const i=Number(button.closest('[data-stax-line]').dataset.staxLine);
    const op=button.dataset.staxOp;
    const changed=rearrange(rows,i,op);
    if (!changed) {
      error.textContent=tr('غيّر البند المرجعي قبل نقل هذا البند أو حذفه.');
      error.scrollIntoView({block:'nearest'});
      return;
    }
    replace(changed,op==='remove'?Math.min(i,changed.length-1):op==='up'?i-1:i+1);
  });
  const update=event=>{
    const target=event.target;
    const line=target.closest('[data-stax-line]');
    if (target===input('code') && !target.readOnly)
      target.setCustomValidity(templates.some(t=>t.code===target.value.trim())?tr('مرجع مكرر'):'');
    if (target===input('date') || target.matches('select[name^="center"]')) filterCenters();
    if (target===input('disabled') && target.checked) input('isDefault').checked=false;
    if (target===input('isDefault') && target.checked) input('disabled').checked=false;
    const notice=form.querySelector('[data-stax-default]');
    if (notice) notice.hidden=!input('isDefault').checked;
    if (line) {
      const i=Number(line.dataset.staxLine);
      if (target===input('chargeType'+i) || target===input('category'+i) || target===input('addDeductTax'+i))
        syncRow(ctx,form,i,target===input('category'+i));
      if (target===input('account'+i)) {
        const account=accounts.find(a=>a.code===target.value);
        if (account) {
          input('description'+i).value=account.name;
          if (input('chargeType'+i).value!=='Actual') input('rate'+i).value=account.taxRate || '0';
        }
      }
    }
    if (line || target.closest('.stax-sample')) updatePreview(ctx,form);
  };
  form.addEventListener('input',update);
  form.addEventListener('change',update);
}

export function openEditor(ctx,company,t) {
  const {state,tr,tf,df,newRef,formHTML,defaultDate,E,dialog,I,purchase,prefix,templates,chargeTitle}=ctx;
  const accounts=(purchase?purchaseTaxAccounts:salesTaxAccounts)(state.chartOfAccounts);
  const current=templates.find(row=>row.isDefault && row.code!==t.code);
  const categories=new Set([...templates.map(row=>row.taxCategory),
    ...(state.items || []).map(row=>purchase?row.purchaseTaxCategory:row.salesTaxCategory)]);
  const fields=[tf('name',tr('اسم القالب'),t.name),{...tf('code',tr('الرمز'),t.code || newRef('VAT')),readOnly:!!t.code,maxLength:t.code?80:50},
    {...df('date',tr('من تاريخ'),t.date || defaultDate('tax_template')),min:'2000-01-01',max:'2099-12-31'},
    {...tf('taxCategory',tr('الفئة الضريبية'),t.taxCategory,false),list:'stax-categories'}];
  const extra='<datalist id="stax-categories">'+[...categories].filter(Boolean).map(value=>'<option value="'+E(value)+'"></option>').join('')+
    '</datalist><div class="stax-flags">'+check(E,'isDefault',tr('افتراضي'),t.isDefault)+check(E,'disabled',tr('معطّل'),t.disabled)+'</div>'+
    (current?'<p class="caption" data-stax-default hidden>'+E(tr('سيحل هذا القالب محل القالب الافتراضي الحالي.'))+' '+E(current.name)+'</p>':'')+
    '<section class="stax-charges"><h3>'+E(chargeTitle)+'</h3><div data-stax-lines></div>'+
    '<button type="button" class="btn small" data-stax-add>'+I('plus')+E(tr('إضافة بند'))+'</button></section>'+previewPanel(ctx);
  dialog(t.code?tr('تعديل القالب'):tr('إضافة قالب'),tr('الشركة')+' · '+company+' · '+baseCurrency(state),
    formHTML(prefix+'save',fields,extra,'class="stax-form" data-version="'+(t.version || 0)+'"'));
  mountEditor(ctx,document.getElementById(prefix+'save'),accounts,t.rows,templates);
}
