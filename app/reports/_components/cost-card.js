import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';

// Both presentations use the posted figures, including unrounded unit costs.
// Inactive items remain in the lookup for their historical documents.
function selection({ model, i18n: { tr } }) {
  const directory = new Map(model.state.costItems.map(item => [item.id, item]));
  const labels = { rearing: tr('تربية'), production: tr('الإنتاج'), admin: tr('الإدارة'), disposed: tr('مستبعد') };
  const cards = model.state.costCards.filter(card => !model.flockFilter || card.flock === model.flockFilter);
  const itemLabel = id => {
    const item = directory.get(id);
    return item ? item.code + ' · ' + item.name : model.COST[id] ?? id;
  };
  return { cards, labels, itemLabel, na: tr('غير منطبقة') };
}

export function renderCostCards(ui) {
  const { model, i18n: { tr }, format: { E, F, M, N, monthName }, widgets: { btn, panel, list, table, refText, pill } } = ui;
  const { cards, labels, itemLabel, na } = selection(ui);
  const records = new Map(model.state.records.map(row => [row.ref, row]));
  const sourceButton = ref => btn(ref, 'detail', ref, 'small');
  function breakdown(item) {
    const amounts = ['rearing', 'production', 'admin'].filter(key => item[key])
      .map(key => `<span>${E(labels[key])} · <strong>${M(item[key])}</strong></span>`).join('');
    const moves = item.moves.map(move => [
      refText(move.date),
      sourceButton(move.ref) + (move.lineNo ? ' · ' + E(tr('رقم البند')) + ' ' + E(move.lineNo) : ''),
      E(records.get(move.ref)?.detail) + (move.journalRef ? '<br>' + refText(move.journalRef) : ''),
      E(labels[move.phase]),
      M(move.amount),
    ]);
    return `<details data-cost-item="${E(item.costItemId)}">
      <summary class="rowline"><span class="strong">${E(itemLabel(item.costItemId))}</span>
        <span class="actions">${amounts}<span class="btn small">${E(tr('عرض الحركات'))} · ${N(moves.length)}</span></span>
      </summary>${table([tr('التاريخ'), tr('المرجع'), tr('البيان'), tr('المرحلة'), tr('المبلغ')], moves)}
    </details>`;
  }
  if (!cards.length) return panel(tr('بطاقة تكلفة القطيع'), monthName(model.month), ui.widgets.empty());
  return cards.map(card => {
    const balances = list([
      [tr('رصيد تكلفة التربية أول الفترة'), M(card.opening)],
      [tr('إضافات التربية خلال الشهر'), M(card.additions)],
      [tr('المحوّل إلى الإنتاج'), (card.transferRef ? sourceButton(card.transferRef) + ' ' : '') + M(card.transferred)],
      [tr('رصيد تكلفة التربية آخر الفترة'), M(card.closing)],
      [tr('تكلفة التربية المتراكمة'), M(card.rearingCost)],
    ]);
    const production = list([
      [tr('تكلفة الإنتاج للفترة'), M(card.productionCost)],
      [tr('الإنتاج الصالح'), N(card.produced)],
      [tr('تكلفة البيضة'), card.unitCost == null ? E(na) : N(card.unitCost, 8)],
      [tr('تكلفة الطبق 30'), card.trayCost == null ? E(na) : N(card.trayCost, currencyPrecision(model.state))],
      [tr('غير موزع'), M(card.unallocated)],
    ]);
    return panel(
      tr('بطاقة تكلفة القطيع') + ' · ' + card.flock,
      monthName(card.month) + ' · ' + tr('عدد الطيور') + ' ' + F(card.birds),
      '<div class="grid2">' + balances + production + '</div>' +
      '<h3>' + E(tr('تفصيل تكلفة الشهر حسب البند')) + '</h3><div class="separator"></div>' +
      (card.items.length ? '<div class="summary-list">' + card.items.map(breakdown).join('') + '</div>'
        : '<p>' + E(tr('لا توجد حركات في الفترة')) + '</p>'),
      pill(labels[card.phase]),
    );
  }).join('');
}

export function exportCostCards(ui) {
  const { model, widgets: { csv }, i18n: { tr } } = ui;
  const { cards, labels, itemLabel, na } = selection(ui);
  const scale = moneyScale(model.state);
  // Keep one row per flock. A mid-month transfer can put the same item
  // in both stages, so each populated item/stage pair gets its own column.
  const columns = new Map();
  const rows = cards.map(card => {
    const values = new Map();
    for (const item of card.items) {
      for (const key of ['rearing', 'production', 'admin']) if (item[key]) {
        const id = key + '/' + item.costItemId;
        columns.set(id, labels[key] + ' · ' + itemLabel(item.costItemId));
        values.set(id, item[key] / scale);
      }
    }
    return { card, values };
  });
  return csv('cost', [
    tr('الشهر'), tr('القطيع'), tr('المرحلة'), tr('عدد الطيور'), tr('رصيد تكلفة التربية أول الفترة'),
    tr('إضافات التربية خلال الشهر'), tr('المحوّل إلى الإنتاج'), tr('رصيد تكلفة التربية آخر الفترة'),
    tr('تكلفة التربية المتراكمة'), tr('تكلفة الإنتاج للفترة'), tr('الإنتاج الصالح'), tr('تكلفة البيضة'),
    tr('تكلفة الطبق 30'), tr('غير موزع'), ...columns.values(),
  ], rows.map(({ card, values }) => [
    card.month, card.flock, labels[card.phase], card.birds, card.opening / scale, card.additions / scale,
    card.transferred / scale, card.closing / scale, card.rearingCost / scale, card.productionCost / scale,
    card.produced, card.unitCost ?? na, card.trayCost ?? na, card.unallocated / scale,
    ...Array.from(columns.keys(), id => values.get(id) ?? 0),
  ]));
}
