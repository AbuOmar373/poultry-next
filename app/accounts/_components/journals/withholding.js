import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {journalWithholding,withholdingRows,withholdingVouchers} from '../../../../public/journal-withholding.js';
import {categoryForParty,withholdingRate} from '../../../../public/withholding-categories.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {decimal} from '../payments/allocation.js';

// Printing and CSV show the posted party amount. Keep the source document
// gross for amendments and repeats, including the original exchange quote.
export function netSource(source,w,index,baseDigits,precision,fxRate) {
  if (!w?.tax || w.line!==index+1) return source;
  const side = Number(source.debit)?'debit':'credit';
  if (!source.rateRef) return {...source,[side]:decimal(w.net,baseDigits)};
  const gross = minorUnits(source[side],precision);
  const rate = minorUnits(fxRate,6);
  if (!rate || !gross || !Number.isInteger(precision)) return source;
  const divisor = BigInt(rate);
  const scaled = BigInt(w.tax)*10n**BigInt(precision+6-baseDigits);
  const tax = (scaled+divisor/2n)/divisor;
  const net = BigInt(gross)+(w.side==='supplier'?-tax:tax);
  return {...source,[side]:decimal(net,precision)};
}

// Legacy templates have arbitrary references, including a possible leading
// '@'. Escape them so a category with the same code remains a distinct choice.
const templateId = ref => ref?.startsWith('@') ? '@'+ref : ref;
const categoryId = value => value?.startsWith('@') && !value.startsWith('@@') ? value.slice(1) : '';
const templateRef = value => value?.startsWith('@@') ? value.slice(1) : value;
const definitions = state => (state.professional ?? []).filter(c=>c.kind==='tax-withholding-category' && !c.deleted && !c.disabled);
const groups = category => [...new Set((category?.rates ?? []).map(r=>r.group).filter(Boolean))];

export function withholdingPanel(ctx,source,lines) {
  const {state,tr,sf,tf,nf,E,field} = ctx;
  const w = source.withholding ?? {};
  const choices = definitions(state);
  const categories = [...choices.map(d=>['@'+d.code,d.name+' · '+d.code]),
    ...(state.setup ?? []).filter(d=>d.type==='tax_template' && d.appliesTo==='pay')
      .map(d=>[templateId(d.ref),d.name+' · '+d.percent+'%'])];
  const selected = w.category ? '@'+w.category : templateId(w.template);
  if (selected && !categories.some(([id])=>id===selected)) categories.push([selected,w.category || w.template]);
  const available = groups(choices.find(c=>c.code===w.category));
  if (w.group && !available.includes(w.group)) available.push(w.group);
  const controls = [
    {...sf('jeTaxLine',tr('بند الطرف'),lines.map((r,i)=>[r.index,i+1]),lines[w.line-1]?.index,false),
      emptyLabel:tr('تلقائي')},
    {...sf('jeTaxTemplate',tr('فئة الاستقطاع الضريبي'),categories,selected,false),emptyLabel:tr('نسبة مخصصة')},
    {...sf('jeTaxGroup',tr('مجموعة الاستقطاع الضريبي'),available.map(v=>[v,v]),w.group,false),emptyLabel:tr('بدون مجموعة')},
    {...nf('jeTaxRate',tr('نسبة الاستقطاع'),w.rate,'0.01',0.01),max:99.99,required:false},
    {...nf('jeTaxOverride',tr('تعديل مبلغ الاستقطاع'),w.override),required:false},
    {...tf('jeTaxReason',tr('سبب التعديل'),w.reason,false),maxLength:500},
  ];
  return '<details class="acc-options je-withholding"'+(w.side?' open':'')+'><summary>'+
    E(tr('الاستقطاع التلقائي'))+'</summary>'+field({...sf('jeTaxSide',tr('نوع الطرف'),
      [['supplier',tr('مورد')+' · '+tr('دائن')],['customer',tr('عميل')+' · '+tr('مدين')]],w.side,false),
      emptyLabel:tr('بدون استقطاع')})+
    '<div data-je-tax-options><p class="caption">'+E(tr('أدخل المبالغ قبل الاستقطاع وحدد طرفًا واحدًا في القيد أو بنوده. تُستبعد ضريبة القيمة المضافة من الحساب.'))+
    '</p><div class="form-grid">'+controls.map(field).join('')+'</div>'+
    '<label class="checkbox-row"><input type="checkbox" name="jeIgnoreThreshold" value="yes"'+
    (w.ignoreThreshold?' checked':'')+'> '+E(tr('تجاهل حد الاستقطاع'))+'</label>'+
    '<output data-je-tax-summary aria-live="polite"></output></div></details>';
}

export function withholdingOptions(raw,indices) {
  if (!raw.jeTaxSide || !withholdingVouchers.has(raw.voucherType)) return;
  const index = indices.findIndex(i=>String(i)===raw.jeTaxLine);
  const category = categoryId(raw.jeTaxTemplate);
  return {side:raw.jeTaxSide,...(index>=0 && {line:index+1}),
    ...(category ? {category,...(raw.jeTaxGroup && {group:raw.jeTaxGroup})} :
      raw.jeTaxTemplate ? {template:templateRef(raw.jeTaxTemplate)} : {rate:raw.jeTaxRate}),
    ...(raw.jeIgnoreThreshold==='yes' && {ignoreThreshold:true}),
    ...(raw.jeTaxOverride && {override:raw.jeTaxOverride,reason:raw.jeTaxReason})};
}

