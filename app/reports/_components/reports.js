import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
import { renderCostCards } from './cost-card.js';
import { valuationCaption } from '../../inventory/_components/stock-fields.js';
export function createReports(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;
  const { E, M, N, monthName, SR, Q, I } = ui.format;
  const {
    btn, header, currentStatus, selectedRows, panel, table, refText, list, resultClass,
    stockUnits, periodRows,
  } = ui.widgets;
  const { reportURL } = ui.routing;

  function reports() {
    const tabs = [
      ['cost', tr('تكلفة القطيع والبيض')],
      ['profit', tr('نتيجة التشغيل')],
      ['stock', tr('المخزون')],
      ['trial', tr('ميزان المراجعة')],
      ['journal', tr('القيود والأستاذ')],
      ['balance', tr('المركز المالي')],
      ['close', tr('إقفال الشهر')],
    ];
    const tools = `<label class="caption" for="flockFilter">${tr('القطيع')}</label><select id="flockFilter" class="select-top"><option value="">${tr('جميع القطعان')}</option>${model.state.report.flocks.map((r) => `<option value="${E(r.flock)}" ${model.flockFilter === r.flock ? 'selected' : ''}>${E(r.flock)}</option>`).join('')}</select>${btn(tr('تصدير التقرير'), 'export', model.reportTab, '', 'download')}`;
    const body = {
      cost: costReport,
      profit: profitReport,
      stock: stockReport,
      trial: trialReport,
      journal: journalReport,
      balance: balanceReport,
      close: ui.monthly.closeReport,
    }[model.reportTab]();
    return (
      header(
        tr('التقارير والتكلفة الشهرية'),
        tr('التقارير المالية للمزرعة كاملة؛ يمكن اختيار القطيع في تقارير التكلفة والبيض.'),
        currentStatus() + (model.reportTab === 'close' ? '' : tools),
      ) +
      `<nav class="tabs" aria-label="${tr('التقارير والإقفال')}">${tabs.map(([id, l]) => `<a href="${E(reportURL(id))}" class="${model.reportTab === id ? 'active' : ''}" data-action="report-tab" data-value="${id}" ${model.reportTab === id ? 'aria-current="page"' : ''}>${E(l)}</a>`).join('')}</nav>` +
      body
    );
  }
  function costReport() {
    const rows = selectedRows();
    return (
      renderCostCards(ui) +
      (rows.length > 1 ? panel(
        tr('تفصيل تكلفة الإنتاج'),
        tr('التكلفة الفعلية، وليست وصفة علف معيارية'),
        table(
          [tr('البند'), ...rows.map((r) => r.flock), tr('الإجمالي')],
          Object.entries(model.COST)
            .filter(([k]) => !['chicks', 'opening'].includes(k))
            .map(([k, l]) => [
              E(l),
              ...rows.map((r) => M(r.costs[k] ?? 0)),
              M(rows.reduce((s, r) => s + (r.costs[k] ?? 0), 0)),
            ]),
          {
            total: [
              tr('الإجمالي'),
              ...rows.map((r) => M(r.productionCost)),
              M(rows.reduce((s, r) => s + r.productionCost, 0)),
            ],
          },
        ),
      ) +
      panel(
        tr('تكلفة الوحدة لكل قطيع'),
        tr('لا تقرب تكلفة البيضة قبل حساب تكلفة الطبق؛ إذا لم يوجد إنتاج صالح تظهر التكلفة غير الموزعة'),
        table(
          [tr('القطيع'), tr('البيض الصالح'), tr('التكلفة'), tr('تكلفة البيضة'), tr('طبق 30 بيضة'), tr('غير موزع')],
          rows.map((r) => [
            refText(r.flock),
            N(r.produced),
            M(r.productionCost),
            r.unitCost == null ? tr('غير منطبقة') : N(r.unitCost, 8),
            r.unitCost == null ? tr('غير منطبقة') : N(r.unitCost * 30, currencyPrecision(model.state)),
            M(r.unallocated),
          ]),
        ),
      ) : '') +
      panel(
        tr('تكلفة القطيع قبل الإنتاج'),
        tr('التكلفة المجمعة حتى الجاهزية أو نهاية الفترة'),
        table(
          [
            tr('القطيع'),
            tr('إجمالي التهيئة'),
            tr('عدد الجاهزية'),
            tr('تكلفة الطائر الجاهز'),
            tr('رصيد القطيع الصافي'),
          ],
          rows.map((r) => [
            refText(r.flock),
            M(r.rearingCost),
            N(r.readyCount),
            r.readyCount ? M(r.rearingCost / r.readyCount) : '—',
            M(r.flockNet),
          ]),
        ),
      ) +
      panel(
        tr('حركة تكلفة الإنتاج عبر الأشهر'),
        tr('التاريخ حتى الشهر المختار'),
        table(
          [tr('الشهر'), tr('الإنتاج الصالح'), tr('التكلفة'), tr('تكلفة البيضة'), tr('النتيجة')],
          model.state.history
            .filter((h) => h.flocks.some((r) => !model.flockFilter || r.flock === model.flockFilter))
            .map((h) => {
              const rr = h.flocks.filter((r) => !model.flockFilter || r.flock === model.flockFilter);
              const c = rr.reduce((s, r) => s + r.productionCost, 0),
                n = rr.reduce((s, r) => s + r.produced, 0);
              return [
                E(monthName(h.month)),
                N(n),
                M(c),
                n ? N(c / n / moneyScale(model.state), 4) : tr('غير منطبقة'),
                M(rr.reduce((s, r) => s + r.result, 0)),
              ];
            }),
        ),
      )
    );
  }
  function profitReport() {
    const r = model.state.report,
      rows = selectedRows(),
      sumKey = (k) => rows.reduce((s, x) => s + (x[k] ?? 0), 0),
      revenue = sumKey('sales'),
      cogs = sumKey('cogs'),
      gross = revenue - cogs,
      result = sumKey('result') + (model.flockFilter ? 0 : r.farmIncome - r.farmExpense);
    return (
      panel(
        model.flockFilter ? tr('نتيجة القطيع') + ' ' + model.flockFilter : tr('نتيجة التشغيل للمزرعة'),
        tr('قبل التمويل والضرائب — على أساس التكلفة الإدارية'),
        list([
          [tr('مبيعات بيض القطيع'), M(revenue)],
          [tr('ناقص: تكلفة المبيعات'), M(-cogs)],
          [tr('مجمل ربح البيض'), M(gross)],
          [tr('إيراد السماد'), M(sumKey('manure'))],
          [tr('ناقص: تلف البيض'), M(-sumKey('loss'))],
          [tr('ناقص: الإدارة والتوزيع'), M(-sumKey('admin'))],
          [tr('إيراد استبعاد القطيع'), M(sumKey('disposalSales'))],
          [tr('ناقص: رصيد القطيع المستبعد'), M(-sumKey('disposalCost'))],
          [tr('ناقص: إنتاج غير موزع'), M(-sumKey('unallocated'))],
          ...(!model.flockFilter
            ? [
                [tr('مبيعات الأصناف'), M(r.itemSales)],
                [tr('تكلفة مبيعات الأصناف'), M(-r.itemCogs)],
                [tr('مجمل ربح الأصناف'), M(r.itemSales - r.itemCogs)],
                [tr('إيرادات أخرى للمزرعة'), M(r.farmIncome - r.itemSales)],
                [tr('مصروفات أخرى للمزرعة'), M(r.itemCogs - r.farmExpense)],
              ]
            : []),
        ]) +
          `<div class="total-row"><span>${tr('نتيجة التشغيل')}</span><strong class="${resultClass(result)}" style="font-size:23px">${SR(result)}</strong></div>`,
      ) +
      `<div class="callout">${tr('نتيجة القطيع لا تتضمن المصاريف المشتركة غير الموزعة عليه. لا تساوي النتيجة رصيد البنك؛ القبض والسداد مستقلان عن الاستحقاق.')}</div>`
    );
  }
  function stockReport() {
    const rows = selectedRows();
    return (
      panel(
        tr('مطابقة مخزون بيض القطيع'),
        tr('متوسط دوري مرجح للبيض حسب القطيع، مع ترحيل كمية وقيمة أول المدة'),
        table(
          [
            tr('القطيع'),
            tr('أول المدة'),
            tr('الإنتاج'),
            tr('المباع'),
            tr('التالف'),
            tr('آخر المدة'),
            tr('تكلفة المباع'),
            tr('تكلفة التلف'),
            tr('قيمة الباقي'),
          ],
          rows.map((r) => [
            refText(r.flock),
            N(r.openingQty),
            N(r.produced),
            N(r.sold),
            N(r.waste),
            N(r.closingQty),
            M(r.cogs),
            M(r.loss),
            M(r.closingValue),
          ]),
        ),
      ) +
      panel(
        tr('مخزون المواد حتى نهاية الفترة'),
        valuationCaption(model.state, tr) || tr('الأصناف لا تخلط عند حساب المتوسط المتحرك'),
        table(
          [tr('الصنف'), tr('الكمية'), tr('وحدة المخزون'), tr('ما يعادله بالوحدات الأخرى'), tr('القيمة')],
          model.state.inventory.map((i) => [E(i.name), Q(i.qty), E(i.unit), stockUnits.equivalents(i), M(i.value)]),
        ),
        btn(tr('تصدير CSV'), 'export', 'inventory', 'small', 'download'),
      )
    );
  }
  function trialReport() {
    const rows = model.state.trial.filter((x) => x.debit || x.credit);
    return (
      panel(
        tr('ميزان المراجعة (تراكمي)'),
        tr('بعد تسويات التكلفة، وقبل إقفال حسابات الإيرادات والمصروفات السنوية'),
        table(
          [tr('الحساب'), tr('الاسم'), tr('مدين'), tr('دائن')],
          rows.map((x) => [refText(x.account), E(x.name), M(x.debit), M(x.credit)]),
          { total: ['', tr('الإجمالي'), M(model.state.trialTotal), M(model.state.trialTotal)] },
        ),
      ) +
      `<div class="callout">${I('check')} ${tr('مجموع المدين يساوي مجموع الدائن. هذا اختبار اتزان، ويجب أيضًا مطابقة الجرد والذمم والمستندات.')}</div>`
    );
  }
  function journalReport() {
    const entries = model.state.journal;
    const filtered = model.ledgerAccount
      ? entries.filter((j) => j.lines.some((l) => l.account === model.ledgerAccount))
      : periodRows(entries);
    const lines = filtered.flatMap((j) =>
      j.lines
        .filter((l) => !model.ledgerAccount || l.account === model.ledgerAccount)
        .map((l, i) => [
          refText(j.date),
          refText(j.ref),
          E(j.desc),
          E(j.flock || '—'),
          refText(l.account),
          E(model.state.accounts[l.account][0]),
          M(l.debit),
          M(l.credit),
        ]),
    );
    const select = `<select id="ledgerAccount" class="select-top"><option value="">${tr('قيود الشهر')}</option>${Object.entries(
      model.state.accounts,
    )
      .map(([k, v]) => `<option value="${k}" ${model.ledgerAccount === k ? 'selected' : ''}>${k} · ${E(v[0])}</option>`)
      .join('')}</select>`;
    return (
      panel(
        model.ledgerAccount ? tr('دفتر الأستاذ:') + ' ' + model.state.accounts[model.ledgerAccount][0] : tr('دفتر اليومية'),
        tr('تتبع القيد إلى مرجعه؛ قيود تكلفة البيض والتالف والإهلاك تحسب في نهاية الشهر.'),
        table(
          [
            tr('التاريخ'),
            tr('المرجع'),
            tr('البيان'),
            tr('القطيع'),
            tr('الحساب'),
            tr('اسم الحساب'),
            tr('مدين'),
            tr('دائن'),
          ],
          lines,
        ),
        select,
      ) +
      (model.ledgerAccount
        ? panel(
            tr('رصيد الحساب التراكمي'),
            tr('حتى نهاية الشهر'),
            list([
              [tr('صافي الرصيد'), M(model.state.balances[model.ledgerAccount])],
              [
                tr('إجمالي المدين'),
                M(
                  filtered
                    .flatMap((j) => j.lines)
                    .filter((l) => l.account === model.ledgerAccount)
                    .reduce((s, l) => s + l.debit, 0),
                ),
              ],
              [
                tr('إجمالي الدائن'),
                M(
                  filtered
                    .flatMap((j) => j.lines)
                    .filter((l) => l.account === model.ledgerAccount)
                    .reduce((s, l) => s + l.credit, 0),
                ),
              ],
            ]),
          )
        : '')
    );
  }
  function balanceReport() {
    const assets = model.state.trial.filter((x) => x.group === 'asset' && (x.debit || x.credit));
    const others = model.state.trial.filter((x) => ['liability', 'equity'].includes(x.group) && (x.debit || x.credit));
    return `<div class="grid2">${panel(tr('الأصول الإدارية'), tr('صافي القيم الدفترية'), list(assets.map((x) => [x.name, M(x.debit - x.credit)])) + `<div class="total-row"><span>${tr('إجمالي الأصول')}</span><strong>${SR(model.state.netAssets)}</strong></div>`)}${panel(tr('الالتزامات وحقوق المالك'), tr('مع النتيجة التراكمية'), list([...others.map((x) => [x.name, M(x.credit - x.debit)]), [tr('النتائج التراكمية'), M(model.state.earnings)]]) + `<div class="total-row"><span>${tr('إجمالي الالتزامات والحقوق')}</span><strong>${SR(model.state.liabilities + model.state.equity)}</strong></div>`)}</div><div class="callout">${tr('هذا مركز مالي إداري ولا يشمل الزكاة أو الفوترة الإلكترونية أو إعداد الإقرارات الضريبية.')}</div>`;
  }

  return { render: reports };
}
