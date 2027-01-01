import { returnDiscount } from '../../../../public/installment-settlement.js';
import { applyStandardFields,mountCustomFields,mountCustomItem,readCustomFields } from '../../../stock/_components/custom-fields.js';
import { mountTracking, readTracking } from '../../../stock/_components/tracking.js';
import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { suggestBranchCenter, suggestWarehouse } from '../../../../public/invoice-branch.js';
import { extraAccountingFields, suggestDueDate } from '../ledger/forms.js';
import { collectDimensions, collectRowDimensions, dimensionKey, rowPrefix } from '../../../../public/accounting-dimensions.js';
import { dimensionHeaders, rowDimensionFields, updateRowDimensions } from '../ledger/custom-dimensions.js';
import { templateInput } from '../ledger/templates.js';
import { suggestTax } from '../ledger/professional-tax.js';
import { taxRuleFields } from '../../../../public/tax-rule-details.js';
import { bindWithholding, withholdingFields } from './withholding.js';
import { previewInvoiceWithholding } from '../../../../public/withholding-history.js';
import { bindInvoiceTaxFields, invoiceTaxFields } from './tax-rule-fields.js';
import { invoiceInstallments, invoiceMoney, lineItem } from './print.js';
import { bindFreight, freightTools, syncFreight } from './purchase-freight.js';
import { returnableLine } from '../parties/statements.js';
import { matchedOrderReturns } from './order-returns.js';
import { priceLines } from '../../../../public/invoice-lines.js';
import { itemTaxSources, combineItemTaxes, syncItemTax, collectItemTax, postedTemplates, draftItemTaxState } from '../../../../public/item-tax.js';
import { purchaseAdjustment } from '../../../../public/purchase-adjustment.js';
import { invoiceTemplates,templateLabel } from '../../../../public/sales-tax-templates.js';
import { priceForeignInvoice } from '../../../../public/invoice-currency.js';
import { stockConversions, stockThousandths, suggestedRate } from '../../../../public/stock-units.js';
import { saleProduct } from '../../../../public/sale-products.js';
import { readPackaging, renderPackaging } from '../../../../public/sale-packaging.js';
import { applyStockPrice, bundleOptions, bundlePreview, invoicePriceField, priceInput, saleBundles, saleItem } from '../../../../public/invoice-stock.js';
import { eggPackSize } from '../../../../public/egg-units.js';
import { stockFormulaQuantity, formulaNeedsRounding } from '../../../../public/conversion-formulas.js';
import { stockByRatio } from '../../../../public/conversion-ratios.js';
import { findUnit } from '../../../units/_components/units.js';
import { draftSubmit, editorLine, salePrice, invoiceDetails, invoiceExtras, invoicePayment, updateInvoicePayment } from './sales-editor.js';

export function types(tr) {
  return { credit_note: tr('إشعار دائن'), debit_note: tr('إشعار مدين') };
}

const rowsOf = form => [...form.querySelectorAll('[data-invoice-row]')];
const first = options => options.length === 1 ? options[0][0] : '';
const scaled = (value, digits) => Math.round(Number(value) * 10 ** digits);
const normalized = value => value.replace(/^\./, '0.');
const currency = (ctx,f) => f?.currency ?? baseCurrency(ctx.state);
const remaining = line => (scaled(line.qty, 3) - scaled(line.returnedQty || 0, 3)) / 1000;

function currencyOf({ state }, form) {
  const quote = state.fx?.rates.find(r => r.ref === form.elements.invoiceRateRef?.value);
  const wallet = quote && state.fx.accounts.find(a => a.currency === quote.currency);
  if (wallet) return { ...quote, precision: wallet.precision };
}

function newLine(ctx, type, id, previousTemplate, previousItemTax) {
  const { tr, E, field, sf, nf, state } = ctx;
  const sale = type === 'sale';
  const items = state.items.filter(i => !i.disabled && i.isStockItem !== false && !i.isFixedAsset && !i.hasVariants &&
    findUnit(state, i.unit, i.unitCode)?.enabled !== false && (sale ? i.isSalesItem : i.isPurchaseItem) !== false)
    .map(i => [i.code, i.code + ' · ' + i.name]);
  const locations = state.locations.map(loc => [loc.code, loc.name]);
  if (sale) items.push(...bundleOptions(state,tr));
  const templates = invoiceTemplates(state).filter(t=>t.appliesTo===type)
    .map(t=>[t.ref,templateLabel(t,tr)]);
  if (previousTemplate && !templates.some(([ref])=>ref===previousTemplate))
    templates.push([previousTemplate,previousTemplate+' · '+tr('غير متاح')]);
  const overrides=itemTaxSources(state,type).map(t=>[t.code,t.name+' · '+t.code]);
  if (previousItemTax && previousItemTax!=='!none' && !overrides.some(([code])=>code===previousItemTax))
    overrides.push([previousItemTax,previousItemTax+' · '+tr('غير متاح')]);
  const flocks = state.flocks.map(f => [f.code, f.code + ' · ' + (state.barns.find(b => b.code === f.barn)?.name || f.barn)]);
  const fields = [
    sf('item', sale ? tr('المنتج') : tr('الصنف'), items, first(items)),
    sf('location', tr('المستودع / الصومعة'), locations, locations.some(([code]) => code === 'MAIN') ? 'MAIN' : first(locations)),
    ...(sale ? [sf('flock', tr('القطيع'), flocks)] : []),
    sf('uom', tr('وحدة القياس'), []),
    nf('qty', tr('الكمية'), '', '0.001', 0.001),
    nf('price', tr('سعر الوحدة'), '', '0.0001'),
    {...nf('discountRate',tr('خصم البند (%)'),'','0.01'),max:99.99,required:false},
    ...(!sale ? [{ ...nf('freight', tr('النقل'), '0'), required:false }] : []),
    ...(templates.length ? [sf('taxTemplate',tr('قالب ضريبة'),templates,'',false)] : []),
    ...(overrides.length ? [{...sf('itemTaxTemplate',tr('قالب ضريبة الصنف'),
      [['!none',tr('دون قالب صنف')],...overrides],'',false),emptyLabel:tr('تلقائي')}] : []),
    { ...nf('taxRate', tr('ضريبة القيمة المضافة (%)'), state.accountingSettings?.[type + 'Tax'] || '0', '0.01'), max: 100 },
  ];
  const actions = '<div class="sales-row-actions">'+
    '<button type="button" class="btn small ghost" data-copy-line>'+E(tr('نسخ البند'))+'</button>'+
    '<button type="button" class="btn small ghost" data-up-line aria-label="'+E(tr('نقل البند لأعلى'))+'">↑</button>'+
    '<button type="button" class="btn small ghost" data-down-line aria-label="'+E(tr('نقل البند لأسفل'))+'">↓</button></div>';
  return `<fieldset class="acc-invoice-row" data-invoice-row="${id}">
    <legend></legend>
    <div class="acc-invoice-fields">${fields.map(def => field({ ...def, name:def.name + '_' + id })).join('')}</div>
    ${sale ? '<div data-line-packaging></div>' : ''}
    ${rowDimensionFields(ctx,id)}
    <div class="acc-row-foot">
      <small data-stock></small><span data-line-amount></span>
      ${actions}
      <button type="button" class="btn small ghost danger" data-remove-line>${E(tr('حذف البند'))}</button>
    </div>
  </fieldset>`;
}