function selectCategory(ctx,f,indices,changed='') {
  const {state,tr} = ctx;
  const picker = f.jeTaxTemplate, group = f.jeTaxGroup;
  const party = f.party.value.trim() || indices.map(i=>f['party'+i].value.trim()).find(Boolean);
  const link = categoryForParty(state,f.jeTaxSide.value,party);
  const automatic = changed==='jeTaxSide' || changed.startsWith('party') || changed.startsWith('reference');
  if (changed==='jeTaxTemplate' || changed==='jeTaxGroup' || changed==='jeTaxRate') picker.dataset.manual='yes';
  const suggest = automatic && !picker.dataset.manual && (!picker.value || picker.dataset.suggested);
  if (suggest) {
    picker.value = link?'@'+link.category.code:'';
    picker.dataset.suggested = picker.value;
    f.jeTaxRate.value='';
  }
  const code = categoryId(picker.value);
  const category = definitions(state).find(c=>c.code===code);
  if (group.dataset.code!==code || suggest) {
    const current = group.dataset.code==null ? group.value : '';
    const available = groups(category);
    if (current && !available.includes(current)) available.push(current);
    group.replaceChildren(new Option(tr('بدون مجموعة'),''),...available.map(v=>new Option(v,v)));
    group.dataset.code=code;
    group.value = current || (link?.category.code===code && (suggest || changed==='jeTaxTemplate') ? link.group : '');
  }
  group.disabled = !code || group.options.length<2;
  group.closest('.field').hidden = group.disabled;
  return category;
}

export function withholdingTotals(totals,w) {
  if (!w?.tax) return totals;
  const increase = w.side==='customer'?w.tax:0;
  return {...totals,rows:withholdingRows(totals.rows,w),credit:totals.credit+increase,debit:totals.debit+increase};
}

export function updateWithholding(ctx,form,indices,totals,setup,changed) {
  const {tr,state,E,M} = ctx;
  const f = form.elements;
  const panel = form.querySelector('.je-withholding');
  panel.hidden = !withholdingVouchers.has(f.voucherType.value);
  f.jeTaxSide.disabled = panel.hidden;
  const options = panel.querySelector('[data-je-tax-options]');
  options.hidden = panel.hidden || !f.jeTaxSide.value;
  f.jeTaxSide.setCustomValidity('');
  for (const node of options.querySelectorAll('input,select')) node.disabled = options.hidden;
  if (options.hidden) return;
  if (changed==='jeTaxSide' && !f.party.value) form.querySelector('.je-more').open = true;
  const picker = f.jeTaxLine;
  const selected = picker.value;
  picker.innerHTML = '<option value="">'+E(tr('تلقائي'))+'</option>'+indices.map((i,n)=>
    '<option value="'+i+'">'+E([n+1,f['account'+i].value].filter(Boolean).join(' · '))+'</option>').join('');
  if (indices.some(i=>String(i)===selected)) picker.value = selected;
  const definition = selectCategory(ctx,f,indices,changed);
  const rate = withholdingRate(definition,f.date.value,f.jeTaxGroup.value);
  const category = categoryId(f.jeTaxTemplate.value) ? undefined : setup.get(templateRef(f.jeTaxTemplate.value));
  f.jeTaxRate.readOnly = !!f.jeTaxTemplate.value;
  if (f.jeTaxRate.readOnly) f.jeTaxRate.value = rate?.rate ?? category?.percent ?? '';
  f.jeIgnoreThreshold.disabled = !category?.journalThreshold && !(Number(rate?.singleThreshold) || Number(rate?.cumulativeThreshold));
  f.jeIgnoreThreshold.closest('label').hidden = f.jeIgnoreThreshold.disabled;
  f.jeTaxReason.disabled = !f.jeTaxOverride.value;
  const raw = Object.fromEntries(new FormData(form));
  const withholding = withholdingOptions(raw,indices);
  const lines = indices.map(i=>({account:raw['account'+i],party:raw['party'+i]}));
  const event = {ref:raw.ref,party:raw.party,lines,date:raw.date,withholding,voucherType:raw.voucherType};
  const w = totals.valid && journalWithholding(event,totals.rows,currencyPrecision(state),category,state);
  const hint = options.querySelector('output');
  const error = withholding.category && !rate ? tr('لا توجد نسبة استقطاع سارية لهذا التاريخ والمجموعة.') :
    tr('اختر طرفًا واحدًا وبندًا مناسبًا وراجع نسبة الاستقطاع وحدّه ومبلغ التعديل.');
  hint.className = w?'good':'bad';
  f.jeTaxSide.setCustomValidity(w?'':error);
  hint.innerHTML = !w ? E(error) : [
    E(w.party),E(tr('المبلغ الخاضع'))+' '+M(w.taxable),
    ...(w.threshold?[E(tr('حد الاستقطاع للقيد'))+' '+M(w.threshold)]:[]),
    ...(w.prior?[E(tr('المبالغ السابقة في فترة الاستقطاع'))+' '+M(w.prior)]:[]),
    E(tr('الاستقطاع'))+' · '+E(w.account || 'WH1')+' '+M(w.tax),E(tr('الصافي'))+' '+M(w.net)+' '+E(baseCurrency(state)),
  ].join(' · ');
  return w || undefined;
}
