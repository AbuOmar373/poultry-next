import { minorUnits } from '../../../../public/invoice-currency.js';

// Use the precision of the bank account for all matches, even when the FX
// ledger itself stores movements in thousandths.
export function allocationField({ tr, nf }, fields, movement, total, precision, currency) {
  const remaining = movement.remainingAmount ?? total;
  const step = 1 / 10 ** precision;
  const limit = (remaining / 10 ** precision).toFixed(precision);
  fields.push({
    ...nf('allocatedAmount', tr('مبلغ المطابقة') + ' · ' + currency, limit, String(step), step),
    max: limit, full: true,
    help: tr('المتبقي للمطابقة') + ' ' + limit + ' ' + currency + '. ' +
      tr('أدخل مبلغًا أصغر لمطابقة جزء من الحركة الآن.'),
  });
  return `data-match-precision="${precision}" data-match-total="${total}"`;
}

export function allocationEvent(form, event) {
  if (event.allocatedAmount === undefined) return event;
  const amount = minorUnits(event.allocatedAmount, Number(form.dataset.matchPrecision));
  // Keep untouched full matches on the historical contract. A second part
  // that finishes a match still needs its explicit amount.
  if (amount === Number(form.dataset.matchTotal)) delete event.allocatedAmount;
  else event.allocatedAmount = amount;
  return event;
}

export function allocationHeads(tr) {
  return [tr('المبلغ المطابق'), tr('المتبقي للمطابقة'), tr('تفاصيل المطابقة')];
}

// An allocation may be reversed independently. A completion date alone
// cannot identify all the parts or tell which ones belong to closed months.
export function allocationCells(ctx, row, total, precision, exporting, showVoid = true) {
  if (!total) return ['', '', ''];
  const { state, tr, btn, E } = ctx;
  const allocated = row.allocatedAmount ?? (row.clearance ? total : 0);
  const remaining = total - allocated;
  const parts = row.allocations ?? [];
  const scale = 10 ** precision;
  if (exporting) return [allocated / scale, remaining / scale, parts.map(p =>
    [p.date, p.ref, (p.allocatedAmount / scale).toFixed(precision)].join(' · ')).join(' / ')];
  const display = n => '<bdi class="num" dir="ltr">' + E(ctx.F(n / scale, precision)) + '</bdi>';
  const history = parts.length ? '<details><summary>' +
    E(remaining ? tr('مطابقة جزئية') : tr('تمت المطابقة')) + ' (' + parts.length + ')</summary>' +
    parts.map(p => '<div class="actions">' + btn(p.ref, 'detail', p.ref, 'small ghost') +
      '<small>' + E(p.date) + '</small>' + display(p.allocatedAmount) +
      (showVoid && p.date > (state.closedThrough || '')
        ? btn(tr('إلغاء المطابقة'), 'void', p.ref, 'small danger') : '') + '</div>').join('') +
    '</details>' : '—';
  return [display(allocated), display(remaining), history];
}