function controls(row) {
  return Object.fromEntries([...row.querySelectorAll('select, input')].filter(el => el.name)
    .map(el => [el.name.startsWith('row-') ? el.name : el.name.split('_')[0], el]));
}

function linePackaging(row) {
  const container = row.querySelector('[data-line-packaging]');
  return container ? readPackaging(container) : undefined;
}

function configureLine({ state, tr }, row, changed, previous) {
  const c = controls(row);
  const type = row.form.dataset.type;
  const sale = type === 'sale';
  let item = saleItem(state,c.item.value,tr);
  // A copied or restored invoice must never switch between warehouse and
  // flock stock because the item definition changed while it was closed.
  if (sale && previous && item && (previous.product !== saleProduct(item) ||
      (previous.values.flock && !item.linkedToFlock))) {
    c.item.value = '';
    item = undefined;
  }
  const product = sale && item ? saleProduct(item) : 'item';
  const eggs = product === 'eggs';
  row.dataset.product = product;
  if (item?.bundle) row.dataset.bundleVersion=String(previous?.expectedBundleVersion ?? item.bundle.version);
  else delete row.dataset.bundleVersion;
  if (sale) {
    c.flock.disabled = c.flock.closest('.field').hidden = !item?.linkedToFlock;
    if (c.flock.disabled || changed === 'item') c.flock.value = '';
    c.location.disabled = c.location.closest('.field').hidden = product !== 'item';
    if (c.location.disabled) {
      c.location.value = '';
      delete c.location.dataset.manualLocation;
    }
  }
  if (changed === 'item' || changed === 'init') {
    const conversions = item?.bundle ? [{unit:item.unit,factor:'1'}] : stockConversions(state, item, type);
    const rules = eggs ? conversions.filter(eggPackSize) : conversions;
    if (previous?.values.location) c.location.dataset.manualLocation='yes';
    else if (!previous) suggestWarehouse(state,row.form.elements.branch?.value,c.location,item);
    c.uom.replaceChildren(...rules.map(rule => {
      const option = new Option(rule.unit, eggs ? findUnit(state,rule.unit,rule.code)?.name ?? rule.unit : rule.unit);
      option.conversion = rule;
      return option;
    }));
    if (!rules.length) c.uom.add(new Option(tr('اختر الصنف أولًا'), ''));
    const preferred = sale ? item?.salesUom : item?.purchaseUom;
    if (previous && item && !item.bundle) {
      const {unit,factor,formula,ratio} = previous.unit ?? {};
      const code = previous.unit?.code ?? findUnit(state,unit)?.code;
      c.uom.selectedIndex = rules.findIndex(r => (code ? r.code === code : r.unit === unit) &&
        r.factor === factor && r.formula === formula && r.ratio === ratio);
      if (previous.unit && !c.uom.value)
        c.uom.setCustomValidity(tr('تغيّرت وحدات الصنف. اختر الوحدة من جديد.'));
    } else if (preferred) {
      const code = findUnit(state,preferred)?.code;
      const index = rules.findIndex(r => code ? r.code === code : r.unit === preferred);
      if (index >= 0 || sale) c.uom.selectedIndex = index;
    }
  }
  const rule = c.uom.selectedOptions[0]?.conversion;
  const whole = (c.uom.selectedIndex === 0 && (eggs || item?.wholeUnit)) ||
    (rule && findUnit(state, rule.unit, rule.code)?.wholeUnit);
  if (changed !== 'currency') c.qty.min = c.qty.step = whole ? '1' : '0.001';
  if (!previous) {
    const rate = sale && !row.form.elements.invoiceRateRef?.value && item?.standardRate;
    c.price.value = rate && rule?.factor ? suggestedRate(rate,rule.factor) : '';
  }
}

function showStock({ state, tr, F }, row, c) {
  const stock = row.querySelector('[data-stock]');
  stock.textContent = '';
  c.qty.setCustomValidity('');
  if (!c.qty.value || !c.qty.validity.valid) return;
  const eggs = row.dataset.product === 'eggs';
  const item = state.items.find(i => i.code === c.item.value);
  const rule = c.uom.selectedOptions[0]?.conversion;
  if (!item || !rule) return;
  const qty = c.qty.value;
  let converted, rounded;
  if (rule.formula) {
    converted = scaled(stockFormulaQuantity(rule.formula,qty),3);
    rounded = formulaNeedsRounding(rule.formula,qty);
  } else if (rule.ratio && Number.isSafeInteger(scaled(qty,3))) {
    ({ result:converted, rounded } = stockByRatio(BigInt(scaled(qty,3)),rule.ratio) ?? {});
  } else converted = stockThousandths(qty,rule.factor);
  if (!converted) c.qty.setCustomValidity(tr('راجع الكمية. يقبل المخزون ثلاث منازل عشرية بعد التحويل.'));
  else if ((eggs || item.wholeUnit || findUnit(state,item.unit,item.unitCode)?.wholeUnit) && (rounded || converted % 1000))
    c.qty.setCustomValidity(tr('يجب أن تكون كمية المخزون عددًا صحيحًا.'));
  else if (eggs)
    stock.textContent = tr('عدد البيض') + ' ' + F(converted / 1000) + ' ' + tr('بيضة') +
      ' · ' + c.uom.value + ' × ' + F(rule.factor);
  else if (row.dataset.product === 'manure')
    stock.textContent = tr('الكمية') + ' ' + (rounded ? '≈ ' : '') + F(converted / 1000,3) + ' ' + item.unit;
  else {
    const balance = state.inventory.find(i => i.code === item.code)?.locations[c.location.value];
    const units = value => F(value / 1000,3) + ' ' + item.unit;
    stock.textContent = (c.uom.selectedIndex ? tr('كمية المخزون') + ' ' + (rounded ? '≈ ' : '') + units(converted) + ' · ' : '') +
      (balance == null ? '' : tr('المتاح في الموقع بنهاية الشهر') + ' ' + units(balance));
  }
}

