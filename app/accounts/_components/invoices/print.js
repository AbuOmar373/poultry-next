import { renderCustomFields,standardLabel,standardText } from '../../../stock/_components/custom-fields.js';
import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { invoiceCutoff, invoiceLabels, invoiceSide, invoiceStatus } from '../parties/statements.js';
import { discountColumns, installmentRows, paymentVoucherIndex } from '../ledger/payment-terms.js';
import { invoiceDetails } from './sales-editor.js';
import { postedTemplates } from '../../../../public/item-tax.js';
import { invoiceItemCode } from '../../../../public/sale-products.js';

export function lineItem({ state, TYPE, tr }, event) {
  const code = invoiceItemCode(event);
  if (event.postedBundle) return [code+' · '+event.postedBundle.name,tr('حزمة')];
  const item = state.items.find((row) => row.code === code);
  if (item && (event.item || event.manureItem))
    return [[item.code, item.name, event.flock].filter(Boolean).join(' · '), event.uom || item.unit];
  if (event.product === 'eggs') {
    const pack = event.pack + ' ' + tr('بيضة');
    const name = item ? item.code + ' · ' + item.name : tr('بيض');
    return [name + ' · ' + event.flock, event.eggUom ? event.eggUom + ' · ' + pack : pack];
  }
  if (event.product === 'manure') return [tr('سماد') + ' · ' + event.flock, ''];
  if (event.type === 'asset') return [event.code + ' · ' + event.name, ''];
  const reference = event.asset || event.flock || event.code || event.item;
  return [[TYPE[event.type], reference].filter(Boolean).join(' · '), event.uom];
}

export function invoiceMoney({ E, F, M }, foreign) {
  return value => foreign ? '<bdi dir="ltr" class="num">' +
    E(F(value / 10 ** foreign.precision, foreign.precision)) + ' ' + E(foreign.currency) + '</bdi>' : M(value);
}

export function invoiceInstallments(ctx, event, invoice) {
  if (!invoice || !event.termRef || !['sale', 'purchase'].includes(event.type)) return '';
  const { state, tr, E, table } = ctx;
  const term = state.setup?.find(row => row.ref === event.termRef && row.type === 'payment_term');
  if (!term) return '';
  const amount = invoiceMoney(ctx, invoice.foreign);
  const rows = invoice.paymentSchedule?.map(row=>row.foreign ? {...row,...row.foreign} : row)
    ?? installmentRows(event.billDate ? {...invoice,billDate:event.billDate} : invoice, term);
  if (!rows.length) return '<p class="bad">'+E(tr('راجع تواريخ الأقساط. يجب أن يكون لكل قسط تاريخ استحقاق مختلف.'))+
    ' '+E(tr('لا يمكن أن تنتهي مهلة الخصم بعد استحقاق القسط.'))+'</p>';
  const currency = invoice.foreign?.currency ?? baseCurrency(state);
  const discounts = discountColumns(ctx,rows,currency,amount);
  const heads = [tr('القسط'),tr('تاريخ الاستحقاق'), tr('النسبة المئوية'), tr('المبلغ'), tr('المسدد'),
    ...discounts.heads,...(invoice.writtenOff ? [tr('المبلغ المشطوب')] : []), tr('الباقي')];
  return `<section class="acc-installments">
    <h3>${E(tr('جدول الأقساط'))} · ${E(term.name)} · ${E(currency)}</h3>
    <p class="caption">${E(tr('يُخصم السداد من القسط المحدد، أو من أقدم قسط مفتوح عند عدم التحديد.'))}</p>
    ${table(heads, rows.map((row,i) => [E(i+1),E(row.date), E(row.percent) + '%', amount(row.due), amount(row.paid),
      ...discounts.cells(row),...(invoice.writtenOff ? [amount(row.writtenOff)] : []), amount(row.balance)]))}
  </section>`;
}

