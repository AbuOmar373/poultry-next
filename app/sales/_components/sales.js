import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
import { formulaText } from '../../../public/conversion-factors.js';
import { invoiceItemCode } from '../../../public/sale-products.js';

export function createSales(ui) {
  const { model } = ui;
  const {
    selectedEvents, header, eventBtn, metrics, panel, table, refText, locName, btn,
    itemName, stockUnits, csv,
  } = ui.widgets;
  const { tr } = ui.i18n;
  const { F, E, N, M } = ui.format;

  function productName(e) {
    const code = invoiceItemCode(e);
    if (code) return itemName(code);
    if (e.type === 'dispose') return tr('استبعاد قطيع');
    return e.product === 'eggs' ? tr('بيض') : tr('سماد');
  }

  function saleSource(e) {
    return [e.flock, e.location && locName(e.location)].filter(Boolean).join(' · ');
  }

  function packagingDetails(event) {
    const issues = (event.lines ?? [event]).flatMap(line => line.postedPackaging ?? []);
    if (!issues.length) return '';
    return '<details><summary>' + E(tr('مواد التعبئة للفاتورة')) + '</summary>' +
      issues.map(row => '<div>' + N(row.qty) + ' × ' + E(itemName(row.item)) + ' · ' +
        E(locName(row.location)) + '</div>').join('') + '</details>';
  }

  function sales() {
    const docs = selectedEvents(['sale', 'dispose']);
    return (
      header(
        tr('المبيعات والعملاء'),
        tr('اختر المنتج من قائمة الأصناف وسجّل القبض عند استلام المبلغ.'),
        eventBtn('sale', tr('فاتورة بيع'), 'primary') +
          eventBtn('receive', tr('قبض عميل')) +
          eventBtn('open_due', tr('ذمة افتتاحية')) +
          eventBtn('open_egg', tr('بيض افتتاحي')),
      ) +
      metrics([
        [tr('مبيعات بيض القطيع'), F(model.state.report.sales / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'sale'],
        [tr('مبيعات الأصناف'), F(model.state.report.itemSales / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'box'],
        [tr('عدد بيض القطيع المباع'), F(model.state.report.flocks.reduce((s, r) => s + r.sold, 0)), tr('بيضة'), 'egg'],
        [tr('ذمم العملاء'), F(model.state.report.receivables / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'wallet'],
        [tr('مخزون بيض القطيع'), F(model.state.report.eggQty), tr('بيضة'), 'stock'],
      ]) +
      panel(
        tr('فواتير الشهر'),
        tr('حجم العبوة محفوظ في كل فاتورة'),
        table(
          [
            tr('التاريخ'),
            tr('الفاتورة'),
            tr('العميل'),
            tr('القطيع أو المستودع'),
            tr('النوع'),
            tr('الكمية'),
            tr('سعر الوحدة'),
            tr('القيمة'),
            tr('الباقي'),
            '',
          ],
          docs
            .slice()
            .reverse()
            .map((e) => {
              const inv = model.state.invoices.find((x) => x.ref === e.ref);
              return [
                refText(e.date),
                refText(e.ref),
                E(e.party || '—'),
                inv?.lines ? '—' : E(saleSource(e)),
                (inv?.lines ? btn(tr('بنود الفاتورة') + ' · ' + F(inv.lines.length),'detail',e.ref,'small ghost') :
                  E(productName(e))) + packagingDetails(e),
                e.item ? stockUnits.entered(e) + (e.uom ? `<br><small>${stockUnits.base(e)}</small>` : '')
                  : e.eggItem ? stockUnits.amount(e.qty, e.eggUom) +
                    `<br><small>${stockUnits.amount(e.stockQty, tr('بيضة'))}</small>`
                  : e.product === 'eggs' ? `${N(e.qty)} ${E(e.eggUom)} × ${N(e.pack)} ${tr('بيضة')}`
                  : e.manureItem ? stockUnits.amount(e.qty, e.uom || stockUnits.stockLabel(e.manureItem))
                  : e.product === 'manure' ? N(e.qty) : '—',
                e.price == null ? '—' : N(e.price, 4) + (inv?.foreign ? ' ' + E(inv.foreign.currency) : ''),
                M(inv?.total ?? 0),
                M(inv?.balance ?? 0),
                inv?.balance > 0 ? btn(tr('قبض'), 'settle', e.ref, 'small', 'wallet') : '—',
              ];
            }),
        ),
        btn(tr('تصدير CSV'), 'export', 'sales', 'small', 'download'),
      ) +
      panel(tr('كشف العملاء حتى نهاية الشهر'), tr('تُربط كل دفعة بالفاتورة المستحقة'), dues('ar'))
    );
  }
  function dues(side) {
    const rows = model.state.invoices.filter((x) => x.side === side && x.balance > 0);
    return table(
      [tr('الطرف'), tr('الفاتورة'), tr('التاريخ'), tr('الإجمالي'), tr('المسدد'), tr('الباقي'), ''],
      rows.map((x) => [
        E(x.party),
        refText(x.ref),
        refText(x.date),
        M(x.total),
        M(x.paid),
        M(x.balance),
        btn(side === 'ar' ? tr('قبض') : tr('سداد'), 'settle', x.ref, 'small', 'wallet'),
      ]),
      {
        total: rows.length
          ? [
              tr('الإجمالي'),
              '—',
              '—',
              M(rows.reduce((s, x) => s + x.total, 0)),
              M(rows.reduce((s, x) => s + x.paid, 0)),
              M(rows.reduce((s, x) => s + x.balance, 0)),
              '',
            ]
          : null,
      },
    );
  }
  function exportSales(which) {
    const invoices = new Map(model.state.invoices.map((x) => [x.ref, x]));
    return csv(
      which,
      [tr('التاريخ'), tr('الفاتورة'), tr('العميل'), tr('المنتج'), tr('القطيع أو المستودع'), tr('الكمية المدخلة'),
        tr('وحدة القياس'), tr('المعامل أو المعادلة'), tr('كمية المخزون'), tr('وحدة المخزون'), tr('سعر الوحدة'), tr('القيمة'), tr('الباقي'),
        tr('النسبة الدقيقة'),tr('رمز العملة'),tr('سعر الصرف')],
      selectedEvents(['sale', 'dispose']).flatMap(e => e.lines ?
        e.lines.map(line => ({...e,...line})) : [e]).map((e) => {
        const invoice = invoices.get(e.ref);
        const eggs = e.product === 'eggs';
        const stock = stockUnits.stockLabel(e.item || e.manureItem);
        return [
          e.date, e.ref, e.party, productName(e),
          saleSource(e), e.qty,
          eggs ? e.eggUom || stockUnits.packName(e.pack) : e.uom || stock,
          eggs ? e.pack : e.formula ? formulaText(e.formula) : e.factor,
          eggs ? e.stockQty ?? e.qty * e.pack : e.stockQty, eggs ? tr('بيضة') : stock,
          e.price, (invoice?.lines?.[e.lineNo-1]?.total ?? invoice?.total ?? 0) / moneyScale(model.state),
          e.lineNo > 1 ? '' : (invoice?.balance ?? 0) / moneyScale(model.state), e.ratio,
          invoice?.foreign?.currency ?? model.state.baseCurrency ?? 'SAR', invoice?.foreign?.fxRate ?? 1,
        ];
      }),
    );
  }

  return { render: sales, exportSales };
}