// The same grouped VAT and cumulative FX rounding runs in the posting engine.
function priceForm(ctx,form) {
  const { E, tr, M } = ctx;
  const rows = rowsOf(form);
  const quote = currencyOf(ctx,form);
  const basePrecision = currencyPrecision(ctx.state);
  const precision = quote?.precision ?? basePrecision;
  const rate = scaled(quote?.fxRate ?? 1,6);
  const amount = invoiceMoney(ctx,quote);
  const f = form.elements;
  f.dueDate.min = f.billDate?.value || f.date.value;
  const missingRate = !!f.invoiceRateRef?.value && !quote;
  const rateError = missingRate || (quote && quote.date > f.date.value) ?
    tr('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.') : '';
  f.invoiceRateRef?.setCustomValidity(rateError);
  form.querySelector('[data-add-line]').disabled = rows.length >= 50;
  syncFreight(form,ctx.state,quote,rows.length);
  const templates=new Map(invoiceTemplates(ctx.state).filter(t=>t.appliesTo===form.dataset.type && t.date<=f.date.value)
    .map(t=>[t.ref,t]));
  const overrides=itemTaxSources(ctx.state,form.dataset.type);
  const inputs = rows.map((row,i) => {
    const c = controls(row);
    row.querySelector('legend').textContent = tr('البند') + ' ' + (i+1);
    row.querySelector('[data-remove-line]').disabled = rows.length <= 1;
    row.querySelector('[data-up-line]').disabled = i===0;
    row.querySelector('[data-down-line]').disabled = i===rows.length-1;
    row.querySelector('[data-copy-line]').disabled = rows.length>=50;
    if (c.taxTemplate) {
      const valid = !c.taxTemplate.value || templates.has(c.taxTemplate.value);
      c.taxTemplate.setCustomValidity(valid ? '' : tr('غير متاح'));
    }
    c.price.closest('.field').querySelector('label').textContent = tr('سعر الوحدة') + ' · ' +
      (missingRate ? '—' : currency(ctx,quote)) + ' *';
    if (c.freight) {
      c.freight.step = String(1 / 10 ** precision);
      c.freight.closest('.field').querySelector('label').textContent = tr('النقل') + ' · ' + currency(ctx,quote);
    }
    showStock(ctx,row,c);
    const {price} = salePrice(c.price.value,c.discountRate?.value);
    const values = { quantity:scaled(c.qty.value,3), price:scaled(price,4),
      freight:scaled(c.freight?.value || 0,precision), precision, basePrecision, rate, vat:0 };
    const line = Object.values(values).every(n => Number.isSafeInteger(n) && n >= 0) && priceForeignInvoice(values);
    const template=templates.get(c.taxTemplate?.value);
    const itemTax=syncItemTax(ctx.state,form,c,template,price,overrides,tr);
    return {net:line?.net,vat:scaled(c.taxRate.value,2),price,qty:normalized(c.qty.value || '0'),
      itemTax,template:template?.version || itemTax ? template : undefined};
  });
  combineItemTaxes(form.dataset.type,inputs).forEach((template,i)=>{inputs[i].template=template;});
  const result = priceLines(inputs,precision,rate,basePrecision);
  const totals = form.querySelector('[data-invoice-totals]');
  // A single free domestic line uses the stock-only posting path. Zero
  // foreign and mixed-price lines still follow the engine's restrictions.
  const free = rows.length===1 && !quote &&
    !result?.lines[0].charges?.some(Boolean) &&
    !Number(controls(rows[0]).discountRate.value) && inputs[0].price!=='' && Number(inputs[0].price)===0;
  const invalidAmount=line=>!line || !line.net || !line.bookNet ||
    (line.valuation!==undefined && (line.total<=0 || line.bookNet+line.bookTax<=0));
  rows.forEach((row,i) => {
    const line = result?.lines[i];
    const c = controls(row);
    c.price.setCustomValidity(!free && c.qty.value && c.price.value && invalidAmount(line) ?
      tr('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.') : '');
    const after = c.discountRate?.value && inputs[i].price ?
      E(tr('السعر بعد الخصم'))+' '+E(ctx.F(inputs[i].price,4))+' · ' : '';
    const detail=line?.charges?.map((value,j)=>{
      const row=inputs[i].template.rows[j];
      return E(row.description)+' '+(row.notApplicable && !value ? E(tr('غير منطبق')) :
        amount(row.addDeductTax==='Deduct'?-value:value));
    }).join(' · ');
    row.querySelector('[data-line-amount]').innerHTML = line && !missingRate ?
      after+(line.valuation ? E(tr('أثر الرسوم على المخزون'))+' '+amount(line.valuation)+' · ' : '')+(detail || E(tr('الضريبة'))+' '+amount(line.tax)) + ' · <strong>' + E(tr('الإجمالي')) + ' ' + amount(line.total) + '</strong>' : '—';
  });
  const wh=previewInvoiceWithholding(ctx.state,form,result,tr);
  const payable=wh && !wh.error ? {...result,total:wh.total,bookTotal:wh.bookTotal} : result;
  totals.innerHTML = missingRate ? E(rateError) : wh?.error ? E(wh.error) : result ? `<span>${E(tr('قبل الضريبة'))} ${amount(result.net)}</span>
    <span>${E(inputs.some(r=>r.template)?tr('الضرائب والرسوم'):tr('الضريبة'))} ${amount(result.tax)}</span>
    ${result.valuation ? `<span>${E(tr('أثر الرسوم على المخزون'))} ${amount(result.valuation)}</span>` : ''}
    ${wh ? '<span>'+E(tr('الاستقطاع'))+' '+amount(wh.delta)+'</span>' : ''}
    <strong>${E(tr('إجمالي الفاتورة'))} ${amount(payable.total)}</strong>
    ${quote ? '<span>' + E(tr('المقابل بالريال')) + ' ' + M(wh?.bookTotal ?? result.bookNet + result.bookTax) + '</span>' : ''}`
    : E(tr('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.'));
  const paymentError = updateInvoicePayment(ctx,form,rateError || wh?.error ? null : payable,quote,amount);
  const schedule = form.querySelector('[data-invoice-schedule]');
  if (f.termRef?.value && payable?.total > 0 && !rateError && !wh?.error && !paymentError && f.date.value) {
    const paid = f.includePayment?.checked ? scaled(f.paidAmount.value,precision) : 0;
    const amounts = {paid,balance:payable.total-paid};
    const invoice = {date:f.date.value,...amounts,paymentAllocations:form.previewAllocations,
      ...(quote && {foreign:{...quote,...amounts}})};
    schedule.innerHTML = invoiceInstallments(ctx,
      {type:form.dataset.type,termRef:f.termRef.value,billDate:f.billDate?.value},invoice);
  } else schedule.replaceChildren();
  return rateError || wh?.error || (!result || (!free && result.lines.some(invalidAmount)) ?
    tr('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.') : paymentError);
}

// Keep draft fields inside the open editor. A language switch may replace the
// dialog and translate unit labels while retaining the same conversion codes.
const editors = new WeakMap();

function captureLine(row, id = Number(row.dataset.invoiceRow)) {
  const c = controls(row);
  const old = rowPrefix(row.dataset.invoiceRow);
  return { id, customItem:row.customItemValues?.(),product:row.dataset.product, tracking:readTracking(row), packaging:linePackaging(row),
    unit:c.uom.selectedOptions[0]?.conversion, manualTax:c.taxRate.dataset.manualTax,
    ...priceInput(c),expectedBundleVersion:row.dataset.bundleVersion,
    values:Object.fromEntries(Object.entries(c).map(([key, el]) =>
      [key.replace(old,rowPrefix(id)),(key==='taxTemplate' && c.taxRate.dataset.salesTemplate) ||
        (key==='itemTaxTemplate' && el.dataset.suggested) ? '' : el.value])) };
}

export function capture(form) {
  const previous = rowsOf(form).map(row => captureLine(row));
  const dueEdited = form.elements.dueDate?.dataset.edited;
  return () => {
    const next = document.getElementById(form.id);
    if (next && next !== form) {
      // A live refresh must not upgrade an unsaved draft to somebody else's revision.
      if (form.dataset.originalRef) next.dataset.version = form.dataset.version;
      next.restoreCustom?.(form);
      editors.get(next)?.restore(previous,dueEdited);
    }
  };
}

