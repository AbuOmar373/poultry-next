import { extraAccountingFields, suggestDueDate } from '../ledger/forms.js';
import { templateInput } from '../ledger/templates.js';
import { suggestTax } from '../ledger/professional-tax.js';
import { invoiceMoney, lineItem } from './print.js';
import { returnableLine } from '../parties/statements.js';
import { priceLines } from '../../../../public/invoice-lines.js';
import { priceForeignInvoice } from '../../../../public/invoice-currency.js';
import { stockConversions, stockThousandths, suggestedRate } from '../../../../public/stock-units.js';
import { stockFormulaQuantity, formulaNeedsRounding } from '../../../../public/conversion-formulas.js';
import { stockByRatio } from '../../../../public/conversion-ratios.js';
import { findUnit } from '../../../units/_components/units.js';

export function types(tr) {
  return { credit_note: tr('إشعار دائن'), debit_note: tr('إشعار مدين') };
}

const rowsOf = form => [...form.querySelectorAll('[data-invoice-row]')];
const first = options => options.length === 1 ? options[0][0] : '';
const scaled = (value, digits) => Math.round(Number(value) * 10 ** digits);
const normalized = value => value.replace(/^\./, '0.');
const currency = f => f?.currency ?? 'SAR';
const step = f => 1 / 10 ** (f?.precision ?? 2);
const remaining = line => (scaled(line.qty, 3) - scaled(line.returnedQty || 0, 3)) / 1000;

function currencyOf({ state }, form) {
  const quote = state.fx?.rates.find(r => r.ref === form.elements.invoiceRateRef?.value);
  if (quote) return { ...quote, precision: state.fx.accounts.find(a => a.currency === quote.currency).precision };
}

function newLine(ctx, type, id) {
  const { tr, E, field, sf, nf, state } = ctx;
  const sale = type === 'sale';
  const items = state.items.filter(i => !i.disabled && i.isStockItem !== false && !i.isFixedAsset && !i.hasVariants &&
    findUnit(state, i.unit, i.unitCode)?.enabled !== false && (sale ? i.isSalesItem : i.isPurchaseItem) !== false)
    .map(i => [i.code, i.code + ' · ' + i.name]);
  const locations = state.locations.map(loc => [loc.code, loc.name]);
  const flocks = state.flocks.map(f => [f.code, f.code + ' · ' + (state.barns.find(b => b.code === f.barn)?.name || f.barn)]);
  const fields = [
    ...(sale ? [sf('product', tr('نوع البيع'), [['item',tr('صنف مخزني')],['eggs',tr('بيض')],['manure',tr('سماد')]],
      items.length ? 'item' : 'eggs')] : []),
    sf('item', tr('الصنف'), items, first(items)),
    sf('location', tr('المستودع / الصومعة'), locations, locations.some(([code]) => code === 'MAIN') ? 'MAIN' : first(locations)),
    sf('uom', tr('وحدة القياس'), []),
    ...(sale ? [sf('flock', tr('القطيع'), flocks, first(flocks)), nf('pack', tr('عدد البيض في الوحدة'), '30', '1', 1)] : []),
    nf('qty', tr('الكمية'), '', '0.001', 0.001),
    nf('price', tr('سعر الوحدة'), '', '0.0001'),
    ...(!sale ? [{ ...nf('freight', tr('النقل'), '0'), required:false }] : []),
    { ...nf('taxRate', tr('ضريبة القيمة المضافة (%)'), state.accountingSettings?.[type + 'Tax'] || '0'), max: 100 },
  ];
  return `<fieldset class="acc-invoice-row" data-invoice-row="${id}">
    <legend></legend>
    <div class="acc-invoice-fields">${fields.map(def => field({ ...def, name:def.name + '_' + id })).join('')}</div>
    <div class="acc-row-foot">
      <small data-stock></small><span data-line-amount></span>
      <button type="button" class="btn small ghost danger" data-remove-line>${E(tr('حذف البند'))}</button>
    </div>
  </fieldset>`;
}

function controls(row) {
  return Object.fromEntries([...row.querySelectorAll('select, input')].filter(el => el.name)
    .map(el => [el.name.split('_')[0], el]));
}

