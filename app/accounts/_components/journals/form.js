import {baseCurrency} from '../../../../public/base-currency.js';
import {dimensionKey,rowPrefix} from '../../../../public/accounting-dimensions.js';
import {accountLabel} from '../ledger/account-scope.js';
import {dimensionHeaders,rowDimensionFields} from '../ledger/custom-dimensions.js';
import {setupFields} from '../ledger/templates.js';
import {voucherTypes} from './types.js';
import {companyField} from './automation.js';
import {writeOffPanel} from './write-off.js';
import {periodicPanel} from './periodic.js';
import {disposalPanel} from './disposal.js';
import {withholdingPanel} from './withholding.js';

const definition = (state,type)=>state.setup?.filter(r=>r.type===type)
  .map(r=>[r.ref,r.name+' · '+r.ref]) ?? [];
const grid = (ctx,fields)=>'<div class="form-grid">'+fields.map(ctx.field).join('')+'</div>';
const optionalDetails = (ctx,title,fields,open,css)=>
  '<details class="acc-options '+css+'"'+(open?' open':'')+'><summary>'+ctx.E(title)+'</summary>'+grid(ctx,fields)+'</details>';

function scopeValues(line) {
  const values = {center:line.center,book:line.book,project:line.project};
  for (const [code,value] of Object.entries(line.dimensions ?? {})) values[dimensionKey(code)] = value;
  return values;
}
export function populateLine(form,index,line) {
  const f = form.elements;
  for (const [key,value] of Object.entries(scopeValues(line))) {
    const el = f.namedItem(rowPrefix(index)+key);
    if (el && value) el.value = value;
  }
}

export function journalRow(ctx,index,line={},side='') {
  const {state,E,tr,field,sf,nf,tf,btn} = ctx;
  const linked = side==='periodic' || side==='asset_disposal' || side && line.reference;
  const original = linked && line.invoiceAmount && state.invoices.find(b=>b.ref===line.reference)?.foreign;
  const account = linked ? {...tf('account'+index,tr('الحساب'),line.account),readOnly:true,
    help:state.accounts[line.account]?.[0]} :
    sf('account'+index,tr('الحساب'),side?ctx.offsets[side]:ctx.journalAccounts,line.account);
  const amount = (key,title)=>field({...nf(key+index,title,line[key]),required:false,readOnly:!!side,max:'10000000000'});
  // A deleted quote must not implicitly switch a saved foreign amount to the base currency.
  const rates = line.rateRef && !ctx.journalRates.some(([ref])=>ref===line.rateRef)
    ? [[line.rateRef,line.rateRef],...ctx.journalRates] : ctx.journalRates;
  const fx = !side && rates.length ? [{...sf('rateRef'+index,tr('سعر الصرف'),rates,line.rateRef,false),
    emptyLabel:baseCurrency(state)}] : [];
  const details = optionalDetails(ctx,tr('تفاصيل البند'),[
    ...(linked && line.invoiceAmount ? [{...tf('invoiceAmount'+index,tr('المبلغ بعملة الفاتورة')+' · '+
      (original?.currency || line.currency || ''),line.invoiceAmount),readOnly:true}] : []),
    ...fx, {...tf('party'+index,tr('الطرف'),line.party,false),list:side?'':'je-parties',readOnly:!!side},
    {...tf('reference'+index,tr('مرجع المستند'),line.reference,false),list:side?'':'je-references',readOnly:!!side,maxLength:80},
    {...tf('remark'+index,tr('ملاحظة البند'),line.remark,false),maxLength:500,full:true},
  ],line.rateRef || line.party || line.reference || line.remark,'je-line-info');
  return '<div class="acc-line" data-line="'+index+'">'+
    field(account)+amount('debit',tr('مدين'))+amount('credit',tr('دائن'))+
    '<div class="je-tools"><button type="button" class="btn small ghost" data-je-duplicate="'+index+'" title="'+E(tr('تكرار البند'))+
    '" aria-label="'+E(tr('تكرار البند'))+'">'+ctx.I('copy')+'</button>'+btn(tr('حذف'),'acc-remove','','small ghost danger')+'</div>'+
    '<div class="je-info caption"><span data-je-account></span><span data-je-amount></span></div>'+
    rowDimensionFields(ctx,index)+details+'</div>';
}