function editInvoice(ctx,type,source,action) {
  if (action==='draft') ctx={...ctx,state:draftItemTaxState(ctx.state,source)};
  const { state, tr, E, dialog, formHTML, field, df, tf, noteField, newRef, defaultDate, I } = ctx;
  const sale = type === 'sale';
  const draft = action==='draft';
  const amendedFrom = action==='amend' ? source.ref : draft && source.amendedFrom;
  const date = draft ? source.date : defaultDate(type);
  const partyKey = source && (source.partyKey ?? state.invoices.find(i=>i.ref===(source.partyRef || source.ref))?.partyKey);
  const extra = dimensionHeaders(extraAccountingFields(type,ctx).filter(f => !['taxRate','taxTemplate','itemTaxTemplate'].includes(f.name)),tr);
  if (!sale) extra.find(f=>f.name==='dueDate').help =
    tr('تبدأ مهلة السداد من تاريخ فاتورة المورد عند إدخاله، وإلا فمن تاريخ الحركة.');
  if (source) {
    const branch=extra.find(f=>f.name==='branch');
    if (source.branch && !branch?.options.some(([code])=>code===source.branch)) {
      const option=[source.branch,source.branch+' · '+tr('غير متاح')];
      if (branch) branch.options.push(option);
      else extra.push(ctx.sf('branch',tr('الفرع'),[option],source.branch,false));
    }
    // The selected reporting month may predate an existing draft's quote.
    // Never reinterpret its unit prices as domestic rates in that case.
    if (source.invoiceRateRef) {
      let rates = extra.find(f=>f.name==='invoiceRateRef');
      if (!rates) {
        rates = ctx.sf('invoiceRateRef',tr('عملة الفاتورة وسعر الصرف'),[],'',false);
        rates.emptyLabel = baseCurrency(state);
        extra.push(rates);
      }
      if (!rates.options.some(([ref])=>ref===source.invoiceRateRef))
        rates.options.push([source.invoiceRateRef,source.invoiceRateRef+' · '+tr('غير متاح')]);
    }
    const values = {...source};
    for (const [key,value] of Object.entries(source.dimensions ?? {})) values[dimensionKey(key)] = value;
    if (!draft) delete values.dueDate;
    for (const field of extra) field.value = values[field.name] ?? '';
  }
  // Copies require a fresh supplier document reference, while amendments
  // retain the existing bill number because the source was cancelled.
  const bill = action==='copy' ? null : source;
  const taxChoices=invoiceTemplates(state).filter(t=>t.appliesTo===type);
  const allTaxes=sale?'salesTaxAll':'purchaseTaxAll';
  const fields = [df('date', tr('تاريخ الحركة'), date),
    { ...tf('ref', tr('رقم المستند'), draft ? source.ref : newRef(type)), maxLength:80 },
    { ...tf('party', sale ? tr('العميل') : tr('المورد'),source?.party ?? ''), partyType:type,partyKey },
    ...invoicePriceField(state,type,tr,ctx.sf,source?.priceList),
    ...(!sale ? [{...tf('supplierBill',tr('رقم فاتورة المورد'),bill?.supplierBill ?? '',false),maxLength:80},
      df('billDate',tr('تاريخ فاتورة المورد'),bill?.billDate ?? '',false)] : []),
    ...extra,...(taxChoices.some(t=>t.version) ?
      [{...ctx.sf(allTaxes,tr('قالب لكل البنود'),taxChoices.map(t=>[t.ref,templateLabel(t,tr)]),'',false),
        emptyLabel:tr('حسب البند')}] : [])];
  const body = `${invoiceTaxFields(ctx,type,source)}${withholdingFields(ctx,type,source)}${invoiceExtras(ctx,source,type)}<div data-invoice-lines></div>
    <button type="button" class="btn small" data-add-line>${I('plus')}${E(tr('إضافة بند'))}</button>
    ${sale?'':freightTools(ctx)}
    <div class="acc-line-totals" data-invoice-totals aria-live="polite"></div>
    ${invoicePayment(ctx,type)}
    <div data-invoice-schedule aria-live="polite"></div>
    ${field({...noteField(),value:source?.note || ''})}`;
  const id = 'acc-lines-' + type;
  const origin = amendedFrom ? tr('تعديل الفاتورة الملغاة')+' · '+amendedFrom :
    draft ? tr('مسودة')+' · '+source.ref : source ? tr('نسخة من')+' · '+source.ref : tr('فاتورة متعددة البنود');
  dialog((sale ? tr('فاتورة بيع') : tr('فاتورة شراء')) + ' · ' + origin,
    state.name,
    formHTML(id,fields,body,`data-type="${type}"`));
  const form = document.getElementById(id);
  mountCustomFields(ctx,form,type,draft?source:undefined,source?[source]:[]);
  bindInvoiceTaxFields(form,state);
  bindWithholding(form,state);
  const container = form.querySelector('[data-invoice-lines]');
  const f = form.elements;
  if (source?.center && f.center) f.center.dataset.manualCenter='yes';
  if (draft) {
    form.dataset.originalRef = source.ref;
    form.dataset.version = source.version;
  }
  if (amendedFrom) form.dataset.amendedFrom = amendedFrom;
  form.querySelector('[type=submit]').insertAdjacentHTML('afterend',
    '<button type="button" class="btn" data-save-draft>'+E(tr('حفظ كمسودة'))+'</button>');
  let counter = 0;
  let lastCurrency = baseCurrency(state);
  const update = () => priceForm(ctx,form);
  if (!sale) bindFreight(form,ctx,()=>rowsOf(form).map(controls),()=>currencyOf(ctx,form),update);
  // Remember hidden choices while switching units on the same product.
  // Only the controls currently rendered on this row are submitted.
  const selections = new WeakMap();
  function updatePackaging(row,c,restored) {
    const slot = row.querySelector('[data-line-packaging]');
    const item = saleItem(state,c.item.value,tr);
    const old = selections.get(row);
    const values = old && old.item===item ? {...old.values,...linePackaging(row)} : restored;
    selections.set(row,{item,values});
    // Keep the slot in layout even when empty. Toggling its display during
    // a unit change can collapse the adjacent number input in Chromium.
    slot.innerHTML = item?.bundle ? bundlePreview(ctx,item.bundle,c.location.value,c.qty.value)
      : item ? renderPackaging(ctx,item,c.uom.value || item.unit,c.qty.value,values,f.date.value) : '';
    if (slot.querySelector('[data-packaging-field]') && c.qty.step!=='1') c.qty.min = c.qty.step = '1';
  }
  if (sale) form.addEventListener('change',({target})=>{
    const row = target.closest('[data-invoice-row]');
    if (!row || !target.dataset.packagingField) return;
    const focus = document.activeElement===target;
    updatePackaging(row,controls(row));
    if (focus) row.querySelector(`[data-packaging-field="${target.dataset.packagingField}"]`)?.focus({preventScroll:true});
  });
  function append(previous) {
    const key = previous?.id ?? ++counter;
    counter = Math.max(counter,key);
    container.insertAdjacentHTML('beforeend',newLine(ctx,type,key,previous?.values.taxTemplate,previous?.values.itemTaxTemplate));
    const row = container.lastElementChild;
    const c = controls(row);
    if (previous) {
      if (previous.manualTax) c.taxRate.dataset.manualTax = previous.manualTax;
      for (const [k,v] of Object.entries(previous.values)) if (k !== 'uom' && c[k]) c[k].value = v;
      configureLine(ctx,row,'init',previous);
    } else {
      configureLine(ctx,row,'init');
      if (f[allTaxes]?.value && c.taxTemplate) c.taxTemplate.value=f[allTaxes].value;
    }
    if (sale) updatePackaging(row,c,previous?.packaging);
    if (previous?.priceRevision) c.price.dataset.priceRevision=previous.priceRevision;
    else if (previous?.values.price && f.priceList) c.price.dataset.priceRevision='manual';
    applyStockPrice(state,form,c,previous?'':'item',tr);
    mountTracking(row,ctx,()=>c.item.value,previous?.tracking);
    mountCustomItem(form,row,key,{values:previous?.customItem,source:!draft && source,sourceIndex:key-1,previousIndex:key-1});
    suggestTax(form, state, c);
    updateRowDimensions(form,ctx);
    return c.item;
  }
  function restore(previous,dueEdited) {
    if (dueEdited) f.dueDate.dataset.edited = 'yes';
    if (previous.length) {
      container.replaceChildren();
      previous.forEach(append);
    }
    const quote = currencyOf(ctx,form);
    lastCurrency = f.invoiceRateRef?.value && !quote ? '' : currency(ctx,quote);
    update();
  }
  editors.set(form,{restore,validate:() => {
    const error = update();
    if (error) throw Error(error);
  }});
  form.addEventListener('click', event => {
    if (event.target.closest('[data-save-draft]')) return draftSubmit(form);
    const remove = event.target.closest('[data-remove-line]');
    const row = event.target.closest('[data-invoice-row]');
    if (event.target.closest('[data-up-line]') && row.previousElementSibling) {
      container.insertBefore(row,row.previousElementSibling);
    } else if (event.target.closest('[data-down-line]') && row.nextElementSibling) {
      container.insertBefore(row.nextElementSibling,row);
    } else if (event.target.closest('[data-copy-line]') && container.childElementCount<50) {
      const focus = append(captureLine(row,++counter));
      row.after(focus.closest('[data-invoice-row]'));
      focus.focus();
    } else if (remove && container.childElementCount > 1) {
      const focus = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      focus.querySelector('select').focus();
    } else if (event.target.closest('[data-add-line]') && container.childElementCount < 50) append().focus();
    else return;
    update();
  });
  form.addEventListener('input', ({target}) => {
    const row = target.closest('[data-invoice-row]');
    if (sale && target === f.date) for (const line of rowsOf(form)) updatePackaging(line,controls(line));
    if (row) {
      if (target.hasAttribute('data-packaging-field')) return;
      const key = target.name.split('_')[0];
      const c = controls(row);
      if (key==='location') target.dataset.manualLocation='yes';
      if (key==='taxTemplate') {
        const selected = invoiceTemplates(state).find(t=>t.ref===c.taxTemplate.value);
        c.taxRate.value = selected?.percent ?? state.accountingSettings?.[type+'Tax'] ?? '0';
      }
      if ((key==='taxTemplate' || key==='taxRate') && f[allTaxes]) f[allTaxes].value='';
      if (key==='taxRate' && c.taxTemplate) c.taxTemplate.value = '';
      if (key === 'item' || key === 'uom') {
        c.uom.setCustomValidity('');
        configureLine(ctx,row,key);
      }
      if (sale && ['item','uom','qty','location'].includes(key)) updatePackaging(row,c);
      if (['item','uom','qty','price'].includes(key)) applyStockPrice(state,form,c,key,tr);
      if (['item','taxRate','taxTemplate'].includes(key)) suggestTax(form, state, c, key);
    } else if (target.name===allTaxes) {
      for (const item of rowsOf(form)) {
        const c=controls(item);
        c.taxTemplate.value=target.value;
        delete c.taxRate.dataset.manualTax;
        c.taxRate.value=state.accountingSettings?.[type+'Tax'] || '0';
        suggestTax(form,state,c,target.value?'taxTemplate':'');
      }
    } else if (target.name==='branch') {
      suggestBranchCenter(state,f);
      for (const row of rowsOf(form)) {
        const c=controls(row);
        suggestWarehouse(state,target.value,c.location,state.items.find(item=>item.code===c.item.value));
        if (sale) updatePackaging(row,c);
      }
      updateRowDimensions(form,ctx);
    } else if (['center','book','project'].includes(target.name) || target.name.startsWith('dimension-')) {
      if (target.name==='center') target.dataset.manualCenter='yes';
      updateRowDimensions(form,ctx);
    } else if (target.name === 'invoiceRateRef') {
      const next = currency(ctx,currencyOf(ctx,form));
      if (lastCurrency !== next) {
        // Changing currency requires a new payment choice.
        if (f.includePayment) f.includePayment.checked = false;
        for (const line of rowsOf(form)) {
          configureLine(ctx,line,'currency');
          const {freight} = controls(line);
          if (freight) freight.value = '0';
        }
      }
      lastCurrency = next;
      for (const line of rowsOf(form)) applyStockPrice(state,form,controls(line),'invoiceRateRef',tr);
    } else if (target.name==='priceList') {
      for (const line of rowsOf(form)) applyStockPrice(state,form,controls(line),'priceList',tr);
    } else if (target.name==='paidAmount' || target.name==='includePayment' || target.name==='installmentNo') {
      if (target.name==='paidAmount') target.dataset.edited = 'yes';
      if (target.name==='installmentNo') delete f.paidAmount.dataset.edited;
    } else if (['withholdingCategory','withholdingGroup'].includes(target.name)) {
      return update();
    } else if (taxRuleFields(type).includes(target.name)) {
      for (const line of rowsOf(form)) suggestTax(form,state,controls(line));
    } else if (['date','party','billDate','dueDate','termRef'].includes(target.name)) {
      if (target.name === 'party' || target.name === 'date')
        for (const line of rowsOf(form)) {
          applyStockPrice(state,form,controls(line),target.name,tr);
          suggestTax(form, state, controls(line));
        }
      if (target.name === 'dueDate') target.dataset.edited = 'yes';
      templateInput(target,state);
      suggestDueDate(form,state.accountingSettings,state.setup);
    } else return;
    update();
  });
  {
    const scanner = form.querySelector('[data-scan-code]');
    function scan() {
      const code = scanner.value.trim();
      const first = controls(container.firstElementChild);
      const matches = state.items.concat(sale?saleBundles(state):[]).filter(i=>code && (i.code===code || i.barcode===code) &&
        [...first.item.options].some(o=>o.value===i.code));
      const empty = !first.qty.value &&
        (!first.item.value || first.item.value===matches[0]?.code);
      if (matches.length!==1 || (!empty && container.childElementCount>=50)) {
        scanner.setCustomValidity(matches.length===1 ? tr('الحد الأقصى 50 بندًا للفاتورة.') :
          sale ? tr('أدخل رمزًا أو باركودًا لصنف بيع واحد متاح.') : tr('أدخل رمزًا أو باركودًا لصنف شراء واحد متاح.'));
        scanner.reportValidity();
        return;
      }
      if (!empty) append();
      const c = empty ? first : controls(container.lastElementChild);
      c.item.value = matches[0].code;
      c.qty.value = '1';
      c.item.dispatchEvent(new Event('input',{bubbles:true}));
      c.item.dispatchEvent(new Event('change',{bubbles:true}));
      scanner.value = '';
      scanner.focus();
    }
    scanner.addEventListener('input',()=>scanner.setCustomValidity(''));
    scanner.addEventListener('keydown',e=>{
      if (e.key==='Enter') { e.preventDefault(); scan(); }
    });
    form.querySelector('[data-scan-item]').addEventListener('click',scan);
  }
  if (source) {
    const lines = source.lines?.length ? source.lines : draft ? [] : [source];
    if (!lines.length) append();
    if (!draft) suggestDueDate(form,state.accountingSettings,state.setup);
    restore(lines.map((line,i)=>editorLine(line,i+1,state,type)),draft && source.dueEdited);
  } else {
    append();
    suggestDueDate(form,state.accountingSettings,state.setup);
    update();
  }
}