function configureLine({ state, tr }, row, changed, previous) {
  const c = controls(row);
  const stock = !c.product || c.product.value === 'item';
  for (const [field,visible] of [[c.item,stock], [c.location,stock], [c.uom,stock], [c.flock,!stock],
    [c.pack,c.product?.value === 'eggs']]) {
    if (!field) continue;
    field.disabled = field.closest('.field').hidden = !visible;
  }
  const item = stock && state.items.find(i => i.code === c.item.value);
  if (changed === 'item' || changed === 'product' || changed === 'init') {
    const rules = stockConversions(state, item);
    if (item?.defaultLocation && !previous) c.location.value = item.defaultLocation;
    c.uom.replaceChildren(...rules.map(rule => {
      const option = new Option(rule.unit, rule.unit);
      option.conversion = rule;
      return option;
    }));
    if (!rules.length) c.uom.add(new Option(tr('اختر الصنف أولًا'), ''));
    const preferred = c.product ? item?.salesUom : item?.purchaseUom;
    if (previous) {
      const {code,unit,factor,formula,ratio} = previous;
      c.uom.selectedIndex = rules.findIndex(r => (code ? r.code === code : r.unit === unit) &&
        r.factor === factor && r.formula === formula && r.ratio === ratio);
    } else if (preferred && rules.some(rule => rule.unit === preferred)) c.uom.value = preferred;
  }
  const rule = c.uom.selectedOptions[0]?.conversion;
  const whole = !stock || (item && c.uom.selectedIndex === 0 && item.wholeUnit) ||
    (rule && findUnit(state, rule.unit, rule.code)?.wholeUnit);
  c.qty.min = c.qty.step = whole ? '1' : '0.001';
  if (['init','item','product','uom','pack','currency'].includes(changed) && !previous) {
    const rate = c.product && !row.form.elements.invoiceRateRef?.value && item?.standardRate;
    c.price.value = rate && rule?.factor ? suggestedRate(rate,rule.factor) : '';
  }
}

function showStock({ state, tr, F }, row, c) {
  const stock = row.querySelector('[data-stock]');
  stock.textContent = '';
  c.qty.setCustomValidity('');
  if (!c.qty.value || !c.qty.validity.valid) return;
  if (c.item.disabled) {
    if (c.product.value === 'eggs' && c.pack.value)
      stock.textContent = tr('عدد البيض') + ' ' + F(c.qty.value * c.pack.value,0);
    return;
  }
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
  else if ((item.wholeUnit || findUnit(state,item.unit,item.unitCode)?.wholeUnit) && (rounded || converted % 1000))
    c.qty.setCustomValidity(tr('يجب أن تكون كمية المخزون عددًا صحيحًا.'));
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
  const precision = quote?.precision ?? 2;
  const rate = scaled(quote?.fxRate ?? 1,6);
  const amount = invoiceMoney(ctx,quote);
  const f = form.elements;
  f.dueDate.min = f.date.value;
  const rateError = quote && quote.date > f.date.value ? tr('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.') : '';
  f.invoiceRateRef?.setCustomValidity(rateError);
  form.querySelector('[data-add-line]').disabled = rows.length >= 50;
  const inputs = rows.map((row,i) => {
    const c = controls(row);
    row.querySelector('legend').textContent = tr('البند') + ' ' + (i+1);
    row.querySelector('[data-remove-line]').disabled = rows.length <= 1;
    c.price.closest('.field').querySelector('label').textContent = tr('سعر الوحدة') + ' · ' + currency(quote) + ' *';
    if (c.freight) {
      c.freight.step = String(step(quote));
      c.freight.closest('.field').querySelector('label').textContent = tr('النقل') + ' · ' + currency(quote);
    }
    showStock(ctx,row,c);
    const values = { quantity:scaled(c.qty.value,3), price:scaled(c.price.value,4),
      freight:scaled(c.freight?.value || 0,precision), precision, rate, vat:0 };
    const line = Object.values(values).every(n => Number.isSafeInteger(n) && n >= 0) && priceForeignInvoice(values);
    return { net:line?.net, vat:scaled(c.taxRate.value,2) };
  });
  const result = priceLines(inputs,precision,rate);
  const totals = form.querySelector('[data-invoice-totals]');
  rows.forEach((row,i) => {
    const line = result?.lines[i];
    const c = controls(row);
    c.price.setCustomValidity(c.qty.value && c.price.value && (!line?.net || !line.bookNet) ?
      tr('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.') : '');
    row.querySelector('[data-line-amount]').innerHTML = line ?
      E(tr('الضريبة')) + ' ' + amount(line.tax) + ' · <strong>' + E(tr('الإجمالي')) + ' ' + amount(line.total) + '</strong>' : '—';
  });
  totals.innerHTML = result ? `<span>${E(tr('قبل الضريبة'))} ${amount(result.net)}</span>
    <span>${E(tr('الضريبة'))} ${amount(result.tax)}</span>
    <strong>${E(tr('إجمالي الفاتورة'))} ${amount(result.total)}</strong>
    ${quote ? '<span>' + E(tr('المقابل بالريال')) + ' ' + M(result.bookNet + result.bookTax) + '</span>' : ''}`
    : E(tr('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.'));
  return rateError || (!result || result.lines.some(line => !line.net || !line.bookNet) ?
    tr('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.') : '');
}

