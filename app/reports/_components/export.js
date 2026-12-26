import { moneyScale } from '../../../public/base-currency.js';
export function createReportExport(ui) {
  const { model } = ui;
  const { selectedRows, csv, periodRows } = ui.widgets;
  const { exportDaily } = ui.daily;
  const { exportSales } = ui.sales;
  const { exportInventory, exportMoves } = ui.inventory;
  const { tr } = ui.i18n;

  function exportData(which) {
    const scale = moneyScale(model.state);
    const r = model.state.report,
      rows = selectedRows();
    switch (which) {
      case 'daily': return exportDaily(which);
      case 'sales': return exportSales(which);
      case 'inventory': return exportInventory(which);
      case 'moves': return exportMoves(which);

      case 'cost':
        return csv(
          which,
          [
            tr('القطيع'),
            tr('العلف'),
            tr('الأدوية'),
            tr('التعبئة'),
            tr('مواد أخرى'),
            tr('الأجور'),
            tr('الخدمات'),
            tr('الإهلاك'),
            tr('تحميل التهيئة'),
            tr('إجمالي التكلفة'),
            tr('الإنتاج الصالح'),
            tr('تكلفة البيضة'),
            tr('تكلفة الطبق 30'),
            tr('غير موزع'),
          ],
          rows.map((x) => [
            x.flock,
            ...['feed', 'medicine', 'packing', 'other', 'wages', 'services', 'depreciation', 'flockLoad'].map(
              (k) => x.costs[k] / scale,
            ),
            x.productionCost / scale,
            x.produced,
            x.unitCost,
            x.unitCost === null ? null : x.unitCost * 30,
            x.unallocated / scale,
          ]),
        );
      case 'profit':
        return csv(
          which,
          [
            tr('القطيع'),
            tr('مبيعات بيض القطيع'),
            tr('تكلفة المبيعات'),
            tr('السماد'),
            tr('التلف'),
            tr('الإدارة'),
            tr('بيع القطيع'),
            tr('تكلفة الاستبعاد'),
            tr('غير موزع'),
            tr('مبيعات الأصناف'),
            tr('تكلفة مبيعات الأصناف'),
            tr('النتيجة'),
          ],
          [
            ...rows.map((x) => [
              x.flock,
              x.sales / scale,
              x.cogs / scale,
              x.manure / scale,
              x.loss / scale,
              x.admin / scale,
              x.disposalSales / scale,
              x.disposalCost / scale,
              x.unallocated / scale,
              '',
              '',
              x.result / scale,
            ]),
            ...(!model.flockFilter
              ? [
                  [
                    tr('إيرادات وخسائر مشتركة'),
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    r.itemSales / scale,
                    r.itemCogs / scale,
                    (r.farmIncome - r.farmExpense) / scale,
                  ],
                  [tr('المزرعة كاملة'), '', '', '', '', '', '', '', '', '', '', r.result / scale],
                ]
              : []),
          ],
        );
      case 'stock':
        return csv(
          which,
          [
            tr('القطيع'),
            tr('أول المدة'),
            tr('إنتاج صالح'),
            tr('مباع'),
            tr('تالف'),
            tr('آخر المدة'),
            tr('قيمة أول المدة'),
            tr('تكلفة المباع'),
            tr('قيمة التلف'),
            tr('قيمة آخر المدة'),
          ],
          rows.map((x) => [
            x.flock,
            x.openingQty,
            x.produced,
            x.sold,
            x.waste,
            x.closingQty,
            x.openingValue / scale,
            x.cogs / scale,
            x.loss / scale,
            x.closingValue / scale,
          ]),
        );
      case 'trial':
        return csv(
          which,
          [tr('الحساب'), tr('الاسم'), tr('مدين'), tr('دائن')],
          [
            ...model.state.trial
              .filter((x) => x.debit || x.credit)
              .map((x) => [x.account, x.name, x.debit / scale, x.credit / scale]),
            ['', tr('الإجمالي'), model.state.trialTotal / scale, model.state.trialTotal / scale],
          ],
        );
      case 'journal':
        return csv(
          which,
          [
            tr('التاريخ'),
            tr('المرجع'),
            tr('البيان'),
            tr('القطيع'),
            tr('الحساب'),
            tr('الاسم'),
            tr('مدين'),
            tr('دائن'),
          ],
          (model.ledgerAccount ? model.state.journal : periodRows(model.state.journal)).flatMap((j) =>
            j.lines
              .filter((l) => !model.ledgerAccount || l.account === model.ledgerAccount)
              .map((l) => [
                j.date,
                j.ref,
                j.desc,
                j.flock,
                l.account,
                model.state.accounts[l.account][0],
                l.debit / scale,
                l.credit / scale,
              ]),
          ),
        );
      case 'balance':
        return csv(
          which,
          [tr('الحساب'), tr('القيمة')],
          [
            ...model.state.trial
              .filter((x) => ['asset', 'liability', 'equity'].includes(x.group) && (x.debit || x.credit))
              .map((x) => [x.name, (x.group === 'asset' ? x.debit - x.credit : x.credit - x.debit) / scale]),
            [tr('النتيجة المتراكمة'), model.state.earnings / scale],
            [tr('الأصول'), model.state.netAssets / scale],
            [tr('الالتزامات والحقوق'), (model.state.liabilities + model.state.equity) / scale],
          ],
        );
      case 'records': return ui.audit.exportRecords(which);

      case 'close':
        return csv(
          which,
          [tr('الشهر'), tr('القطيع'), tr('التنبيه'), tr('التواريخ')],
          model.state.warnings.map((w) => [
            w.month,
            w.flock,
            w.message,
            (w.dates ?? []).join(model.language === 'ar' ? '، ' : ', '),
          ]),
        );
    }
  }

  return { exportData };
}