function readLine(row,savingDraft) {
  const c = controls(row);
  const line = { product:row.dataset.product, qty:normalized(c.qty.value),
    ...priceInput(c),
    ...salePrice(c.price.value,c.discountRate?.value),
    taxRate:normalized(c.taxRate.value || (c.taxRate.dataset.manualTax ? '0' : '')) };
  if (savingDraft && c.taxRate.dataset.manualTax) line.manualTax = 'yes';
  if (c.taxTemplate?.value && (savingDraft || !c.taxRate.dataset.salesTemplate)) line.taxTemplate = c.taxTemplate.value;
  if (c.taxRate.dataset.taxRevision) line.taxRevision = c.taxRate.dataset.taxRevision;
  collectItemTax(c.itemTaxTemplate,line);
  if (c.freight) line.freight = normalized(c.freight.value || '0');
  const packaging = linePackaging(row);
  if (packaging) line.packaging = packaging;
  const tracking=readTracking(row);
  if (tracking.length) line.tracking=tracking;
  if (c.flock && !c.flock.disabled) line.flock = c.flock.value;
  if (line.product === 'eggs') line.eggItem = c.item.value;
  else if (line.product === 'manure') line.manureItem = c.item.value;
  else {
    line.item = c.item.value;
    line.location = c.location.value;
  }
  if (row.dataset.bundleVersion) line.expectedBundleVersion=Number(row.dataset.bundleVersion);
  else if (c.item.value) {
    const rule = c.uom.selectedOptions[0]?.conversion;
    if (savingDraft && !rule) return line;
    if (savingDraft && rule.code) line.unitCode = rule.code;
    if (line.eggItem) line.eggUom = c.uom.value;
    else if (c.uom.selectedIndex > 0) line.uom = rule.unit;
    if (rule.formula) line.expectedFormula = rule.formula;
    else line.expectedFactor = rule.factor;
    if (rule.ratio) line.expectedRatio = rule.ratio;
  }
  return line;
}

