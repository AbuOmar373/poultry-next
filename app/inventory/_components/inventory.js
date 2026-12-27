import { moneyScale } from '../../../public/base-currency.js';
import { itemGroupCode } from '../../item-groups/_components/item-groups.js';
import { formulaText } from '../../../public/conversion-factors.js';
import { findUnit } from '../../../public/units.js';

export function createInventory(ui) {
  const { model } = ui;
  const {
    header, eventBtn, btn, panel, table, refText, stockUnits, locName, periodRows,
    itemName, csv,
  } = ui.widgets;
  const { tr } = ui.i18n;
  const { finance, wh } = ui.permissions;
  const { E, Q, M, N } = ui.format;

  function quantityTotals(rows, unitOf, thousandths) {
    const totals = new Map();
    for (const row of rows) {
      const unit = unitOf(row);
      totals.set(unit, (totals.get(unit) ?? 0) + thousandths(row));
    }
    return Array.from(totals, ([unit, qty]) => stockUnits.amount(qty / 1000, unit.name ?? unit)).join('<br>');
  }
  const totalValue = (rows) => M(rows.reduce((sum, row) => sum + row.value, 0));

  function inventory() {
    const r = model.state.inventory;
    const moves = periodRows(model.state.materialMoves).reverse();
    const stockByItem = new Map(model.state.items.map((i) =>
      [i.code, findUnit(model.state, i.unit, i.unitCode) ?? i.unit]));
    const stockUnit = (x) => stockByItem.get(x.item) ?? '';
    const enteredUnit = (x) => x.uom ? findUnit(model.state, x.uom) ?? x.uom : stockUnit(x);
    const financial = finance();
    return (
      header(
        tr('المشتريات والمخزون'),
        tr('الشراء يزيد المخزون؛ الاستهلاك الفعلي وحده يدخل تكلفة القطيع'),
        eventBtn('purchase', tr('شراء مواد'), 'primary') +
          (financial ? btn(tr('بيع صنف'), 'sell-stock', '', '', 'sale') : '') +
          eventBtn('consume', tr('استهلاك فعلي'), wh() ? '' : 'primary') +
          eventBtn('transfer', tr('نقل')) +
          eventBtn('adjust', tr('جرد')) +
          eventBtn('waste', tr('تلف')) +
          eventBtn('open_stock', tr('رصيد افتتاحي')),
      ) +
      panel(
        tr('أرصدة المواد'),
        tr('المتوسط المتحرك لكل صنف على مستوى المزرعة؛ الكمية بحسب الموقع'),
        table(
          [
            tr('الصنف'),
            tr('المجموعة'),
            tr('الوحدة'),
            tr('المتاح'),
            tr('ما يعادله بالوحدات الأخرى'),
            ...(financial ? [tr('القيمة'), tr('متوسط الوحدة')] : []),
            tr('المواقع'),
          ],
          r.map((i) => [
            `${E(i.name)}<br>${refText(i.code)}`,
            E(ui.masters.groupDesk.get(itemGroupCode(i))?.name ?? model.GROUP[i.group]),
            E(i.unit),
            Q(i.qty),
            stockUnits.equivalents(i),
            ...(financial ? [M(i.value), i.qty ? N((i.value * 10) / i.qty, 4) : '—'] : []),
            Object.entries(i.locations)
              .filter(([, q]) => q)
              .map(([k, q]) => `${E(locName(k))}: ${Q(q)}`)
              .join('<br>') || '—',
          ]),
          { total: [
            E(tr('المجموع')), '', '',
            quantityTotals(r, (i) => stockByItem.get(i.code) ?? i.unit, (i) => i.qty),
            '', ...(financial ? [totalValue(r), ''] : []), '',
          ] },
        ),
        financial ? btn(tr('الأصناف'), 'nav', 'items', 'small', 'box') +
          btn(tr('تصدير CSV'), 'export', 'inventory', 'small', 'download') : '',
      ) +
      panel(
        tr('حركات المواد في الشهر'),
        tr('تظهر الكمية كما سُجّلت، وأثرها في الرصيد بوحدة المخزون.') +
          (moves.some((x) => x.type === 'transfer') ? ' ' + tr('لا يدخل النقل بين المواقع في صافي حركة المخزون.') : ''),
        table(
          [
            tr('التاريخ'),
            tr('المرجع'),
            tr('العملية'),
            tr('الصنف'),
            tr('الموقع'),
            tr('القطيع'),
            tr('الكمية المدخلة'),
            tr('حركة المخزون'),
            tr('الرصيد'),
            ...(financial ? [tr('قيمة الحركة')] : []),
          ],
          moves.map((x) => [
            refText(x.date),
            refText(x.ref),
            E(model.TYPE[x.type]),
            E(itemName(x.item)),
            E(locName(x.location) + (x.to ? ' → ' + locName(x.to) : '')),
            E(x.flock || '—'),
            stockUnits.entered(x),
            stockUnits.amount(x.qty / 1000, stockUnits.stockLabel(x.item)),
            stockUnits.amount(x.balance / 1000, stockUnits.stockLabel(x.item)),
            ...(financial ? [M(x.value)] : []),
          ]),
          { total: [
            E(tr('المجموع')), '', '', '', '', '',
            quantityTotals(moves, enteredUnit, (x) => Math.round(Number(x.enteredQty) * 1000)),
            quantityTotals(moves, stockUnit, (x) => x.type === 'transfer' ? 0 : x.qty),
            '', ...(financial ? [totalValue(moves)] : []),
          ] },
        ),
        financial ? btn(tr('تصدير الحركات'), 'export', 'moves', 'small', 'download') : '',
      ) +
      `<div class="callout">${tr('نقل المواد من المستودع إلى صومعة الحظيرة لا ينشئ تكلفة. عند استهلاك العلف سجّل الكمية من الموقع الصحيح؛ تسجيل البيض لا يخصم العلف مرة أخرى.')}</div>`
    );
  }
  function exportMoves(which) {
    return csv(
      which,
      [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('الرمز'), tr('الصنف'), tr('الموقع'), tr('الموقع المستلم'),
        tr('الكمية المدخلة'), tr('وحدة القياس'), tr('المعامل أو المعادلة'), tr('كمية المخزون'), tr('وحدة المخزون'),
        tr('حركة المخزون'), tr('الرصيد'), tr('قيمة الحركة'), tr('النسبة الدقيقة')],
      periodRows(model.state.materialMoves).map((x) => [
        x.date, x.ref, model.TYPE[x.type], x.item, itemName(x.item), locName(x.location), x.to ? locName(x.to) : '',
        x.enteredQty, x.uom || stockUnits.stockLabel(x.item), x.formula ? formulaText(x.formula) : x.factor,
        x.stockQty, stockUnits.stockLabel(x.item),
        x.qty / 1000, x.balance / 1000, x.value / moneyScale(model.state), x.ratio,
      ]),
    );
  }
  function exportInventory(which) {
    return csv(
      which,
      [tr('الرمز'), tr('الصنف'), tr('الوحدة'), tr('الكمية'), tr('القيمة')],
      model.state.inventory.map((i) => [i.code, i.name, i.unit, i.qty / 1000, i.value / moneyScale(model.state)]),
    );
  }

  return { render: inventory, exportInventory, exportMoves };
}
