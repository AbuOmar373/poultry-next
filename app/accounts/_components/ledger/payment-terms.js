export { installmentRows } from '../../../../public/stock-payment-terms.js';

// A payment voucher has one posting per selected invoice installment and
// optionally an advance. Only the posting ref is unique within the voucher.
export function paymentVoucherIndex(entries) {
  const index = new Map();
  for (const entry of entries ?? []) {
    for (const ref of entry.refs ?? [entry.ref]) index.set(ref,entry);
  }
  return index;
}

const indexes = Array.from({ length:12 }, (_, i) => i + 1);

export function paymentBases(tr) {
  return [['invoice',tr('أيام من تاريخ الفاتورة')],['month-end',tr('أيام من نهاية شهر الفاتورة')],
    ['months',tr('أشهر من نهاية شهر الفاتورة')]];
}

export function discountLabel(row,currency) {
  if (!row.discountType) return '';
  return row.discountType==='percentage' ? row.discount+'%' : row.discount+' '+currency;
}

// The configured discount is an offer. Only a posted settlement reduces the
// cash paid. Keep the original terms visible after the offer has expired.
export function discountColumns({tr,E},rows,currency,amount) {
  const offered = rows.some(row=>row.discountType);
  const applied = rows.some(row=>row.discounted);
  return {
    heads:[...(offered ? [tr('خصم السداد المبكر'),tr('آخر يوم للخصم')] : []),
      ...(applied ? [tr('الخصم المطبق'),tr('المسدد بعد الخصم')] : [])],
    cells:row=>[...(offered ? [E(discountLabel(row,currency) || '—'),E(row.discountDate || '—')] : []),
      ...(applied ? [amount(row.discounted || 0),amount(row.netPaid ?? row.paid)] : [])],
  };
}

function discountControls({tr,sf,nf},suffix='') {
  const title = label => label + (suffix ? ' · ' + suffix : '');
  const choices = [['percentage',tr('نسبة مئوية')],['amount',tr('مبلغ ثابت بعملة الفاتورة')]];
  return [
    {...sf('discountType'+suffix,title(tr('خصم السداد المبكر')),choices,'',false),
      emptyLabel:tr('دون خصم'),disabled:!!suffix},
    {...nf('discount'+suffix,title(tr('قيمة الخصم')),'','0.01',0.01),disabled:true},
    {...sf('discountBasis'+suffix,title(tr('أساس مهلة الخصم')),paymentBases(tr),'invoice'),disabled:true},
    {...nf('discountValidity'+suffix,title(tr('مهلة الخصم بالأيام')),'0','1'),disabled:true},
  ];
}

export function paymentTermDetails(term,tr) {
  const names = new Map(paymentBases(tr));
  const parts = term.installments ?? [term];
  const basis = row => names.get(row.basis ?? term.basis ?? 'invoice');
  const mixed = parts.some(row=>row.basis !== undefined && row.basis !== term.basis || row.discountType);
  const labels = parts.map(row=>{
    const share = row.percent ? ' ('+row.percent+'%)' : '';
    let text = (mixed ? basis(row)+' · ' : '') + row.days + share;
    if (row.discountType) {
      const unit = row.discountType==='percentage' ? '%' : ' '+tr('بعملة الفاتورة');
      text += ' · '+tr('خصم السداد المبكر')+' '+row.discount+unit+' · '+tr('آخر يوم للخصم')+
        ' '+row.discountValidity+' '+names.get(row.discountBasis);
    }
    return text;
  });
  return (mixed ? '' : basis(term)+' · ') + labels.join(' / ');
}

export function installmentEditor(ctx, fields) {
  const {tr,sf,nf,field,E} = ctx;
  fields.push(sf('basis',tr('أساس احتساب الاستحقاق'),paymentBases(tr),'invoice'),
    sf('termCount', tr('عدد الأقساط'), indexes.map(i => [String(i),String(i)]), '1'),
    { ...nf('days', tr('مهلة السداد بالأيام'), '30', '1'), max:3650 }, ...discountControls(ctx));
  const inputs = indexes.map(i => {
    const basis = sf('creditBasis' + i, tr('أساس احتساب الاستحقاق') + ' · ' + i, paymentBases(tr), '', false);
    const days = nf('creditDays' + i, tr('مهلة السداد بالأيام') + ' · ' + i, '', '1');
    const share = nf('portion' + i, tr('النسبة المئوية') + ' · ' + i, '', '0.01', 0.01);
    return field({ ...basis, full:true, disabled:true }) +
      field({ ...days, max:3650, disabled:true }) + field({ ...share, max:100, disabled:true }) +
      discountControls(ctx,i).map(field).join('');
  });
  return `<div data-installments hidden>
    <p class="caption">${E(tr('أدخل المهل بترتيب متزايد ومجموع نسب يساوي 100%.'))}</p>
    <div class="form-grid">${inputs.join('')}</div>
    <strong>${E(tr('الإجمالي'))} <output dir="ltr"></output></strong>
  </div>`;
}