export function payload(form, raw) {
  const {ref,date,note} = raw;
  const savingDraft = form.dataset.savingDraft==='yes';
  if (!savingDraft) editors.get(form)?.validate?.();
  const event = { ref,date,note };
  if (form.id === 'acc-lines-sale' || form.id === 'acc-lines-purchase') {
    event.type = form.dataset.type;
    Object.assign(event,readCustomFields(form));
    event.party = raw.party;
    if (raw.priceList) event.priceList=raw.priceList;
    Object.assign(event, collectDimensions(raw));
    for (const key of ['partyRef','invoiceRateRef','dueDate','branch','center','book','project','termRef']) if (raw[key]) event[key] = raw[key];
    event.lines = rowsOf(form).map(row => ({ ...readLine(row,savingDraft), ...collectRowDimensions(raw,row.dataset.invoiceRow) }));
    for (const [key] of invoiceDetails(key=>key,event.type)) if (raw[key]) event[key] = raw[key];
    for (const key of [...taxRuleFields(event.type),'withholdingCategory','withholdingGroup']) if (raw[key]) event[key]=raw[key];
    if (event.type==='purchase') {
      if (raw.supplierBill) event.supplierBill = raw.supplierBill;
      if (raw.billDate) event.billDate = raw.billDate;
    }
    applyStandardFields(form,event);
    const {originalRef,version,amendedFrom} = form.dataset;
    if (amendedFrom) event.amendedFrom = amendedFrom;
    if (savingDraft && form.elements.dueDate.dataset.edited) event.dueEdited = 'yes';
    if (!savingDraft && !event.invoiceRateRef && event.lines.length===1 && !event.lines[0].discountRate &&
        event.lines[0].price && Number(event.lines[0].price)===0) {
      const [line] = event.lines;
      const dimensions = {...event.dimensions,...line.dimensions};
      delete event.lines;
      Object.assign(event,line);
      if (Object.keys(dimensions).length) event.dimensions = dimensions;
    }
    const immediate = !savingDraft && form.elements?.includePayment?.checked;
    const endpoint = event.type==='purchase' ? 'accounting/purchase-draft' : 'accounting/sales-draft';
    if (savingDraft || originalRef || amendedFrom || immediate) return [endpoint,{
      action:savingDraft ? 'save' : 'submit',originalRef,version:Number(version ?? 0),event,
      ...(immediate ? {payment:{cashAccount:raw.cashAccount,amount:Number(form.elements.paidAmount.value),
        ...(raw.installmentNo && {installmentNo:Number(raw.installmentNo)})}} : {}),
    }];
  } else {
    event.invoice = form.dataset.invoice;
    event.lineNo = Number(raw.lineNo);
    if (form.id === 'acc-lines-return') {
      event.type = 'return_item';
      if (raw.orderSource) event.orderSource=raw.orderSource;
      const tracking=readTracking(form);
      if (tracking.length) event.tracking=tracking;
      event.qty = normalized(raw.qty);
      if (raw.refundAmount) Object.assign(event,{refundAmount:normalized(raw.refundAmount),cashAccount:raw.cashAccount});
    } else {
      event.type = raw.type;
      event.amount = normalized(raw.amount);
    }
  }
  return ['event',{event}];
}

function invoiceLines(state, invoice) {
  if (invoice.lines?.length) return invoice.lines;
  const source = state.events.find(e => e.ref === invoice.ref);
  return source && ['sale','purchase'].includes(source.type) ? [{ ...source, ...invoice, lineNo:1 }] : [];
}

function lineName(ctx,line) {
  const [label,unit] = lineItem(ctx,line);
  return [line.lineNo,label,line.location,unit].filter(Boolean).join(' · ');
}