// Keep draft fields inside the open editor. A language switch may replace the
// dialog and translate unit labels while retaining the same conversion codes.
const editors = new WeakMap();

export function capture(form) {
  const previous = rowsOf(form).map(row => {
    const c = controls(row);
    return { id:Number(row.dataset.invoiceRow), unit:c.uom.selectedOptions[0]?.conversion,
      manualTax:c.taxRate.dataset.manualTax, taxRevision:c.taxRate.dataset.taxRevision,
      values:Object.fromEntries(Object.entries(c).map(([key, el]) => [key,el.value])) };
  });
  const dueEdited = form.elements.dueDate?.dataset.edited;
  return () => {
    const next = document.getElementById(form.id);
    if (next && next !== form) editors.get(next)?.restore(previous,dueEdited);
  };
}

function editInvoice(ctx,type) {
  const { state, tr, E, dialog, formHTML, field, df, tf, noteField, newRef, defaultDate, I } = ctx;
  const sale = type === 'sale';
  const fields = [df('date', tr('تاريخ الحركة'), defaultDate(type)),
    { ...tf('ref', tr('رقم المستند'), newRef(type)), maxLength:80 },
    { ...tf('party', sale ? tr('العميل') : tr('المورد')), partyType: type },
    ...extraAccountingFields(type,ctx).filter(f => !['taxRate','taxTemplate'].includes(f.name))];
  const body = `<div data-invoice-lines></div>
    <button type="button" class="btn small" data-add-line>${I('plus')}${E(tr('إضافة بند'))}</button>
    <div class="acc-line-totals" data-invoice-totals aria-live="polite"></div>
    ${field(noteField())}`;
  const id = 'acc-lines-' + type;
  dialog((sale ? tr('فاتورة بيع') : tr('فاتورة شراء')) + ' · ' + tr('فاتورة متعددة البنود'),
    state.name + ' · ' + (state.mode === 'demo' ? tr('وضع التدريب') : tr('بيانات المزرعة الفعلية')),
    formHTML(id,fields,body,`data-type="${type}"`));
  const form = document.getElementById(id);
  const container = form.querySelector('[data-invoice-lines]');
  const f = form.elements;
  let counter = 0;
  let lastCurrency = 'SAR';
  const update = () => priceForm(ctx,form);
  function append(previous) {
    const key = previous?.id ?? ++counter;
    counter = Math.max(counter,key);
    container.insertAdjacentHTML('beforeend',newLine(ctx,type,key));
    const row = container.lastElementChild;
    const c = controls(row);
    if (previous) {
      if (previous.manualTax) c.taxRate.dataset.manualTax = previous.manualTax;
      if (previous.taxRevision) c.taxRate.dataset.taxRevision = previous.taxRevision;
      for (const [k,v] of Object.entries(previous.values)) if (k !== 'uom') c[k].value = v;
      configureLine(ctx,row,'restore');
      if (!c.item.disabled) {
        configureLine(ctx,row,'init',previous.unit ?? {});
        if (previous.unit && !c.uom.value) c.uom.setCustomValidity(tr('تغيّرت وحدات الصنف. اختر الوحدة من جديد.'));
      }
    } else configureLine(ctx,row,'init');
    suggestTax(form, state, c);
    return c.product ?? c.item;
  }
  function restore(previous,dueEdited) {
    if (dueEdited) f.dueDate.dataset.edited = 'yes';
    if (previous.length) {
      container.replaceChildren();
      previous.forEach(append);
    }
    lastCurrency = currency(currencyOf(ctx,form));
    update();
  }
  editors.set(form,{restore,validate:() => {
    const error = update();
    if (error) throw Error(error);
  }});
  form.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-line]');
    if (remove && container.childElementCount > 1) {
      const row = remove.closest('[data-invoice-row]');
      const focus = row.nextElementSibling ?? row.previousElementSibling;
      row.remove();
      focus.querySelector('select').focus();
    } else if (event.target.closest('[data-add-line]') && container.childElementCount < 50) append().focus();
    else return;
    update();
  });
  form.addEventListener('input', ({target}) => {
    const row = target.closest('[data-invoice-row]');
    if (row) {
      const key = target.name.split('_')[0];
      if (['item','product','taxRate'].includes(key)) suggestTax(form, state, controls(row), key);
      if (['item','uom','product','pack'].includes(key)) {
        controls(row).uom.setCustomValidity('');
        configureLine(ctx,row,key);
      }
    } else if (target.name === 'invoiceRateRef') {
      const next = currency(currencyOf(ctx,form));
      if (lastCurrency !== next) {
        for (const line of rowsOf(form)) {
          configureLine(ctx,line,'currency');
          const {freight} = controls(line);
          if (freight) freight.value = '0';
        }
      }
      lastCurrency = next;
    } else if (['date','party','dueDate','termRef'].includes(target.name)) {
      if (target.name === 'party' || target.name === 'date')
        for (const line of rowsOf(form)) suggestTax(form, state, controls(line));
      if (target.name === 'dueDate') target.dataset.edited = 'yes';
      templateInput(target,state);
      suggestDueDate(form,state.accountingSettings);
    } else return;
    update();
  });
  append();
  suggestDueDate(form,state.accountingSettings);
  update();
}

