import { dimensionKey, rowPrefix } from '../../../../public/accounting-dimensions.js';
import { discountedRate } from '../../../../public/sales-discount.js';
import { invoiceItemCode } from '../../../../public/sale-products.js';
import { baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';
import { minorUnits, priceForeignInvoice, settlementAmounts } from '../../../../public/invoice-currency.js';
import { priceLines } from '../../../../public/invoice-lines.js';
import { combineItemTaxes,itemTaxMatch,itemTaxSources,postedTemplates,draftItemTaxState } from '../../../../public/item-tax.js';
import { invoiceTemplates } from '../../../../public/sales-tax-templates.js';
import { invoiceTax } from '../../../../public/professional-tax.js';
import { accountLabel } from '../ledger/account-scope.js';
import { discountedBill, installmentSettlement } from '../../../../public/installment-settlement.js';
import { invoiceSchedule } from '../../../../public/stock-payment-terms.js';
import { decimal, installmentLimit } from '../payments/allocation.js';
import { installmentField, installmentLabel } from '../payments/installments.js';

// Company headers come from the posting snapshot. Keep the trading party's
// details on the individual document, separate from the company address.
export const invoiceDetails = (tr,type) => [
  type==='purchase' ? ['purchaseOrder',tr('رقم أمر الشراء'),80] : ['customerOrder',tr('رقم طلب العميل'),80],
  ['contactName',tr('جهة الاتصال'),120],
  ['contactPhone',tr('هاتف جهة الاتصال'),50],
  ['billingAddress',tr('عنوان الفوترة'),300],
  ['shippingAddress',tr('عنوان التسليم'),300],
  ['terms',tr('الشروط والأحكام'),500],
];

export function invoiceExtras(ctx,source,type) {
  const { tr, E, field, tf, I } = ctx;
  const fields = invoiceDetails(tr,type).map(([key,label,maxLength])=>
    field({...tf(key,label,source?.[key] || '',false),maxLength,
      ...(maxLength>120 ? {type:'textarea',full:key==='terms'} : {})}));
  return '<details class="sales-addresses">'+
    '<summary>'+E(tr('العناوين والتواصل والشروط'))+'</summary>'+
    '<div class="form-grid">'+fields.join('')+'</div></details>'+
    '<div class="sales-scan"><input type="search" autocomplete="off" maxlength="80" data-scan-code '+
    'aria-label="'+E(tr('مسح الباركود'))+'" placeholder="'+E(tr('الباركود أو رمز الصنف'))+'">'+
    '<button type="button" class="btn small" data-scan-item>'+I('plus')+E(tr('إضافة بالرمز'))+'</button></div>';
}

// Payment belongs to this submission only. A draft, copy or amendment never
// preselects it, even if the source invoice has already been fully paid.
export function invoicePayment({state,tr,E,field,nf,sf},type) {
  const accounts = state.chartOfAccounts.filter(a=>a.cash && !a.disabled && !a.frozen)
    .map(a=>[a.code,accountLabel(a)]);
  if (!accounts.length) return '';
  const cash = sf('cashAccount',tr('الحساب النقدي')+' · '+baseCurrency(state),accounts,state.accountingSettings.cashAccount);
  const purchase = type==='purchase';
  const paid = nf('paidAmount',purchase ? tr('المبلغ المدفوع') : tr('المبلغ المحصّل'));
  const schedules=(state.setup ?? []).filter(t=>t.type==='payment_term').map(t=>({paymentSchedule:t.installments || [t]}));
  const choice=installmentField(state,sf,tr,schedules);
  const label = purchase ? tr('سداد دفعة عند الاعتماد') : tr('تحصيل دفعة عند الاعتماد');
  const hint = purchase ? tr('يُنشأ سند صرف بتاريخ الفاتورة عند الاعتماد فقط. لا تُحفظ الدفعة في المسودة.') :
    tr('يُنشأ سند قبض بتاريخ الفاتورة عند الاعتماد فقط. لا تُحفظ الدفعة في المسودة.');
  return '<div class="sales-addresses"><label class="checkbox-row">'+
    '<input type="checkbox" name="includePayment" autocomplete="off">'+E(label)+'</label>'+
    '<div data-invoice-payment hidden><div class="form-grid">'+
    field({...cash,disabled:true})+field({...paid,disabled:true,autocomplete:'off'})+
    choice.map(f=>field({...f,disabled:true})).join('')+'</div>'+
    '<p class="caption">'+E(hint)+'</p>'+
    '<div class="acc-line-totals" data-payment-preview role="status"></div></div></div>';
}

export function receiptPreview(total,quote,precision,value,side='ar') {
  const paid = minorUnits(value.replace(/^\./,'0.'),precision);
  if (!paid || !total || paid>total.total) return null;
  let cash = paid;
  if (quote) {
    // Match the ledger's proportional allocation of the outstanding base
    // balance. Converting each partial receipt separately loses minor units.
    const bill = {side,balance:total.bookTotal ?? total.bookNet+total.bookTax,foreign:{balance:total.total,precision}};
    const rate = minorUnits(quote.fxRate,6);
    cash = settlementAmounts(bill,paid,rate,rate)?.value;
    if (!cash) return null;
  }
  return {cash,balance:total.total-paid};
}

export function updateInvoicePayment(ctx,form,total,quote,amount) {
  const {state,tr,E,M}=ctx;
  const {includePayment,cashAccount,paidAmount,installmentNo,termRef,billDate,date} = form.elements;
  if (!includePayment) return '';
  form.previewAllocations=undefined;
  form.querySelector('[data-invoice-payment]').hidden = cashAccount.disabled = paidAmount.disabled = !includePayment.checked;
  const output = form.querySelector('[data-payment-preview]');
  paidAmount.setCustomValidity('');
  if (!includePayment.checked) {
    if (installmentNo) {installmentNo.value='';installmentNo.disabled=true;}
    delete paidAmount.dataset.edited;
    paidAmount.value = '';
    output.replaceChildren();
    return '';
  }
  const precision = quote?.precision ?? currencyPrecision(state);
  const purchase = form.dataset.type==='purchase';
  const term=termRef?.value && state.setup.find(t=>t.type==='payment_term' && t.ref===termRef.value);
  let bill;
  if (term && total?.total && date.value) {
    const balance=total.bookTotal ?? total.bookNet+total.bookTax;
    bill={balance,total:balance,date:date.value,paid:0,side:purchase?'ap':'ar',
      ...(quote && {foreign:{...quote,paid:0,total:total.total,balance:total.total}})};
    bill.paymentSchedule=invoiceSchedule(bill,{term,billDate:billDate?.value});
  }
  if (installmentNo) {
    installmentNo.disabled=installmentNo.closest('.field').hidden=!bill?.paymentSchedule?.length;
    if (!term || installmentNo.value && Number(installmentNo.value)>(term.installments?.length ?? 1)) installmentNo.value='';
    for (const option of installmentNo.options) if (option.value) {
      const label=installmentLabel(ctx,bill,Number(option.value));
      option.hidden=option.disabled=!label || !installmentLimit(bill,option.value);
      option.textContent=label;
    }
  }
  const selected=installmentNo?.value || undefined;
  paidAmount.closest('.field').querySelector('label').textContent =
    (bill ? tr('المبلغ قبل خصم السداد المبكر') : purchase ? tr('المبلغ المدفوع') : tr('المبلغ المحصّل'))+
    ' · '+(quote?.currency ?? baseCurrency(state))+' *';
  paidAmount.step = paidAmount.min = String(1 / 10 ** precision);
  paidAmount.max = decimal(bill?installmentLimit(bill,selected):total?.total ?? 0,precision);
  if (!paidAmount.dataset.edited) paidAmount.value = total?.total ? paidAmount.max : '';
  const preview = receiptPreview(total,quote,precision,paidAmount.value,purchase ? 'ap' : 'ar');
  if (preview && bill) {
    const gross=total.total-preview.balance;
    const plan=installmentSettlement(bill,{date:date.value,amount:gross,installmentNo:selected,basePrecision:currencyPrecision(state)});
    if (plan) {
      form.previewAllocations=plan.allocations;
      preview.discounted=plan.discounted;
      // An immediate settlement always uses the invoice's own quote.
      if (plan.discounted) preview.cash=discountedBill(bill,gross,plan.discounted).balance;
    }
  }
  const error = preview && (!bill || form.previewAllocations && preview.cash) ? '' :
    preview && bill ? tr('راجع القسط والمبلغ المتبقي بعد الخصم.') :
    purchase ? tr('أدخل مبلغ سداد موجبًا ضمن إجمالي الفاتورة وبدقة عملتها.') :
    tr('أدخل مبلغ تحصيل موجبًا ضمن إجمالي الفاتورة وبدقة عملتها.');
  paidAmount.setCustomValidity(error);
  output.innerHTML = error ? '<span class="bad">'+E(error)+'</span>' :
    (preview.discounted?'<span>'+E(tr('خصم السداد المبكر'))+' '+amount(preview.discounted)+'</span>':'')+
    '<span>'+E(purchase ? tr('صافي السداد') : tr('صافي التحصيل'))+' '+M(preview.cash)+'</span>'+
    '<strong>'+E(tr('الرصيد بعد السند'))+' '+amount(preview.balance)+'</strong>';
  return error;
}

export function editorLine(line,id,state,type='sale') {
  // Legacy flock rows without an item need an explicit product choice before posting.
  const code = invoiceItemCode(line);
  const item = state.items.find(i=>i.code===code);
  const fields = { item:code ?? '', location:line.location ?? '',
    qty:line.qty ?? '', price:line.listRate ?? line.price ?? '', discountRate:line.discountRate ?? '', freight:line.freight ?? '0',
    taxRate:line.taxRate ?? '0', taxTemplate:line.taxTemplate ?? '', flock:line.flock ?? '' };
  // A draft can store the visible code alongside an automatic suggestion.
  // On reopening, let date, customer and item changes resolve it afresh.
  if (line.taxRule || /^(automatic|tax-rule)\//.test(line.taxRevision)) {
    fields.taxTemplate='';
    // An amended or copied invoice retains the old rule for audit only.
    // If no rule still applies, start with the company's current rate.
    if (line.taxRule) fields.taxRate=state.accountingSettings?.[type+'Tax'] || '0';
  }
  if (line.itemTaxTemplate || line.itemTaxRevision)
    fields.itemTaxTemplate=line.itemTaxRevision==='off'?'!none':line.itemTaxRevision?.startsWith('auto/')?'':line.itemTaxTemplate;
  const prefix = rowPrefix(id);
  for (const key of ['book','center','project']) if (line[key]) fields[prefix+key] = line[key];
  for (const [key,value] of Object.entries(line.dimensions ?? {})) fields[prefix+dimensionKey(key)] = value;
  const formula = line.expectedFormula ?? line.formula;
  // Drafts store the expected conversion. A posted egg sale freezes it as
  // the pack size, independently of the item's current default sale unit.
  const unit = item && {
    code:line.unitCode,unit:line.eggItem ? line.eggUom : line.uom ?? item.unit,formula,
    factor:formula ? undefined : line.expectedFactor ?? (line.eggItem ? line.pack : line.factor) ?? '1',
    ratio:line.expectedRatio ?? line.ratio,
  };
  return {id,product:line.product ?? 'item',values:fields,unit,packaging:line.packaging,tracking:line.tracking,
    expectedBundleVersion:line.expectedBundleVersion,priceRevision:line.priceRevision ?? line.postedPrice?.revision,
    manualTax:line.manualTax || (line.taxRate && !line.taxRevision && !line.taxTemplate && !line.taxRule ? 'yes' : undefined)};
}

export function salePrice(entered,discountRate) {
  const listRate = entered.replace(/^\./,'0.');
  if (!discountRate || Number(discountRate)===0) return {price:listRate};
  const discount = discountRate.replace(/^\./,'0.');
  return {listRate,discountRate:discount,price:discountedRate(listRate,discount) ?? ''};
}

// Drafts may lack a quantity, price or valid quote. Never turn that into
// a misleading zero balance or add an estimate to the posted ledger.
export function draftTotals(state,event,cancelled=false) {
  // Cancelled legacy documents may have their only row on the header.
  const lines = event.lines ?? (event.qty ? [event] : []);
  if (!lines.length) return null;
  const basePrecision = currencyPrecision(state);
  const quote = event.invoiceRateRef && state.fx?.rates?.find(row=>row.ref===event.invoiceRateRef);
  const wallet = quote && state.fx.accounts.find(row=>row.currency===quote.currency);
  if (event.invoiceRateRef && (!wallet || quote.date>event.date)) return null;
  const precision = wallet ? wallet.precision : basePrecision;
  const rate = quote ? minorUnits(quote.fxRate,6) : 1000000;
  if (!rate) return null;
  const rows = [];
  // Older cancelled invoices only stored a percentage. Never look up
  // today's templates when reconstructing their register amount.
  const frozen=event.postedSalesTax ?? event.postedPurchaseTax ?? (cancelled || event.postedItemTax ? [] : undefined);
  const overrides=frozen ? [] : itemTaxSources(draftItemTaxState(state,event),event.type);
  const sources=frozen ?? invoiceTemplates(state).filter(t=>t.appliesTo===event.type && t.date<=event.date);
  const templates=new Map(sources.map(t=>[t.code,t]));
  for (const line of lines) {
    const quantity = minorUnits(line.qty,3);
    const price = minorUnits(line.discountRate ? discountedRate(line.listRate,line.discountRate) : line.price,4);
    const automatic=!frozen && /^(automatic|tax-rule|item-tax)\//.test(line.taxRevision);
    const match=automatic && invoiceTax({...state,taxSources:sources},event,line);
    const key=automatic ? match?.template : line.taxTemplate;
    const template=templates.get(key);
    if (!frozen && ((key && !template) || (automatic && !match))) return null;
    const vat = minorUnits(match?.percent ?? template?.percent ?? line.taxRate ?? '0',2);
    const freight = event.type==='purchase' ? minorUnits(line.freight ?? '0',precision) : 0;
    if (!quantity || price===null || vat===null || freight===null) return null;
    const values = priceForeignInvoice({quantity,price,freight,vat:0,precision,rate,basePrecision});
    if (!values) return null;
    const explicit=!line.itemTaxRevision?.startsWith('auto/') && line.itemTaxTemplate;
    const itemTax=!frozen && line.itemTaxRevision!=='off' && (explicit || !line.manualTax) &&
      itemTaxMatch(state,event,line,template,overrides,explicit);
    if (!frozen && line.itemTaxTemplate && !itemTax) return null;
    rows.push({net:values.net,vat,qty:line.qty,itemTax,template:template?.version || itemTax ? template : undefined});
  }
  const effective=frozen?postedTemplates(event):combineItemTaxes(event.type,rows);
  effective.forEach((template,i)=>{rows[i].template=template;});
  const total = priceLines(rows,precision,rate,basePrecision);
  return total && {...total,currency:quote ? quote.currency : baseCurrency(state),precision};
}

export function draftSubmit(form) {
  for (const name of ['ref','date']) if (!form.elements[name].reportValidity()) return;
  // requestSubmit dispatches the normal accounting submit handler. Suppress
  // posting-only validation for this click, including incomplete rows.
  form.dataset.savingDraft = 'yes';
  form.noValidate = true;
  try { form.requestSubmit(); }
  finally { form.noValidate = false; delete form.dataset.savingDraft; }
}