function postedLines(ctx, invoice, event, amount) {
  const { tr, E, F, state, table } = ctx;
  const locations = new Map(state.locations.map(row => [row.code, row.name]));
  const freight = invoice.lines.some(line => Number(line.freight));
  const discount = invoice.lines.some(line => Number(line.discountRate)>0);
  const factor = 10 ** (invoice.foreign?.precision ?? currencyPrecision(state));
  const label=(key,fallback)=>standardLabel(event,key,fallback,true);
  const headers = [tr('البند'), label('item_code',tr('البيان')), label('qty',tr('الكمية')), label('uom',tr('الوحدة')),
    ...(discount ? [tr('السعر قبل الخصم'),label('discount_percentage',tr('خصم البند (%)'))] : []),label('rate',tr('سعر الوحدة')),
    ...(freight ? [tr('النقل')] : []), tr('قبل الضريبة'), event.postedPurchaseTax?tr('صافي الرسوم على الفاتورة'):tr('الضريبة'), tr('الإجمالي')];
  const rows = invoice.lines.map((line, index) => {
    const submitted=event.lines?.[(line.lineNo ?? index+1)-1];
    const [name, unit] = lineItem(ctx, { type: event.type, ...submitted, ...line });
    const source = line.foreign ?? line;
    const itemTax=event.postedItemTax?.find(t=>t.code===line.itemTaxTemplate);
    const description = [name, locations.get(line.location),itemTax?.name,submitted?.postedPrice?.list].filter(Boolean).join(' · ');
    return [E(line.lineNo ?? index + 1), E(description), E(line.qty), E(unit || '—'),
      ...(discount ? [E(F(line.listRate ?? line.price,4)),E(F(line.discountRate ?? 0,2))] : []),E(F(line.price,4)),
      ...(freight ? [amount(line.foreign?.freight ?? Math.round(Number(line.freight || 0) * factor))] : []),
      amount(source.net), (line.charges ? '' : E(line.taxRate || '0') + '% · ') + amount(source.tax), amount(source.total)];
  });
  return table(headers, rows);
}

// Invoice amounts stay in their original currency above this table. One
// invoice can have multiple settlement accounts, each with its own precision.
function walletPayments(ctx, invoice) {
  const { state, tr, E, F, table, refText } = ctx;
  const detached = new Set(state.collections?.detached);
  const rows = (state.fx?.settlements ?? []).filter(s =>
    s.invoice === invoice.ref && s.fxAccount && !detached.has(s.ref));
  if (!rows.length) return '';
  const accounts = new Map(state.fx.accounts.map(a => [a.ref, a.fxName]));
  const bookValue = n => '<bdi dir="ltr">' + E(F(n / moneyScale(state), currencyPrecision(state))) + ' ' + E(baseCurrency(state)) + '</bdi>';
  const columns = [tr('المرجع'),tr('حساب العملة'),tr('إجمالي السداد'),tr('الاستقطاع'),tr('صافي السداد'),
    ...(!invoice.foreign ? [tr('فرق صرف الفاتورة')] : []),tr('فرق صرف الحساب'),tr('تغير الفرق غير المحقق')];
  return table(columns, rows.map(s => {
    const value = invoiceMoney(ctx, {currency:s.paymentCurrency,precision:s.paymentPrecision});
    const amount = (minor, bookMinor) => value(minor) + '<br><small>' + bookValue(bookMinor) + '</small>';
    const account = E([s.fxAccount,accounts.get(s.fxAccount)].filter(Boolean).join(' · '));
    const rate = E('1 ' + s.paymentCurrency + ' = ' + s.paymentFxRate + ' ' + baseCurrency(state));
    return [refText(s.ref),account + '<br><bdi dir="ltr">' + rate + '</bdi>',
      amount(s.paymentAmount,s.value), amount(s.paymentTax,s.tax), amount(s.paymentNet,s.value - s.tax),
      ...(!invoice.foreign ? [bookValue(s.realized)] : []), bookValue(s.walletRealized), bookValue(s.walletRevaluation)];
  }));
}