export function editorContext(ctx) {
  const {state,tr} = ctx;
  const manual = state.chartOfAccounts.filter(a=>a.manual && !a.disabled && !a.isGroup && !a.frozen);
  const choices = accounts=>accounts.map(a=>[a.code,accountLabel(a)]);
  const journalAccounts = choices(manual);
  const offsets = {ar:choices(manual.filter(a=>a.group==='expense')),ap:choices(manual.filter(a=>a.group==='income'))};
  const purposes = {market:tr('سعر السوق'),buy:tr('شراء'),sell:tr('بيع')};
  const journalRates = [...(state.fx?.rates ?? [])].sort((a,b)=>b.date.localeCompare(a.date))
    .map(r=>[r.ref,[r.currency,r.fxRate,purposes[r.purpose],r.date,r.ref].filter(Boolean).join(' · ')]);
  return {...ctx,journalAccounts,journalRates,offsets};
}

export function journalForm(ctx,source,lines,action) {
  const {state,E,tr,sf,tf,df,formHTML,field,newRef,defaultDate,btn} = ctx;
  const templates = definition(state,'journal_template');
  const methods = definition(state,'payment_mode');
  const draft = action==='draft', copy = action==='copy';
  const type = source.voucherType ?? 'journal';
  const day = type==='opening'?state.start:(!copy && source.date || defaultDate('journal'));
  const scope = scopeValues(source);
  const header = [
    sf('voucherType',tr('نوع القيد'),Object.entries(voucherTypes(tr)),type),
    {...df('date',tr('تاريخ الترحيل'),day),min:state.start,max:state.mode==='live'?ctx.today():undefined},
    {...tf('ref',tr('رقم المستند'),draft?source.ref:newRef('journal')),maxLength:80},
    ...(templates.length?[sf('journalTemplate',tr('قالب قيد'),templates,source.journalTemplate,false)]:[]),
    ...dimensionHeaders(setupFields('journal',ctx),tr).map(f=>({...f,value:scope[f.name] ?? f.value})),
    ...(methods.length?[sf('paymentMode',tr('طريقة الدفع'),methods,source.paymentMode,false)]:[]),
  ];
  const bank = [
    {...tf('referenceNo',tr('رقم الشيك أو المرجع'),copy?'':source.referenceNo,false),maxLength:140},
    df('referenceDate',tr('تاريخ المرجع'),copy?'':source.referenceDate,false),
  ];
  const more = [
    {...tf('party',tr('الطرف'),source.party,false),list:'je-parties'},
    {...tf('billNo',tr('رقم الفاتورة'),copy?'':source.billNo,false),maxLength:140},
    df('billDate',tr('تاريخ الفاتورة'),copy?'':source.billDate,false),
    df('dueDate',tr('تاريخ الاستحقاق'),copy?'':source.dueDate,false),
  ];
  const references = (state.events ?? []).filter(e=>!e.voided);
  const parties = [...new Set(references.map(e=>e.party).filter(Boolean))];
  const choices = '<datalist id="je-parties">'+parties.map(p=>'<option value="'+E(p)+'"></option>').join('')+'</datalist>'+
    '<datalist id="je-references">'+references.map(e=>'<option value="'+E(e.ref)+'">'+
      E([e.date,ctx.TYPE[e.type],e.party].filter(Boolean).join(' · '))+'</option>').join('')+'</datalist>';
  return formHTML('acc-journal',header,
    companyField(ctx,copy ? {} : source)+
    optionalDetails(ctx,tr('بيانات المرجع البنكي'),bank,type==='bank' || source.referenceNo,'je-bank')+
    writeOffPanel(ctx)+
    periodicPanel(ctx,source)+
    disposalPanel(ctx,source)+
    '<div class="je-title"><h3>'+E(tr('بنود القيد'))+'</h3><span class="caption" data-je-count></span></div>'+
    '<div class="acc-lines">'+lines.map(({index,line})=>journalRow(ctx,index,line,
      source.disposal?'asset_disposal':source.periodic?'periodic':source.writeOffSide)).join('')+'</div>'+
    '<div class="je-footer">'+btn(tr('إضافة سطر'),'acc-add','','small','plus')+
    '<button type="button" class="btn small" data-je-balance>'+E(tr('موازنة القيد'))+'</button></div>'+
    '<div class="acc-line-totals" aria-live="polite"></div><p class="caption" data-je-hint></p>'+
    field({...ctx.noteField(),label:tr('بيان القيد'),value:source.note || '',help:tr('اتركه فارغًا لتوليد البيان تلقائيًا.')})+
    optionalDetails(ctx,tr('المزيد من المعلومات'),more,source.party || source.billNo || source.dueDate,'je-more')+choices+
    withholdingPanel(ctx,source,lines)+
    '<details class="acc-options je-preview"><summary>'+E(tr('معاينة القيد'))+'</summary><div></div></details>',
    'data-journal-entry="yes" data-value=""');
}
