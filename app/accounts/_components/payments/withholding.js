import { currencyPrecision } from '../../../../public/base-currency.js';
import { categoryForParty, withholdingRate } from '../../../../public/withholding-categories.js';
import { paymentWithholding, withholdingHistory, withholdingPortion } from '../../../../public/withholding-history.js';
import { taxCategoryKey } from '../../../../public/sales-tax-templates.js';

const categories = state => (state.professional ?? []).filter(row =>
  row.kind === 'tax-withholding-category' && !row.disabled && !row.deleted);

export function paymentCategoryFields({state,tr,sf},source={}) {
  const records = categories(state);
  if (!records.length && !source.withholdingCategory) return [];
  const choices = records.map(c=>[c.code,c.name+' · '+c.code]);
  // Never replace an unavailable draft selection with a different category.
  if (source.withholdingCategory && !records.some(r=>r.code===source.withholdingCategory))
    choices.push([source.withholdingCategory,source.withholdingCategory+' · '+tr('غير متاح')]);
  const groups = new Set(records.flatMap(c=>c.rates.map(row=>row.group)).filter(Boolean));
  if (source.withholdingGroup) groups.add(source.withholdingGroup);
  return [
    {...sf('withholdingCategory',tr('فئة الاستقطاع الضريبي'),choices,source.withholdingCategory,false,
      tr('الاستقطاع التلقائي')),emptyLabel:tr('بدون استقطاع')},
    {...sf('withholdingGroup',tr('مجموعة الاستقطاع'),[...groups].map(g=>[g,g]),source.withholdingGroup,false),
      emptyLabel:tr('افتراضي')},
  ];
}

function show(input,visible) {
  if (input) input.closest('.field').hidden = input.disabled = !visible;
}

// Manual rates, legacy templates and a dated category are mutually exclusive.
// Preserve explicit choices until a new invoice or supplier is selected.
export function paymentCategory(form,state,tr,party,changed,automatic=true) {
  const f = form.elements;
  const select = f.withholdingCategory;
  if (!select) return;
  const group = f.withholdingGroup;
  const pay = (form.dataset.type || f.type?.value)==='pay';
  const help = select.closest('.field').querySelector('small');
  select.setCustomValidity('');
  help.textContent = '';
  const matchingGroup = link => link?.category.rates.find(row =>
    taxCategoryKey(row.group)===taxCategoryKey(link.group))?.group || '';
  if (pay && (changed==='party' || changed==='invoice' ||
      (changed==='restore' || !changed) && !select.dataset.ready && !select.value)) {
    const link = automatic && !f.taxTemplate?.value && !f.withholdingRate?.value &&
      categoryForParty(state,'supplier',party);
    select.value = link?.category?.code || '';
    group.value = link ? matchingGroup(link) : '';
    if (link) {
      const section = select.closest('details');
      if (section) section.open = true;
    }
  }
  select.dataset.ready = 'yes';
  show(select,pay);
  const active = pay && !!select.value;
  show(f.taxTemplate,pay && !active);
  show(f.withholdingRate,pay && !active);
  const category = active ? categories(state).find(c=>c.code===select.value) : undefined;
  const groups = new Set(category?.rates.map(row=>row.group));
  if (changed==='withholdingCategory') {
    const link = categoryForParty(state,'supplier',party);
    group.value = link?.category.code===select.value ? matchingGroup(link) : '';
    if (!groups.has(group.value) && groups.size===1) group.value=[...groups][0];
  }
  for (const option of group.options) {
    option.hidden = option.disabled = !!option.value && !groups.has(option.value) && !option.selected;
  }
  show(group,active && (!!group.value || [...groups].some(Boolean)));
  if (!active) return;
  if (f.taxTemplate) f.taxTemplate.value='';
  f.withholdingRate.value='';
  const args = {date:f.date.value,group:group.value,party,side:'supplier',ref:f.ref?.value};
  const row = withholdingRate(category,args.date,args.group);
  const error = row ? '' : tr('لا توجد نسبة استقطاع سارية للمجموعة والتاريخ المحدّدين.');
  help.textContent = error || row.rate+'% · '+category.account;
  if (form.dataset.type) select.setCustomValidity(error);
  return {category,error,help,context:row && {...args,digits:currencyPrecision(state),
    ...withholdingHistory(state,category,args)}};
}

// Apply the same ordered allocations as posting. The payment currency is
// rounded separately from the base-currency tax at the settlement rate.
export function applyPaymentCategory(selection,bill,amounts) {
  if (!selection) return amounts;
  const {category,context,error} = selection;
  if (error || !amounts || (bill?.account!=='211' && (bill?.side!=='ap' || bill.account==='212'))) return;
  const {paymentAmount,value=paymentAmount} = amounts;
  const quote = paymentWithholding(category,context,bill,value);
  if (!quote || quote.tax>=value) return;
  const paymentTax = withholdingPortion(paymentAmount,quote.tax,value);
  if (paymentTax==null || paymentTax>=paymentAmount || (quote.tax && !paymentTax)) return;
  context.prior += quote.base;
  context.priorTax += quote.tax;
  return {...amounts,tax:quote.tax,paymentTax,paymentNet:paymentAmount-paymentTax};
}
