const indexes = Array.from({ length:12 }, (_, i) => i + 1);

export function installmentEditor({ tr, sf, nf, field, E }, fields) {
  fields.push(sf('termCount', tr('عدد الأقساط'), indexes.map(i => [String(i),String(i)]), '1'),
    { ...nf('days', tr('مهلة السداد بالأيام'), '30', '1'), max:3650 });
  const inputs = indexes.map(i => {
    const days = nf('creditDays' + i, tr('مهلة السداد بالأيام') + ' · ' + i, '', '1');
    const share = nf('portion' + i, tr('النسبة المئوية') + ' · ' + i, '', '0.01', 0.01);
    return field({ ...days, max:3650, disabled:true }) + field({ ...share, max:100, disabled:true });
  });
  return `<div data-installments hidden>
    <p class="caption">${E(tr('تبدأ المهل من تاريخ الفاتورة. أدخلها بترتيب متزايد ومجموع نسب يساوي 100%.'))}</p>
    <div class="form-grid">${inputs.join('')}</div>
    <strong>${E(tr('الإجمالي'))} <output dir="ltr"></output></strong>
  </div>`;
}

export function bindInstallments(form) {
  const controls = form.elements;
  const panel = form.querySelector('[data-installments]');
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
    panel.hidden = count < 2;
    controls.days.disabled = controls.days.closest('.field').hidden = count > 1;
    for (const i of indexes) {
      for (const key of ['portion', 'creditDays']) {
        const field = controls[key + i];
        field.disabled = field.closest('.field').hidden = count < 2 || i > count;
      }
    }
    total();
  }
  form.addEventListener('input', event => {
    if (event.target.name === 'termCount') resize();
    if (event.target.name.startsWith('portion')) total();
  });
  // Language switches restore draft controls immediately after mounting.
  queueMicrotask(resize);
}

export function paymentTermPayload(raw) {
  const { date, ref, name, note, days, termCount } = raw;
  const event = { type:'payment_term', date, ref, name, note };
  if (Number(termCount) > 1) {
    event.installments = indexes.slice(0, Number(termCount)).map(i => ({
      days:raw['creditDays' + i], percent:raw['portion' + i],
    }));
  } else event.days = days;
  return event;
}

// Display only. Split the updated invoice value in its original currency and
// apply net settlements oldest first. Cumulative rounding preserves every unit.
export function installmentRows(invoice, term) {
  const amounts = invoice.foreign ?? invoice;
  let remaining = amounts.paid;
  let relief = amounts.writtenOff ?? 0;
  const total = BigInt(amounts.balance) + BigInt(remaining) + BigInt(relief);
  let previous = 0, cumulative = 0;
  return term.installments.map(({ days, percent }) => {
    cumulative += Math.round(Number(percent) * 100);
    const through = Number((total * BigInt(cumulative) + 5000n) / 10000n);
    const due = through - previous;
    previous = through;
    const paid = Math.min(remaining, due);
    remaining -= paid;
    const writtenOff = Math.min(relief,due-paid);
    relief -= writtenOff;
    const date = new Date(Date.parse(invoice.date + 'T00:00:00Z') + days * 86400000).toISOString().slice(0,10);
    return { date, percent, due, paid, ...(amounts.writtenOff && {writtenOff}), balance:due - paid - writtenOff };
  });
}
