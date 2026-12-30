import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
import { formulaText } from '../../../public/conversion-factors.js';
import { dimensionDefinitions, dimensionKey } from '../../../public/accounting-dimensions.js';
import { invoiceInstallments } from '../../accounts/_components/invoices/print.js';
import { scopeLabel } from '../../accounts/_components/ledger/custom-dimensions.js';
import { accountLabel } from '../../accounts/_components/ledger/account-scope.js';

export function createRecordDialogs(ui) {
  const { model } = ui;
  const { btn, itemName, stockUnits, barnName, table } = ui.widgets;
  const { tr, originLabel, entryLanguage, translationHint } = ui.i18n;
  const { tf, dialog, formHTML } = ui.fields;
  const { E, M, F, SR } = ui.format;
  const { assetCategories, assetScopes, sharePercent } = ui.assets;

  const editTextButton = (kind, key) => btn(tr('تعديل النص'), 'edit-text', JSON.stringify([kind, key]), 'small');
  function eventTextFields(event) {
    const fields = ['name', 'party'];
    if (event.type === 'expense' && !event.costItemId) fields.push('category');
    fields.push('note');
    return fields.filter((field) => event[field]);
  }
  function editTextDialog(value, target) {
    const [kind, key] = JSON.parse(value);
    const collections = {
      barn: model.state.barns,
      item: model.state.items,
      location: model.state.locations,
      user: model.users,
      event: model.state.events,
    };
    const keyField = kind === 'user' ? 'username' : kind === 'event' ? 'ref' : 'code';
    const record = collections[kind].find((row) => row[keyField] === key);
    if (!record || (kind === 'event' && record.date <= model.state.closedThrough)) return;
    const names = kind === 'event' ? eventTextFields(record) : ['name'];
    if (kind === 'item' && record.unit !== tr('كجم')) names.push('unit');
    if (!names.length) return;
    const labels = {
      name: tr('الاسم'),
      unit: tr('وحدة القياس'),
      party: tr('الطرف'),
      category: tr('بند المصروف'),
      note: tr('ملاحظة'),
    };
    const fields = names.map((name) => ({
      ...tf(name, labels[name], record[name]),
      id: 'text-' + name,
      type: name === 'note' ? 'textarea' : 'text',
      help: originLabel(kind === 'user' ? record.nameOrigin : record.textOrigins?.[name]),
      maxLength: kind === 'user' ? 80 : name === 'unit' ? 30 : 160,
      full: names.length === 1 || name === 'note',
    }));
    dialog(
      tr('تعديل النص') + ' · ' + key,
      entryLanguage(),
      formHTML(
        'input-text-form',
        fields,
        `<div class="callout">${E(translationHint())}</div>`,
        `data-kind="${E(kind)}" data-key="${E(key)}"`,
      ),
      target,
    );
  }
  function voidDialog(ref) {
    dialog(
      tr('إلغاء مستند') + ' ' + ref,
      tr('يُحتفظ بالمستند الملغى في قاعدة البيانات.'),
      formHTML(
        'void-form',
        [
          { name: 'ref', label: tr('المرجع'), value: ref, readOnly: true },
          { name: 'reason', label: tr('سبب الإلغاء'), type: 'textarea', full: true },
        ],
        `<div class="callout warning">${tr('سيعاد الحساب. يُمنع الإلغاء إن أدى إلى رصيد غير صحيح أو كسر ارتباط بمستند آخر.')}</div>`,
      ),
    );
  }
  function detailValue(event, key, value) {
    if (key === 'type') return model.TYPE[value];
    if (key === 'costItemId') {
      const item = model.state.costItems.find(row => row.id === value);
      return item ? item.code + (item.active ? '' : ' · ' + tr('معطل')) : value;
    }
    if (['item', 'eggItem', 'manureItem'].includes(key)) return itemName(value) + ' · ' + value;
    if (key === 'stockQty') return value + ' ' + (event.eggItem ? tr('بيضة') : stockUnits.stockLabel(event.item || event.manureItem));
    if (key === 'formula') return formulaText(value);
    if (key === 'qty' && (event.item || event.manureItem)) return value + ' ' + (event.uom || stockUnits.stockLabel(event.item || event.manureItem));
    if (key === 'qty' && (event.product === 'eggs' || event.eggPack) || key === 'collected' && event.eggPack)
      return value + ' × ' + (event.pack || event.eggPack) + ' = ' + (event.stockQty ?? value * (event.pack || event.eggPack)) + ' ' + tr('بيضة');
    if (['admin', 'wages', 'readyNow', 'producing'].includes(key)) return value === 'yes' ? tr('نعم') : tr('لا');
    if (key === 'product') return value === 'item' ? tr('صنف من المخزون') : value === 'eggs' ? tr('بيض') : tr('سماد');
    if (key === 'direction') return { ar: tr('عميل'), ap: tr('مورد'), wages: tr('أجور مستحقة') }[value];
    if (key === 'category' && event.type !== 'expense') return assetCategories()[value] ?? value;
    if (key === 'allocationScope') return assetScopes()[value] ?? '—';
    if (key === 'allocations') {
      const total = value.reduce((sum, row) => sum + row.weight, 0);
      return value.map((row) => barnName(row.barn) + ' · ' + sharePercent(row.weight, total)).join(' / ');
    }
    return value;
  }
  function recentEdits(ref) {
    if (model.page !== 'audit') return '';
    const entries = model.audit.filter(row => row.action === 'edit' && row.edit?.ref === ref);
    if (!entries.length) return '';
    const history = entries.map(({actor, time, edit}) => {
      const when = time.slice(0,19).replace('T',' ');
      const rows = edit.changes.map(({label, before, after}) => [
        E(label), '<bdi>' + E(before || '—') + '</bdi>', '<bdi>' + E(after || '—') + '</bdi>',
      ]);
      return `<section>
        <strong><bdi>${E(actor)}</bdi> · <bdi dir="ltr">${E(when)}</bdi></strong>
        <p>${E(tr('سبب التعديل'))} — <bdi>${E(edit.reason)}</bdi></p>
        ${table([tr('الحقل'),tr('القيمة السابقة'),tr('القيمة الجديدة')],rows,{compact:true})}
      </section>`;
    }).join('');
    return `<details class="document-edits"><summary>${E(tr('التعديلات الأخيرة على المستند'))} (${entries.length})</summary>${history}</details>`;
  }

  function detailDialog(ref, target) {
    const currency = model.state.baseCurrency ?? 'SAR';
    const e = model.state.events.find((e) => e.ref === ref),
      r = model.state.records.find((r) => r.ref === ref);
    if (!e || !r) return;
    const labels = {
      type: tr('نوع الحركة'),
      date: tr('التاريخ'),
      ref: tr('المرجع'),
      journalRef: tr('القيد الأصلي'),
      transactionRef: tr('مرجع الحركة'),
      allocatedAmount: tr('مبلغ المطابقة'),
      postedBankRow: tr('معرّف الحركة البنكية'),
      cashAccount: e.type === 'pay' ? tr('حساب الدفع') : e.type === 'receive' ? tr('حساب التحصيل') : tr('حساب نقدي'),
      dueDate: tr('تاريخ الاستحقاق'),
      taxRate: tr('ضريبة القيمة المضافة (%)'),
      refundAmount: tr('المبلغ المسترد'), withholdingRate: tr('نسبة الاستقطاع'),
      currency: tr('رمز العملة'), fxAccount: tr('حساب العملة'), fxName: tr('اسم الحساب'),
      fxRate: tr('سعر الصرف'), rateRef: tr('مرجع سعر الصرف'), units: tr('المبلغ بالعملة الأجنبية'),
      invoiceRateRef: tr('مرجع سعر الصرف'), settlementRateRef: tr('مرجع سعر الصرف'),
      provider: tr('المصدر'), sourceDate: tr('تاريخ النشر'),
      paymentRateRef: tr('مرجع سعر الصرف'),
      paymentCurrency: tr('عملة السداد'), paymentGross: tr('إجمالي السداد'),
      paymentTax: tr('الاستقطاع بعملة السداد'), paymentNet: tr('صافي السداد'),
      transferRate: tr('سعر صرف حساب السداد'), transferValue: tr('المقابل بالريال'),
      advanceAmount: tr('المبلغ بعملة الدفعة'), invoiceAmount: tr('المبلغ بعملة الفاتورة'),
      advanceGain: tr('فرق صرف الدفعة'), applied: tr('القيمة المسوّاة بالريال'),
      invoiceGain: tr('فرق صرف الفاتورة'), walletGain: tr('فرق صرف الحساب'),
      withholdingGain: tr('فرق صرف الاستقطاع'),
      shareType: tr('نوع السهم'), fromHolder: tr('المساهم المحوّل'), toHolder: tr('المساهم المستلم'),
      firstShare: tr('رقم أول سهم'), serviceStart: tr('بداية الخدمة'), serviceEnd: tr('نهاية الخدمة'),
      planRef: tr('مرجع الخطة'), subscriptionRef: tr('مرجع الاشتراك'), cycle: tr('رقم الدورة'),
      cycles: tr('عدد الدورات'), interval: tr('الفاصل بالأشهر'), bank: tr('البنك'),
      fee: tr('رسوم التمويل'), cover: tr('غطاء الضمان'), externalRef: tr('المرجع الإلكتروني'),
      center:tr('مركز تكلفة'), book:tr('دفتر مالي'), paymentMode:tr('طريقة دفع'),
      termRef:tr('شرط سداد'), taxTemplate:tr('قالب ضريبة'), noticeType:tr('نوع مطالبة'),
      journalTemplate:tr('قالب قيد'), paymentRef:tr('مرجع سند الصرف'), chequeNo:tr('رقم الشيك'),
      chequeDate:tr('تاريخ الشيك'), payee:tr('المستفيد من الشيك'),
      note: tr('ملاحظة'),
      code: tr('الرمز'),
      asset: tr('رمز الأصل'),
      previousRef: tr('مرجع المستند السابق'),
      name: tr('الاسم'),
      barn: tr('الحظيرة'),
      amount: e.type === 'asset_edit' ? tr('التكلفة الإجمالية (ريال)') : tr('المبلغ'),
      price: tr('سعر الوحدة'),
      qty: tr('الكمية'),
      uom: tr('وحدة القياس'),
      stockQty: tr('كمية المخزون'),
      factor: tr('معامل التحويل'),
      ratio: tr('النسبة الدقيقة'),
      formula: tr('معادلة تحويل الكمية'),
      eggPack: tr('عدد البيض في الوحدة'),
      eggUom: tr('وحدة القياس'),
      eggItem: tr('صنف البيض'),
      manureItem: tr('المنتج'),
      freight: tr('النقل'),
      item: tr('الصنف'),
      location: tr('الموقع'),
      flock: tr('القطيع'),
      party: tr('الطرف'),
      invoice: tr('الفاتورة'), lineNo: tr('رقم البند'),
      pack: tr('حجم العبوة'),
      count: tr('العدد'),
      created: tr('وقت الحفظ'),
      author: tr('المستخدم'),
      residual: tr('المتبقي'),
      lifeMonths: tr('العمر بالشهور'),
      lastDay: tr('آخر يوم إنتاج'),
      collected: tr('البيض المجمع'),
      rejected: tr('المرفوض'),
      waste: tr('التالف'),
      dead: tr('النفوق'),
      expenseItem: tr('رمز الصنف'),
      costItemId: tr('رمز بند التكلفة'),
      supplierBill: tr('رقم فاتورة المورد'),
      assetItem: tr('صنف الأصل الثابت'),
      category: e.type === 'expense' ? tr('بند المصروف') : tr('الفئة'),
      allocationScope: tr('التخصيص'),
      allocations: tr('توزيع الإهلاك'),
      admin: tr('إداري'),
      wages: tr('أجور'),
      readyNow: tr('جاهز'),
      product: tr('المنتج'),
      to: tr('الموقع المستلم'),
      accumulated: tr('المجمع'),
      producing: tr('منتج'),
      direction: tr('نوع الذمة'),
    };
    const postings = model.state.journal.filter(j => j.ref === ref);
    const lines = postings.flatMap(j => j.lines.map(l => {
      const label = [l.lineNo && tr('رقم البند') + ' ' + l.lineNo, model.state.accounts[l.account][0]].filter(Boolean).join(' · ');
      const scope = scopeLabel(model.state,j,l);
      return [E(label) + (scope ? '<br><small>' + E(scope) + '</small>' : ''), M(l.debit), M(l.credit)];
    }));
    const bill = model.state.invoices?.find(row => row.ref === ref);
    const schedule = e.type === 'payment_term' && e.installments ?
      table([tr('مهلة السداد بالأيام'), tr('النسبة المئوية')], e.installments.map(i => [E(i.days), E(i.percent) + '%'])) :
      invoiceInstallments({state:model.state, tr, E, F, M, table}, e, bill);
    const itemRows = bill?.lines ? table([tr('رقم البند'),tr('المنتج'),tr('الكمية'),tr('سعر الوحدة'),tr('الإجمالي')],
      bill.lines.map(line => {
        const code = line.item || line.eggItem || line.manureItem;
        const name = code ? itemName(code) : line.product === 'eggs' ? tr('بيض') : tr('سماد');
        const qty = line.eggItem ? stockUnits.amount(line.qty, line.eggUom) +
          '<br><small>' + stockUnits.amount(line.stockQty, tr('بيضة')) + '</small>' :
          line.manureItem ? stockUnits.amount(line.qty, line.uom || stockUnits.stockLabel(line.manureItem)) : E(line.qty);
        return [E(line.lineNo), E([name,line.flock].filter(Boolean).join(' · ')) + '<br><small>' + E(scopeLabel(model.state,e,line)) + '</small>',
          qty, E(line.price + ' ' + (bill.foreign?.currency ?? currency)), M(line.total)];
      })) : '';
    const foreign = model.state.fx?.settlements.find(row => row.ref === e.ref) ??
      model.state.invoices?.find(row => row.ref === (e.invoice ?? e.ref))?.foreign;
    const details = e.type === 'asset_edit' && !e.barn && !e.allocationScope ? { ...e, allocationScope: null } :
      foreign ? { ...e, currency:foreign.currency, fxRate:foreign.fxRate } : { ...e };
    if ((e.type === 'pay' || e.type === 'receive') && !e.fxAccount) {
      const account = model.state.chartOfAccounts?.find(row => row.code === (e.cashAccount ?? '111'));
      if (account) details.cashAccount = accountLabel(account);
    }
    // Reversals and invoice adjustments inherit their original posting dimensions.
    const dimensions = e.dimensions ?? postings.find(j => j.dimensions)?.dimensions;
    if (dimensions) for (const rule of dimensionDefinitions(model.state)) {
      const code = dimensions[rule.code];
      if (!code) continue;
      const key = dimensionKey(rule.code);
      const option = rule.options.find(row => row.code === code);
      labels[key] = rule.name;
      details[key] = option ? option.name + ' · ' + code : code;
    }
    const remittance = e.type === 'remit_tax' && model.state.collections?.remittances?.find(row => row.ref === ref);
    const transfer = remittance || foreign;
    const baseValue = n => F(n / moneyScale(currency), currencyPrecision(currency)) + ' ' + currency;
    if (e.allocatedAmount !== undefined) {
      const account = e.type === 'cheque_clearance'
        ? model.state.banking.cheques.find(c=>c.ref===e.transactionRef)?.fxAccount : e.fxAccount;
      const wallet = account && model.state.fx.accounts.find(w=>w.ref===account);
      details.allocatedAmount = wallet
        ? F(e.allocatedAmount / 10 ** wallet.precision,wallet.precision) + ' ' + wallet.currency
        : baseValue(e.allocatedAmount);
      if (e.postedBankRow) details.postedBankRow = e.postedBankRow.id;
    }
    const adjustment = model.state.collections?.allocations?.find(row=>row.ref===ref) ??
      model.state.collections?.unlinks?.find(row=>row.ref===ref);
    const advance = model.state.collections?.advances?.find(row=>row.ref===ref);
    if (adjustment?.cross) {
      const display = (minor,unit) => {
        const precision = unit?.precision ?? currencyPrecision(currency);
        return F(minor / 10 ** precision,precision) + ' ' + (unit?.currency ?? currency);
      };
      delete details.amount;
      delete details.currency;
      delete details.fxRate;
      Object.assign(details,{
        advanceAmount:display(adjustment.advanceAmount,adjustment.advanceForeign),
        invoiceAmount:display(adjustment.invoiceAmount,adjustment.foreign),
        applied:baseValue(adjustment.applied),advanceGain:baseValue(adjustment.realized),
      });
      for (const field of ['paymentRateRef','settlementRateRef']) {
        const rate = model.state.fx.rates.find(row=>row.ref===adjustment[field]);
        if (rate) details[field] = rate.ref+' · '+rate.currency+' · '+rate.fxRate+' '+currency;
      }
    } else if (adjustment?.foreign || advance?.foreign) {
      const original = adjustment?.foreign ?? advance.foreign;
      details.currency = original.currency;
      details.amount = F((original.amount ?? original.total) / 10 ** original.precision,original.precision) + ' ' + original.currency;
      if (adjustment) Object.assign(details,{applied:baseValue(adjustment.applied),advanceGain:baseValue(adjustment.realized)});
      if (e.fxAccount) {
        const movement = model.state.fx.movements.find(row=>row.ref===ref);
        Object.assign(details,{fxRate:adjustment?.paymentFxRate ?? advance?.foreign.fxRate,
          transferValue:baseValue(movement.equivalent),walletGain:baseValue(movement.realized)});
      }
    } else if (transfer?.fxAccount) {
      const denom = minor => F(minor / 10 ** transfer.paymentPrecision, transfer.paymentPrecision) + ' ' + transfer.paymentCurrency;
      const movement = model.state.fx.movements.find(row => row.ref === ref);
      Object.assign(details, {
        paymentCurrency:transfer.paymentCurrency, transferRate:transfer.paymentFxRate + ' ' + currency,
        ...(remittance ? { withholdingGain:baseValue(transfer.realized) } : {
          paymentGross:denom(transfer.paymentAmount), paymentTax:denom(transfer.paymentTax),
          paymentNet:denom(transfer.paymentNet), invoiceGain:baseValue(transfer.realized),
        }),
        transferValue:baseValue(transfer.value - (transfer.tax ?? 0)), walletGain:baseValue(movement.realized),
      });
    }
    dialog(
      tr('تفاصيل المستند'),
      tr('المعلومات الأصلية والقيود المباشرة.'),
      `${recentEdits(ref)}${itemRows}${schedule}<div class="detail-list">${Object.entries(details)
        .filter(([k]) => labels[k])
        .map(([k, v]) => `<div><span>${E(labels[k])}</span><strong${k === 'formula' ? ' dir="ltr"' : ''}>${E(detailValue(e, k, v))}</strong></div>`)
        .join(
          '',
        )}<div><span>${tr('القيمة المحاسبية للحركة')}</span><strong>${SR(r.value)}</strong></div></div>${lines.length ? `<div style="margin-top:15px">${table([tr('الحساب'), tr('مدين'), tr('دائن')], lines, { compact: true })}</div>` : `<p class="callout">${tr('حركة كمية أو إجراء؛ قد تظهر قيمتها في قيود الإقفال.')}</p>`}`,
      target,
    );
    if (target && e.date > model.state.closedThrough && eventTextFields(e).length)
      target.querySelector('.dialog-body').insertAdjacentHTML('beforeend',
        `<div class="form-foot">${btn(tr('تعديل النص'), 'record-text', ref, '', 'edit')}</div>`);
  }

  return { editTextButton, eventTextFields, editTextDialog, voidDialog, detailDialog };
}