function adjustment(ctx,bill,returning) {
  const { tr, state, E, F, sf, df, tf, nf, dialog, formHTML, defaultDate, newRef, noteField } = ctx;
  const source = bill.foreign ?? bill;
  const precision = bill.foreign?.precision ?? currencyPrecision(state);
  const base = 10 ** precision;
  const amount = invoiceMoney(ctx,bill.foreign);
  const original=state.events.find(e=>e.ref===bill.ref);
  const direct=returning && original?.postedStockBilling?.direct;
  const matched=direct && matchedOrderReturns(state).get(bill.ref);
  const rows = invoiceLines(state,bill).filter(r => !returning ||
    returnableLine(r) && (!direct || matched?.get(r.lineNo)?.length));
  const templates=bill.side==='ap' && original ? postedTemplates(original) : undefined;
  if (!rows.length) return;
  const options = rows.map(line => [line.lineNo,lineName(ctx,line)]);
  const id = returning ? 'acc-lines-return' : 'acc-lines-note';
  const title = returning ? tr('مرتجع صنف') : tr('إشعار دائن أو مدين');
  const date = defaultDate(returning ? 'return_item' : 'credit_note');
  const fields = [
    { ...df('date', tr('تاريخ الحركة'), date < bill.date ? bill.date : date), min:bill.date },
    { ...tf('ref', tr('رقم المستند'), newRef(returning ? 'return' : 'note')), maxLength:80 },
    { ...sf('lineNo', tr('بند الفاتورة'), options, options[0][0]), full:true },
  ];
  let help;
  if (returning) {
    if (direct) {
      const choices=rows.flatMap(r=>matched.get(r.lineNo).map(s=>
        [s.ref,[s.code,s.date,tr('المتاح {qty}',{qty:F(s.qty/1000,3)})].join(' · ')]));
      fields.push({...sf('orderSource',bill.side==='ap'?tr('إشعار الاستلام'):tr('إشعار التسليم'),choices,choices[0][0]),full:true});
    }
    fields.push(nf('qty',tr('الكمية'), '', '0.001', 0.001));
    if (source.paid) {
      fields.push({ ...nf('refundAmount', tr('المبلغ المسترد') + ' · ' + currency(ctx,bill.foreign), '',
        1 / base, 1 / base), required:false, max:(source.paid-(source.discounted ?? 0)) / base },
        sf('cashAccount', tr('حساب نقدي'),state.chartOfAccounts.filter(a => a.cash)
          .map(a => [a.code, a.code + ' · ' + a.name]),state.accountingSettings.cashAccount));
    }
    help = tr('يُخصم المرتجع من الرصيد غير المسدد للفاتورة.');
  } else {
    fields.push(sf('type',tr('نوع الإشعار'),Object.entries(types(tr)),source.balance ? 'credit_note' : 'debit_note'),
      nf('amount',tr('قبل الضريبة') + ' · ' + currency(ctx,bill.foreign),'',1 / base,1 / base));
    help = (bill.side === 'ar' ? tr('إشعار صادر للعميل.') : tr('إشعار وارد من المورد.')) + ' ' +
      tr('يُخفض الإشعار الدائن الرصيد ويزيده المدين دون تغيير المخزون.');
  }
  fields.push({ ...noteField(true), label:returning ? tr('سبب الإرجاع') : tr('سبب الإشعار') });
  dialog(title, bill.ref + ' · ' + bill.party, formHTML(id,fields,
    `<div class="callout">${E(help)}</div><div class="acc-line-totals" role="status" data-adjustment></div>`,
    `data-invoice="${E(bill.ref)}"`));
  const form = document.getElementById(id);
  const f = form.elements;
  if (returning) mountTracking(form,ctx,()=>rows.find(r=>r.lineNo===Number(f.lineNo.value))?.item);
  let previousSource=f.orderSource?.value;
  function selectSource(line) {
    const options=matched.get(line.lineNo);
    const source=options.find(s=>s.ref===f.orderSource.value) ?? options[0];
    const refs=new Set(options.map(s=>s.ref));
    for (const option of f.orderSource.options) option.hidden=option.disabled=!refs.has(option.value);
    f.orderSource.value=source.ref;
    f.date.min=source.date;
    if (previousSource!==source.ref) {
      previousSource=source.ref;
      if (f.date.value<source.date) f.date.value=source.date;
      form.trackingEditor?.([]);
    }
    return Math.min(source.qty/1000,remaining(line));
  }
  const summary = form.querySelector('[data-adjustment]');
  const update = () => {
    const line = rows.find(row => row.lineNo === Number(f.lineNo.value));
    summary.replaceChildren();
    if (!line) return;
    const values = line.foreign ?? line;
    const template=templates?.[line.lineNo-1];
    const available = values.total + (values.adjusted ?? 0) - (values.returned ?? 0);
    const taxLeft = values.tax + (values.adjustedTax ?? 0) - (values.returnedTax ?? 0);
    const netLeft = available - taxLeft;
    const parts = [[tr('الباقي'),amount(source.balance)]];
    const input = returning ? f.qty : f.amount;
    let error = '';
    let total, tax, delta;
    if (returning) {
      const limit=direct?selectSource(line):remaining(line);
      f.qty.max = String(limit);
      f.qty.min = line.formula ? f.qty.max : '0.001';
      parts.push([tr('الكمية المتبقية'),E(F(limit,3))]);
      if (f.refundAmount) {
        f.cashAccount.disabled = !f.refundAmount.value;
        f.cashAccount.closest('.field').hidden = f.cashAccount.disabled;
      }
      const full = scaled(line.qty,3);
      const before = scaled(line.returnedQty || 0,3);
      const after = before + scaled(f.qty.value,3);
      if (before < after && after <= full) {
        // Cumulative shares absorb the last fraction on a final return.
        const ratio = (n,q) => Number((BigInt(n)*BigInt(q)+BigInt(full)/2n)/BigInt(full));
        const share = n => ratio(n,after) - ratio(n,before);
        const change=purchaseAdjustment(template,values,share(values.net),true,share);
        tax = change?.tax ?? share(values.tax);
        total = share(values.net) + tax;
        const refund = scaled(f.refundAmount?.value || 0,precision);
        delta = refund + returnDiscount(source,total,refund) - total;
        if (refund > total || refund > source.paid-(source.discounted ?? 0)) error = tr('المبلغ يتجاوز الرصيد المتاح.');
        else if (total > available || total<=0 || share(values.net)>netLeft || change?.valid===false)
          error = tr('راجع كمية المرتجع ودقة قيمة الفاتورة.');
        else if (-delta > source.balance)
          error = tr('قيمة المرتجع تتجاوز الرصيد غير المسدد للفاتورة.');
      }
    } else {
      const credit = f.type.value === 'credit_note';
      if (credit) {
        f.amount.max = String((template?netLeft:Math.min(source.balance,netLeft)) / base);
        parts.push([tr('المتبقي من البند قبل الضريبة'),amount(netLeft)]);
      } else f.amount.removeAttribute('max');
      const net = scaled(f.amount.value,precision);
      if (net > 0 && Number.isSafeInteger(net)) {
        const change=purchaseAdjustment(template,values,net,credit);
        tax = change ? change.tax : credit && net === netLeft ? taxLeft : line.charges ?
          Number((BigInt(net)*BigInt(credit?taxLeft:values.tax)+BigInt(credit?netLeft:values.net)/2n)/
            BigInt(credit?netLeft || 1:values.net)) :
          Number((BigInt(net)*BigInt(scaled(line.taxRate ?? 0,2))+5000n)/10000n);
        total = net + tax;
        delta = credit ? -total : total;
        if (change?.valid===false || total<=0 || (credit && (net > netLeft || (!change && tax > taxLeft) || total > source.balance)))
          error = tr('قيمة الإشعار تتجاوز المتبقي من البند أو رصيد الفاتورة.');
      }
    }
    if (total != null) {
      parts.push([template?tr('صافي الرسوم على الفاتورة'):tr('الضريبة'),amount(tax)], [tr('الإجمالي'),amount(total)]);
      if (!error) parts.push([tr('الرصيد بعد الحركة'),amount(source.balance + delta)]);
    }
    input.setCustomValidity(error);
    summary.innerHTML = parts.map(([label,value]) => `<span>${E(label)} <strong>${value}</strong></span>`).join('') +
      (error ? '<span class="bad">' + E(error) + '</span>' : '');
    return error;
  };
  form.addEventListener('input',update);
  editors.set(form,{restore:update,validate:() => {
    const error = update();
    if (error) throw Error(error);
  }});
  update();
}