function readLine(row) {
  const c = controls(row);
  const line = { product:c.product?.value ?? 'item', qty:normalized(c.qty.value),
    price:normalized(c.price.value), taxRate:normalized(c.taxRate.value) };
  if (c.taxRate.dataset.taxRevision) line.taxRevision = c.taxRate.dataset.taxRevision;
  if (c.freight) line.freight = normalized(c.freight.value || '0');
  if (line.product === 'item') {
    line.item = c.item.value;
    line.location = c.location.value;
    const rule = c.uom.selectedOptions[0].conversion;
    if (c.uom.selectedIndex > 0) line.uom = rule.unit;
    if (rule.formula) line.expectedFormula = rule.formula;
    else line.expectedFactor = rule.factor;
    if (rule.ratio) line.expectedRatio = rule.ratio;
  } else {
    line.flock = c.flock.value;
    if (line.product === 'eggs') line.pack = c.pack.value;
  }
  return line;
}

export function payload(form, raw) {
  const {ref,date,note} = raw;
  editors.get(form)?.validate?.();
  const event = { ref,date,note };
  if (form.id === 'acc-lines-sale' || form.id === 'acc-lines-purchase') {
    event.type = form.dataset.type;
    event.party = raw.party;
    for (const key of ['partyRef','invoiceRateRef','dueDate','center','termRef']) if (raw[key]) event[key] = raw[key];
    event.lines = rowsOf(form).map(readLine);
  } else {
    event.invoice = form.dataset.invoice;
    event.lineNo = Number(raw.lineNo);
    if (form.id === 'acc-lines-return') {
      event.type = 'return_item';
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
  const precision = bill.foreign?.precision ?? 2;
  const base = 10 ** precision;
  const amount = invoiceMoney(ctx,bill.foreign);
  const rows = invoiceLines(state,bill).filter(r => !returning || returnableLine(r));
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
    fields.push(nf('qty',tr('الكمية'), '', '0.001', 0.001));
    if (source.paid) {
      fields.push({ ...nf('refundAmount', tr('المبلغ المسترد') + ' · ' + currency(bill.foreign), '',
        step(bill.foreign), step(bill.foreign)), required:false, max:source.paid / base },
        sf('cashAccount', tr('حساب نقدي'),state.chartOfAccounts.filter(a => a.cash)
          .map(a => [a.code, a.code + ' · ' + a.name]),state.accountingSettings.cashAccount));
    }
    help = tr('يُخصم المرتجع من الرصيد غير المسدد للفاتورة.');
  } else {
    fields.push(sf('type',tr('نوع الإشعار'),Object.entries(types(tr)),source.balance ? 'credit_note' : 'debit_note'),
      nf('amount',tr('قبل الضريبة') + ' · ' + currency(bill.foreign),'',step(bill.foreign),step(bill.foreign)));
    help = (bill.side === 'ar' ? tr('إشعار صادر للعميل.') : tr('إشعار وارد من المورد.')) + ' ' +
      tr('يُخفض الإشعار الدائن الرصيد ويزيده المدين دون تغيير المخزون.');
  }
  fields.push({ ...noteField(true), label:returning ? tr('سبب الإرجاع') : tr('سبب الإشعار') });
  dialog(title, bill.ref + ' · ' + bill.party, formHTML(id,fields,
    `<div class="callout">${E(help)}</div><div class="acc-line-totals" role="status" data-adjustment></div>`,
    `data-invoice="${E(bill.ref)}"`));
  const form = document.getElementById(id);
  const f = form.elements;
  const summary = form.querySelector('[data-adjustment]');
  const update = () => {
    const line = rows.find(row => row.lineNo === Number(f.lineNo.value));
    summary.replaceChildren();
    if (!line) return;
    const values = line.foreign ?? line;
    const available = values.total + (values.adjusted ?? 0) - (values.returned ?? 0);
    const taxLeft = values.tax + (values.adjustedTax ?? 0) - (values.returnedTax ?? 0);
    const netLeft = available - taxLeft;
    const parts = [[tr('الباقي'),amount(source.balance)]];
    const input = returning ? f.qty : f.amount;
    let error = '';
    let total, tax, delta;
    if (returning) {
      f.qty.max = String(remaining(line));
      f.qty.min = line.formula ? f.qty.max : '0.001';
      parts.push([tr('الكمية المتبقية'),E(F(remaining(line),3))]);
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
        tax = share(values.tax);
        total = share(values.net) + tax;
        const refund = scaled(f.refundAmount?.value || 0,precision);
        delta = refund - total;
        if (refund > total || refund > source.paid) error = tr('المبلغ يتجاوز الرصيد المتاح.');
        else if (total > available || !total) error = tr('راجع كمية المرتجع ودقة قيمة الفاتورة.');
        else if (-delta > source.balance)
          error = tr('قيمة المرتجع تتجاوز الرصيد غير المسدد للفاتورة.');
      }
    } else {
      const credit = f.type.value === 'credit_note';
      if (credit) {
        f.amount.max = String(Math.min(source.balance,netLeft) / base);
        parts.push([tr('المتبقي من البند قبل الضريبة'),amount(netLeft)]);
      } else f.amount.removeAttribute('max');
      const net = scaled(f.amount.value,precision);
      if (net > 0 && Number.isSafeInteger(net)) {
        tax = credit && net === netLeft ? taxLeft :
          Number((BigInt(net)*BigInt(scaled(line.taxRate ?? 0,2))+5000n)/10000n);
        total = net + tax;
        delta = credit ? -total : total;
        if (credit && (net > netLeft || tax > taxLeft || total > source.balance))
          error = tr('قيمة الإشعار تتجاوز المتبقي من البند أو رصيد الفاتورة.');
      }
    }
    if (total != null) {
      parts.push([tr('الضريبة'),amount(tax)], [tr('الإجمالي'),amount(total)]);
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
    <div class="rowline"><strong>${E(state.name)}</strong><span class="caption">${E(tr('بيّاض'))} · ${E(currency(note.foreign))}</span></div>
    ${state.mode === 'demo' ? '<p class="callout warning">' + E(tr('وضع التدريب')) + '</p>' : ''}
    <h2>${E(title)}</h2><p class="caption">${E(sale ? tr('إشعار صادر للعميل.') : tr('إشعار وارد من المورد.'))}</p>
    ${copy}<div class="total-row"><span>${E(tr('الإجمالي'))}</span>${amount(values.total)}</div>
    <p class="caption">${E(tr('نسخة إدارية'))}</p></article>
    <div class="form-foot">${btn(tr('طباعة'), 'acc-print', '', 'primary')}${btn(tr('الفاتورة الأصلية'),'acc-invoice',bill.ref)}</div>`);
}

export function open(ctx,action,ref) {
  if (action === 'acc-lines-sale' || action === 'acc-lines-purchase') return editInvoice(ctx,action.slice(10));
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
    n.date,n.ref,labels[n.type],n.invoice,party(n),n.lineNo,n.net/100,n.tax/100,n.total/100,
    n.foreign ? n.foreign.total / 10 ** n.foreign.precision : n.total/100,n.note,currency(n.foreign),signed(n)/100,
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