// The posted invoice carries the rounded tax and total. Never recompute those
// from a display price or from today's stock conversion factor.
export function invoicePrint(ctx, ref) {
  const { state, tr, TYPE, E, F, M, refText, table, list, pill } = ctx;
  const event = state.events.find((row) => row.ref === ref);
  // A free stock movement has no receivable or payable row.
  const invoice = state.invoices.find((row) => row.ref === ref) ??
    (['sale','purchase'].includes(event?.type) && state.records.some(r=>r.ref===ref && r.value===0) &&
      {ref,side:invoiceSide(event.type),date:event.date,party:event.party,total:0,paid:0,balance:0,returned:0});
  if (!event || !invoice || invoiceSide(event.type) !== invoice.side) return '';

  const sale = invoice.side === 'ar';
  const cutoff = invoiceCutoff(ctx);
  const status = invoiceStatus(invoice);
  const dueDate = invoice.dueDate || event.date;
  const labels = invoiceLabels(tr);
  const statusText = [labels[status], invoice.balance > 0 && (invoice.nextDueDate || dueDate) < cutoff && labels.overdue]
    .filter(Boolean).join(' · ');
  const [description, unit] = lineItem(ctx, event);
  const location = state.locations.find((row) => row.code === event.location);
  const quantity = event.qty || event.count || '1';
  const price = event.price == null ? M(invoice.total) : E(F(event.price, 4));
  const f = invoice.foreign;
  const amounts = f ?? invoice;
  const amount = invoiceMoney(ctx, f);
  const net = amounts.net ?? amounts.total;
  const freight = f?.freight ?? (event.freight ? Math.round(Number(event.freight) * moneyScale(state)) : 0);
  const details = [
    [standardLabel(event,sale?'customer':'supplier',sale?tr('العميل'):tr('المورد')), invoice.party],
    [standardLabel(event,'name',tr('المرجع')), ref], [standardLabel(event,'posting_date',tr('التاريخ')), invoice.date],
    [standardLabel(event,'due_date',tr('تاريخ الاستحقاق')), dueDate],
  ];
  if (event.type==='sale' || event.type==='purchase') {
    if (event.amendedFrom) details.push([tr('تعديل الفاتورة الملغاة'),event.amendedFrom]);
    if (event.postedPrice) details.push([tr('قائمة الأسعار'),event.postedPrice.list]);
    const bill=event.customFieldMeta?.find(f=>f.fieldname==='bill_no');
    if (event.supplierBill && !bill?.hidden) details.push([bill?.label || tr('رقم فاتورة المورد'),event.supplierBill,bill?.print_hide]);
    if (event.billDate) details.push([standardLabel(event,'bill_date',tr('تاريخ فاتورة المورد')),event.billDate]);
    if (event.taxCategory) details.push([tr('الفئة الضريبية'),event.taxCategory]);
    if (invoice.withholding) details.push([tr('فئة الاستقطاع الضريبي'),
      [invoice.withholding.name,invoice.withholding.group,invoice.withholding.rate+'%'].filter(Boolean).join(' · ')]);
    if (event.postedTaxRules?.length)
      details.push([tr('القاعدة الضريبية'),event.postedTaxRules.map(r=>r.name+' · '+r.code).join('، ')]);
    if (event.discountRate) details.push([tr('السعر قبل الخصم'),F(event.listRate,4)],
      [tr('خصم البند (%)'),F(event.discountRate,2)]);
    for (const [key,label] of invoiceDetails(tr,event.type)) if (key!=='terms' && event[key]) details.push([label,event[key]]);
  }
  // These are the farm's details at posting time, never the supplier's tax ID.
  const company = event.postedCompany;
  if (company) {
    for (const [label, value] of [
      [tr('الفرع'),company.branch],
      [tr('الموقع الإلكتروني'),company.website], [tr('السجل التجاري'), company.registration], [tr('الرقم الضريبي'), company.taxId],
      [tr('العنوان'), company.address], [tr('الهاتف'), company.phone], [tr('البريد الإلكتروني'), company.email],
    ]) if (value) details.push([tr('الشركة') + ' · ' + label, value]);
  }
  if (location) details.push([tr('الموقع'), location.name]);
  if (f) details.push([tr('سعر الصرف'), '1 ' + f.currency + ' = ' + f.fxRate + ' ' + baseCurrency(state)],[tr('مرجع سعر الصرف'),f.rateRef]);
  const external = state.collections?.electronic?.find(row => row.invoice === ref);
  if (external) details.push([tr('المرجع الإلكتروني'), external.externalRef]);
  const rows = [[E(description), E(quantity), E(unit || '—'), price, amount(net - freight)]];
  if (freight) rows.push([E(tr('النقل')), '—', '—', '—', amount(freight)]);

  const records = new Map(state.records.map((row) => [row.ref, row]));
  const returns = new Map((state.returns || []).map((row) => [row.ref, row]));
  const notes = new Map((state.notes || []).map(row => [row.ref, row]));
  const settlements = new Map((state.fx?.settlements ?? []).map(row => [row.ref,row]));
  const payments = paymentVoucherIndex(state.paymentEntries);
  const installments = new Map((state.installmentPayments ?? []).filter(row=>row.invoice===ref).map(row=>[row.ref,row]));
  const hasTerms = installments.size>0 || invoice.paymentSchedule?.some(part=>part.discountType);
  const advances = new Map((state.collections?.advances ?? []).map(row => [row.ref,row]));
  const allocations = new Map((state.collections?.allocations ?? []).map(row => [row.ref,row]));
  const unlinks = new Map((state.collections?.unlinks ?? []).map(row => [row.ref,row]));
  const detached = new Set(state.collections?.detached);
  const hasReversal = !f && [...unlinks.values()].some(r => r.invoice === ref && r.realized);
  const hasCross = [...allocations.values()].some(r => r.invoice === ref && r.cross);
  const rates = hasCross && new Map(state.fx.rates.map(r => [r.ref,r.fxRate]));
  const showDifference = f || hasReversal || hasCross;
  function advanceAmount(row, sign) {
    if (!row?.cross) return '—';
    const currency = row.advanceForeign ?? {currency:baseCurrency(state),precision:currencyPrecision(state)};
    const original = invoiceMoney(ctx,currency)(sign * row.advanceAmount);
    if (!row.advanceForeign) return original;
    const quote = E('1 ' + currency.currency + ' = ' + rates.get(row.paymentRateRef) + ' ' + baseCurrency(state));
    return original + '<br><small><bdi dir="ltr">' + quote + '</bdi></small>';
  }
  const movements = state.events.filter((e) => !e.voided && e.invoice === ref &&
      ['receive','pay','return_item','allocate_advance','unlink_payment','credit_note','debit_note'].includes(e.type))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => {
      const returned = returns.get(e.ref), note = notes.get(e.ref);
      const change = returned ?? note;
      const source = change?.foreign ?? change;
      const sign = e.type === 'credit_note' || e.type === 'unlink_payment' ? -1 : 1;
      const settlement = settlements.get(e.ref);
      const adjustment = allocations.get(e.ref) ?? unlinks.get(e.ref);
      const advance = advances.get(adjustment?.advance ?? adjustment?.source);
      const original = settlements.get(adjustment?.source);
      const posting = e.type==='unlink_payment' ? adjustment?.source : e.ref;
      const payment = installments.get(posting);
      const voucher = payments.get(posting);
      const termNos = payment?.installmentAllocations?.map(part=>part.installmentNo) ??
        (e.installmentNo ? [e.installmentNo] : []);
      const discount = payment?.discounted ?? 0;
      const fxRate = adjustment?.cross ? rates.get(adjustment.settlementRateRef)
        : settlement?.fxRate ?? advance?.foreign?.fxRate ?? original?.fxRate ?? f?.fxRate;
      // Amounts on this statement follow the invoice currency. Unlinking
      // reverses its application, including the already signed FX difference.
      const paid = adjustment?.invoiceAmount ?? adjustment?.foreign?.amount ?? adjustment?.applied ?? adjustment?.value;
      const realized = settlement?.realized ?? adjustment?.realized ?? 0;
      const sourceRef = adjustment ? ' · ' + adjustment.source : '';
      const status = detached.has(e.ref) ? ' · ' + tr('فُك الارتباط') : '';
      const line = change && invoice.lines?.length ? ' · ' + tr('البند') + ' ' + (change.lineNo ?? e.lineNo) : '';
      return [refText(e.date), refText(e.ref), E(TYPE[e.type] + line + sourceRef + status), E(returned?.qty || '—'),
        source ? amount(sign * source.tax) : '—',
        amount(sign * (source?.total ?? payment?.amount ?? settlement?.amount ?? paid ?? records.get(e.ref).value)),
        ...(hasTerms ? [voucher ? refText(voucher.ref) : '—',E(termNos.join('، ') || '—'),
          discount ? amount(sign*discount) : '—',payment ? amount(sign*(payment.amount-discount)) : '—'] : []),
        ...(f ? [E(fxRate),M(sign * (settlement?.value ?? adjustment?.value ?? change?.total))] : []),
        ...(hasCross ? [advanceAmount(adjustment,sign)] : []),
        ...(showDifference ? [M(realized)] : [])];
    });
  const taxLabel = event.postedPurchaseTax ? tr('صافي الرسوم على الفاتورة') : event.postedSalesTax || event.postedItemTax ? tr('الضرائب والرسوم') :
    event.taxRate == null ? tr('الضريبة') : tr('الضريبة') + ' (' + event.taxRate + '%)';
  const groups=new Map();
  postedTemplates(event).forEach((template,index)=>{
    if (!template) return;
    const line=invoice.lines?.[index] ?? invoice;
    const item=event.postedItemTax?.find(t=>t.code===(line.itemTaxTemplate || event.itemTaxTemplate));
    const key=JSON.stringify([template.code,item?.code]);
    if (!groups.has(key)) groups.set(key,{template,item,lines:[]});
    groups.get(key).lines.push(line);
  });
  const charges=[...groups.values()].flatMap(({template:t,item,lines})=>{
    const name=item && t.name!==item.name ? t.name+' · '+item.name : t.name;
    // An item-only template with every account excluded has no charges
    // to post. Still explain the exemption on a single-line printout.
    const rows=t.rows.length ? t.rows : item?.rows ?? [];
    return rows.map((row,i)=>[E(name),E(row.description)+(item && (row.notApplicable || row.chargeType==='On Net Total')?
      ' · '+E(row.notApplicable?tr('غير منطبق'):row.rate+'%'):''),
      ...(!sale?[E(!row.category?'—':row.category==='Valuation'?tr('تقييم المخزون فقط'):
        row.category==='Total'?tr('إجمالي الفاتورة فقط'):tr('التقييم والإجمالي'))]:[]),
      row.includedInPrintRate?E(tr('مشمول في السعر')):'—',
      amount((row.addDeductTax==='Deduct'?-1:1)*lines.reduce((n,l)=>n+((l.foreign ?? l).charges?.[i] ?? 0),0))]);
  });
  return `<article class="acc-invoice">
    ${company?.letterHead ? '<p class="acc-sale-terms">'+E(company.letterHead)+'</p>' : ''}
    <div class="rowline"><strong>${E(company?.name ?? state.name)}</strong><span class="caption">${E(tr('بيّاض'))} · ${E(f?.currency ?? tr('ريال'))}</span></div>
    <div class="rowline"><h2>${E(sale ? tr('فاتورة بيع') : tr('فاتورة شراء'))}</h2>
      ${pill(statusText, invoice.balance ? 'open' : 'closed')}</div>
    <div class="detail-list">${details.map(([name,value,hide]) =>
      `<div${hide?' class="stock-custom-private"':''}><span>${E(name)}</span><strong><bdi>${E(value)}</bdi></strong></div>`).join('')}</div>
    <div class="separator"></div>
    ${invoice.lines?.length ? postedLines(ctx, invoice, event, amount) :
      table([tr('البيان'), tr('الكمية'), tr('الوحدة'), tr('سعر الوحدة'), tr('قبل الضريبة')], rows)}
    ${charges.length?table([event.postedItemTax?tr('قالب ضريبة'):sale?tr('قالب ضريبة المبيعات'):tr('قالب ضريبة المشتريات'),tr('البيان'),
      ...(!sale?[tr('أثر الرسم')]:[]),tr('مشمول في السعر'),tr('المبلغ')],charges):''}
    ${list([[tr('قبل الضريبة'), amount(net)], [taxLabel, amount(amounts.tax ?? 0)],
      ...(invoice.withholding ? [[tr('الاستقطاع'),amount((sale?1:-1)*invoice.withholding.originalTax)]] : []),
      [tr('الإجمالي'), amount(amounts.total)],
      ...(amounts.valuation ? [[tr('أثر الرسوم على المخزون'),amount(amounts.valuation)]] : []),
      ...(amounts.adjusted ? [[tr('صافي الإشعارات'), amount(amounts.adjusted)]] : []),
      ...(amounts.writtenOff ? [[tr('المبلغ المشطوب')+' · '+invoice.writeOffRef, amount(amounts.writtenOff)]] : []),
      [tr('المرتجعات'), amount(amounts.returned ?? 0)], ...(amounts.refunded ? [[tr('المبلغ المسترد'), amount(amounts.refunded)]] : []),
      [amounts.refunded ? tr('صافي المسدد') : tr('المسدد'), amount(amounts.paid)],
      ...(amounts.discounted ? [[tr('الخصم المطبق'),amount(amounts.discounted)],
        [tr('المسدد بعد الخصم'),amount(amounts.paid-amounts.discounted)]] : [])])}
    <div class="total-row"><span>${E(tr('الباقي'))}</span>${amount(amounts.balance)}</div>
    ${invoiceInstallments(ctx, event, invoice)}
    ${f ? list([[tr('المقابل بالريال'),M(invoice.total)],[tr('الضريبة بالريال'),M(invoice.tax)],
      ...(invoice.writtenOff ? [[tr('المبلغ المشطوب')+' · '+baseCurrency(state),M(invoice.writtenOff)]] : []),
      ...(invoice.discounted ? [[tr('الخصم المطبق')+' · '+baseCurrency(state),M(invoice.discounted)],
        [tr('المسدد بعد الخصم')+' · '+baseCurrency(state),M(invoice.paid-invoice.discounted)]] : []),
      [tr('الباقي بالريال'),M(invoice.balance)]]) : ''}
    ${movements.length ? table([tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('الكمية'), tr('الضريبة'), tr('المبلغ'),
      ...(hasTerms ? [tr('رقم السند'),tr('القسط'),tr('الخصم المطبق'),tr('المسدد بعد الخصم')] : []),
      ...(f ? [tr('سعر الصرف'),tr('المقابل بالريال')] : []),
      ...(hasCross ? [tr('المبلغ بعملة الدفعة')] : []),
      ...(showDifference ? [tr('فرق محقق')] : [])], movements) : ''}
    ${walletPayments(ctx, invoice)}
    ${event.terms || company?.terms ? `<h3>${E(tr('الشروط والأحكام'))}</h3><p class="acc-sale-terms">${E(event.terms || company.terms)}</p>` : ''}
    ${renderCustomFields(ctx,event)}
    ${event.note ? `<p class="callout">${standardText(ctx,event,'remarks',event.note)}</p>` : ''}
    <p class="caption">${E(tr('نسخة إدارية'))} · ${E(tr('الأرصدة حتى {date}', { date: cutoff }))}</p>
  </article>`;
}