function printNote(ctx,note,bill) {
  const { state,tr,E,list,btn,dialog,M } = ctx;
  const line = invoiceLines(state,bill).find(row => row.lineNo === note.lineNo);
  const amount = invoiceMoney(ctx,note.foreign);
  const values = note.foreign ?? note;
  const sale = note.side === 'ar';
  const title = types(tr)[note.type];
  const copy = list([
    [tr('المرجع'),E(note.ref)], [tr('التاريخ'),E(note.date)], [tr('الفاتورة الأصلية'),E(bill.ref)],
    [sale ? tr('العميل') : tr('المورد'),E(bill.party)], [tr('بند الفاتورة'),E(lineName(ctx,line))],
    [tr('سبب الإشعار'),E(note.note)], [tr('قبل الضريبة'),amount(values.net)],
    [tr('الضريبة') + ' (' + (note.taxRate || '0') + '%)',amount(values.tax)],
    ...(note.foreign ? [[tr('سعر الصرف'),E(note.foreign.fxRate)],[tr('المقابل بالريال'),M(note.total)]] : []),
  ]);
  dialog(title,note.ref,`<article class="acc-invoice">
    <div class="rowline"><strong>${E(state.name)}</strong><span class="caption">${E(tr('بيّاض'))} · ${E(currency(ctx,note.foreign))}</span></div>
    <h2>${E(title)}</h2><p class="caption">${E(sale ? tr('إشعار صادر للعميل.') : tr('إشعار وارد من المورد.'))}</p>
    ${copy}<div class="total-row"><span>${E(tr('الإجمالي'))}</span>${amount(values.total)}</div>
    <p class="caption">${E(tr('نسخة إدارية'))}</p></article>
    <div class="form-foot">${btn(tr('طباعة'), 'acc-print', '', 'primary')}${btn(tr('الفاتورة الأصلية'),'acc-invoice',bill.ref)}</div>`);
}

export function open(ctx,action,ref) {
  if (action === 'acc-lines-sale' || action === 'acc-lines-purchase') return editInvoice(ctx,action.slice(10));
  const command = /^acc-lines-(purchase-)?(draft|amend|copy)$/.exec(action);
  if (command) {
    const type = command[1] ? 'purchase' : 'sale';
    const operation = command[2];
    const drafts = command[1] ? ctx.state.purchaseDrafts : ctx.state.salesDrafts;
    const cancelled = command[1] ? ctx.state.cancelledPurchases : ctx.state.cancelledSales;
    const source = operation==='amend' ? cancelled?.find(d=>d.ref===ref) :
      drafts?.find(d=>d.ref===ref) ?? (operation==='copy' && ctx.state.events.find(e=>e.ref===ref && e.type===type));
    if (source) return editInvoice(ctx,type,source,operation);
    throw Error(ctx.tr('لم تعد الفاتورة متاحة. حدّث القائمة.'));
  }
  const note = action === 'acc-lines-print' && ctx.state.notes?.find(n => n.ref === ref);
  const bill = ctx.state.invoices.find(i => i.ref === (note ? note.invoice : ref));
  if (!bill) return;
  if (note) return printNote(ctx,note,bill);
  if (action === 'acc-lines-note' || action === 'acc-lines-return') adjustment(ctx,bill,action === 'acc-lines-return');
}

export function render(ctx,exporting) {
  const { state, tr, E, M, F, params, view, month, monthName, btn, link, panel, csv, table } = ctx;
  const side = params.get('side'), type = params.get('type'), all = params.get('period') === 'all';
  const labels = types(tr);
  const rows = (state.notes ?? []).filter(n => (!side || n.side === side) && (!type || n.type === type) &&
    (all || n.date.startsWith(month + '-'))).sort((a,b) => b.date.localeCompare(a.date));
  const invoices = new Map(state.invoices.map(i => [i.ref,i]));
  const heads = [tr('التاريخ'),tr('المرجع'),tr('نوع الإشعار'),tr('الفاتورة الأصلية'),tr('الطرف'),tr('البند'),
    tr('قبل الضريبة'),tr('الضريبة'),tr('الإجمالي'),tr('الإجمالي بعملة الفاتورة'),tr('سبب الإشعار')];
  const signed = n => n.type === 'credit_note' ? -n.total : n.total;
  const party = n => invoices.get(n.invoice)?.party ?? n.party;
  if (exporting) return csv(view,[...heads,tr('رمز العملة'),tr('صافي الإشعارات')],rows.map(n => [
    n.date,n.ref,labels[n.type],n.invoice,party(n),n.lineNo,n.net / moneyScale(state),n.tax / moneyScale(state),n.total / moneyScale(state),
    n.foreign ? n.foreign.total / 10 ** n.foreign.precision : n.total / moneyScale(state),n.note,currency(ctx,n.foreign),signed(n) / moneyScale(state),
  ]));
  const filter = (key,title,options) => `<label class="caption">${E(title)}
    <select class="select-top" data-acc-filter="${key}">${options.map(([code,label]) =>
      `<option value="${E(code)}"${params.get(key) === code ? ' selected' : ''}>${E(label)}</option>`).join('')}</select></label>`;
  const controls = `<div class="actions acc-controls">
    ${filter('period',tr('الفترة'),[['month',monthName(month)],['all',tr('جميع الفترات')]])}
    ${filter('side',tr('الفاتورة'),[['',tr('الكل')],['ar',tr('فواتير المبيعات')],['ap',tr('فواتير المشتريات')]])}
    ${filter('type',tr('نوع الإشعار'),[['',tr('الكل')],...Object.entries(labels)])}</div>`;
  const register = table([...heads,''], rows.map(n => [
    E(n.date),btn(n.ref,'detail',n.ref,'small ghost'), E(labels[n.type]),btn(n.invoice,'acc-invoice',n.invoice,'small ghost'),
    E(party(n)),E(n.lineNo), M(n.net), M(n.tax), M(n.total),
    n.foreign ? invoiceMoney(ctx,n.foreign)(n.foreign.total) : M(n.total), E(n.note),
    btn(tr('طباعة'),'acc-lines-print',n.ref,'small')]),
    {empty:tr('لا توجد حركات مطابقة'),hint:tr('اختر الفاتورة من المبيعات أو المشتريات لإضافة إشعار.')});
  const sum = key => rows.reduce((total,n) => total + (n.type === key ? n.total : 0),0);
  const credit = sum('credit_note'), debit = sum('debit_note');
  const summary = `<div class="acc-line-totals"><span>${E(tr('عدد الإشعارات'))} ${F(rows.length,0)}</span>
    <span>${E(tr('دائن'))} ${M(credit)}</span><span>${E(tr('مدين'))} ${M(debit)}</span>
    <strong>${E(tr('صافي الإشعارات'))} ${M(debit-credit)}</strong></div>`;
  return panel(tr('الإشعارات الدائنة والمدينة'),tr('يُخفض الإشعار الدائن الرصيد ويزيده المدين دون تغيير المخزون.'),
    controls + register + summary,link('sales-invoices',tr('فواتير المبيعات'),{},'btn') +
      link('purchase-invoices',tr('فواتير المشتريات'),{},'btn'));
}

export { linesMenu as menu } from '../extension-menus.js';