export function bindInstallments(form,tr) {
  const controls = form.elements;
  const panel = form.querySelector('[data-installments]');
  function toggle(input,hidden) {
    input.disabled = input.closest('.field').hidden = hidden;
  }
  function syncDiscount(suffix,hidden,dueBasis,dueOffset) {
    const type = controls['discountType'+suffix];
    toggle(type,hidden);
    const amount = controls['discount'+suffix];
    const basis = controls['discountBasis'+suffix];
    const validity = controls['discountValidity'+suffix];
    for (const input of [amount,basis,validity]) toggle(input,hidden || !type.value);
    if (hidden || !type.value) return;
    const fixed = type.value==='amount';
    amount.min = amount.step = fixed ? '0.001' : '0.01';
    amount.max = fixed ? '1000000000' : '99.99';
    const months = basis.value==='months';
    const label = months ? tr('مهلة الخصم بالأشهر') : tr('مهلة الخصم بالأيام');
    validity.closest('.field').querySelector('label').firstChild.textContent = label + (suffix ? ' · '+suffix : '') + ' ';
    validity.max = basis.value===dueBasis && dueOffset!=='' ? dueOffset : months ? 120 : 3650;
  }
  function total() {
    const sum = indexes.reduce((acc, i) => {
      const field = controls['portion' + i];
      return acc + (field.disabled ? 0 : Math.round(field.value * 100));
    }, 0);
    const output = panel.querySelector('output');
    output.value = (sum / 100).toFixed(2) + '%';
    output.className = sum === 10000 ? 'good' : 'bad';
  }
  function resize() {
    const count = Number(controls.termCount.value);
    for (const i of [0,...indexes]) {
      const override = controls['creditBasis' + i];
      if (override) override.options[0].textContent = tr('الافتراضي الموروث')+' · '+controls.basis.selectedOptions[0].textContent;
      const months = (override?.value || controls.basis.value) === 'months';
      const label = months ? tr('مهلة السداد بالأشهر') : tr('مهلة السداد بالأيام');
      const input = i ? controls['creditDays' + i] : controls.days;
      input.max = months ? 120 : 3650;
      input.closest('.field').querySelector('label').firstChild.textContent = label + (i ? ' · ' + i : '') + ' ';
      syncDiscount(i || '',i ? count < 2 || i > count : count > 1,override?.value || controls.basis.value,input.value);
    }
    panel.hidden = count < 2;
    controls.days.disabled = controls.days.closest('.field').hidden = count > 1;
    for (const i of indexes) {
      for (const key of ['creditBasis', 'portion', 'creditDays']) {
        const field = controls[key + i];
        field.disabled = field.closest('.field').hidden = count < 2 || i > count;
      }
    }
    total();
  }
  form.addEventListener('input', event => {
    if (['basis','termCount','days'].includes(event.target.name) ||
      /^(creditBasis|creditDays|discountType|discountBasis)/.test(event.target.name)) resize();
    if (event.target.name.startsWith('portion')) total();
  });
  // Language switches restore draft controls immediately after mounting.
  queueMicrotask(resize);
}

export function paymentTermPayload(raw) {
  const { date, ref, name, note, days, termCount } = raw;
  const event = { type:'payment_term', date, ref, name, note };
  const discount = suffix => raw['discountType'+suffix] ? {
    discountType:raw['discountType'+suffix],discount:raw['discount'+suffix],
    discountBasis:raw['discountBasis'+suffix],discountValidity:raw['discountValidity'+suffix],
  } : {};
  if (raw.basis && raw.basis !== 'invoice') event.basis = raw.basis;
  if (Number(termCount) > 1) {
    event.installments = indexes.slice(0, Number(termCount)).map(i => ({
      days:raw['creditDays' + i], percent:raw['portion' + i],
      ...(raw['creditBasis' + i] && {basis:raw['creditBasis' + i]}),
      ...discount(i),
    }));
  } else Object.assign(event,{days},discount(''));
  return event;
}
