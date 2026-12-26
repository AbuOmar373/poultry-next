export function createReportExport(ui) {
  const { model } = ui;
  const { selectedRows, csv, periodRows } = ui.widgets;
  const { exportDaily } = ui.daily;
  const { exportSales } = ui.sales;
  const { exportInventory, exportMoves } = ui.inventory;
  const { tr } = ui.i18n;

  function exportData(which) {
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
              (k) => x.costs[k] / 100,
            ),
            x.productionCost / 100,
            x.produced,
            x.unitCost,
            x.unitCost === null ? null : x.unitCost * 30,
            x.unallocated / 100,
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
              x.sales / 100,
              x.cogs / 100,
              x.manure / 100,
              x.loss / 100,
              x.admin / 100,
              x.disposalSales / 100,
              x.disposalCost / 100,
              x.unallocated / 100,
              '',
              '',
              x.result / 100,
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
                    r.itemSales / 100,
                    r.itemCogs / 100,
                    (r.farmIncome - r.farmExpense) / 100,
                  ],
                  [tr('المزرعة كاملة'), '', '', '', '', '', '', '', '', '', '', r.result / 100],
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
            x.openingValue / 100,
            x.cogs / 100,
            x.loss / 100,
            x.closingValue / 100,
          ]),
        );
      case 'trial':
        return csv(
          which,
          [tr('الحساب'), tr('الاسم'), tr('مدين'), tr('دائن')],
          [
            ...model.state.trial
              .filter((x) => x.debit || x.credit)
              .map((x) => [x.account, x.name, x.debit / 100, x.credit / 100]),
            ['', tr('الإجمالي'), model.state.trialTotal / 100, model.state.trialTotal / 100],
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
                l.debit / 100,
                l.credit / 100,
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
              .map((x) => [x.name, (x.group === 'asset' ? x.debit - x.credit : x.credit - x.debit) / 100]),
            [tr('النتيجة المتراكمة'), model.state.earnings / 100],
            [tr('الأصول'), model.state.netAssets / 100],
            [tr('الالتزامات والحقوق'), (model.state.liabilities + model.state.equity) / 100],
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
