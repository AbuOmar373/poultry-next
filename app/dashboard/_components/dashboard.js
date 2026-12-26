import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
export function createDashboard(ui) {
  const { model } = ui;
  const { endMonth, I, E, monthName, F, N, M, SR } = ui.format;
  const { tr } = ui.i18n;
  const {
    refText, btn, eventBtn, panel, resultClass, header, pill, currentStatus, demoNote,
    metrics, trend, costBars, table, barnName, list,
  } = ui.widgets;
  const { finance } = ui.permissions;

  function alerts(onlyCurrent = true) {
    const ws = model.state.warnings.filter((w) =>
      onlyCurrent ? w.month === model.month : !model.state.closedThrough || endMonth(w.month) > model.state.closedThrough,
    );
    if (!ws.length)
      return `<div class="callout">${I('check')} ${tr('لا توجد تنبيهات آلية على اكتمال اليومية والعلف في {period}. يظل الجرد ومراجعة المستندات مطلوبين.', { period: onlyCurrent ? tr('الشهر المحدد') : tr('الفترات غير المقفلة') })}</div>`;
    return (
      ws
        .slice(0, 20)
        .map(
          (w) =>
            `<div class="callout warning"><strong>${E(w.flock)} · ${E(monthName(w.month))}</strong><p>${E(w.message)}${
              w.dates
                ? ` — ${E(
                    w.dates
                      .slice(0, 6)
                      .map((x) => x.slice(8))
                      .join(model.language === 'ar' ? '، ' : ', '),
                  )}${w.dates.length > 6 ? '…' : ''}`
                : ''
            }</p></div>`,
        )
        .join('') + (ws.length > 20 ? `<p class="caption">${ws.length - 20} ${tr('تنبيهات إضافية.')}</p>` : '')
    );
  }
  function gettingStarted() {
    const house = model.state.barns.find((item) => item.code === 'H01');
    const setup = `<div class="farm-start">
      <section>
        <span class="metric-icon">${I('settings')}</span>
        <h3>${tr('حدد تاريخ البداية')}</h3>
        <p>${refText(model.state.start)} · ${tr('إن كنت تبدأ من منتصف الدورة، اختر تاريخ الأرصدة الافتتاحية.')}</p>
        ${btn(tr('فتح الإعدادات'), 'nav', 'settings', 'small')}
      </section>
      <section>
        <span class="metric-icon">${I('barn')}</span>
        <h3>${tr('عرّف الحظائر والأصناف')}</h3>
        <p>${house ? tr('الحظيرة H01 جاهزة. يمكنك تغيير اسمها وإضافة حظائر أخرى.') : tr('رمز مستقل لكل حظيرة ولكل صنف.')}</p>
        ${house ? ui.recordDialogs.editTextButton('barn', house.code) : btn(tr('إضافة حظيرة'), 'master', 'barn', 'small', 'plus')}
      </section>
      <section>
        <span class="metric-icon">${I('bird')}</span>
        <h3>${tr('سجّل قطيعك الأول')}</h3>
        <p>${tr('الرمز F01 اقتراح قابل للتعديل. يظهر القطيع في السجلات بعد إدخال بياناته وحفظها.')}</p>
        <div class="actions">${
          model.state.barns.length
            ? eventBtn('flock', tr('استلام قطيع'), 'small primary') +
              eventBtn('open_flock', tr('قطيع افتتاحي'), 'small')
            : tr('أضف الحظيرة أولًا.')
        }</div>
      </section>
    </div>`;
    return panel(tr('ابدأ إعداد مزرعتك'), tr('لا توجد حركات فعلية بعد.'), setup);
  }
  function dashboard() {
    const r = model.state.report,
      rows = r.flocks;
    const unit = finance() && r.produced ? r.productionCost / r.produced / moneyScale(model.state) : null;
    const k = [
      [tr('الطيور في نهاية الشهر'), F(r.birds), tr('طائر'), 'bird'],
      [tr('الإنتاج الصالح'), F(r.produced), tr('بيضة خلال الشهر'), 'egg'],
    ];
    if (finance())
      k.push(
        [tr('تكلفة البيضة'), F(unit, 4), tr('ريال / متوسط الإنتاج'), 'calculator'],
        [tr('تكلفة الطبق'), F(unit === null ? null : unit * 30, currencyPrecision(model.state)), tr('ريال / 30 بيضة'), 'box'],
        [tr('مبيعات بيض القطيع'), F(r.sales / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال · دون السماد'), 'sale'],
        ...(r.itemSales || r.itemCogs ? [
          [tr('مبيعات الأصناف'), F(r.itemSales / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'box'],
          [tr('مجمل ربح الأصناف'), F((r.itemSales - r.itemCogs) / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'chart'],
        ] : []),
        [tr('نتيجة التشغيل'), F(r.result / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال · على أساس التكلفة'), 'chart', resultClass(r.result)],
        [tr('مخزون بيض القطيع'), F(r.eggQty), tr('بيضة متبقية'), 'stock'],
        [tr('النقدية'), F(r.cash / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال · رصيد المزرعة'), 'wallet'],
      );
    else
      k.push(
        [tr('مخزون بيض القطيع'), F(r.eggQty), tr('بيضة متبقية'), 'stock'],
        [tr('أيام الإنتاج المسجلة'), F(rows.reduce((s, r) => s + r.daysRecorded, 0)), tr('سجلات يومية'), 'daily'],
      );
    const first = model.mode === 'live' && !model.state.events.length && finance();
    return (
      header(
        tr('لوحة متابعة المزرعة'),
        `${monthName(model.month)} ${tr('· مؤشرات الفترة المختارة')}`,
        first
          ? pill(tr('رمز المزرعة') + ' · ' + model.user.tenant)
          : currentStatus() + eventBtn('daily', tr('تسجيل اليوم'), 'primary', 'plus'),
      ) +
      (first ? gettingStarted() : demoNote()) +
      metrics(k) +
      `<div class="grid-wide">${panel(tr('اتجاه إنتاج البيض'), tr('الإنتاج الصالح بحسب اليوم'), trend(), btn(tr('سجل الإنتاج'), 'nav', 'daily', 'small', 'arrow'))}${finance() ? panel(tr('ممّ تتكون تكلفة البيض؟'), tr('تكاليف جميع القطعان خلال الشهر'), costBars(rows)) : panel(tr('مراجعة التسجيل'), tr('تنبيهات الفترة'), alerts())}</div>` +
      panel(
        tr('القطعان ومؤشرات الأداء'),
        tr('عدد نهاية الشهر وإنتاج الفترة لكل قطيع'),
        table(
          [
            tr('القطيع'),
            tr('الحظيرة'),
            tr('الطيور'),
            tr('صالح منتج'),
            tr('إنتاج مجمع %'),
            tr('علف جرام/طائر/يوم'),
            ...(finance() ? [tr('تكلفة الطبق'), tr('النتيجة')] : []),
          ],
          rows.map((x) => [
            refText(x.flock),
            E(barnName(x.barn)),
            N(x.birds),
            N(x.produced),
            x.layingRate == null ? '—' : N(x.layingRate, 2) + '%',
            N(x.feedPerBird, 2),
            ...(finance()
              ? [
                  x.unitCost == null ? '—' : M(x.unitCost * 3000),
                  `<span class="${resultClass(x.result)}">${M(x.result)}</span>`,
                ]
              : []),
          ]),
        ),
        btn(tr('كل القطعان'), 'nav', 'flocks', 'small', 'arrow'),
      ) +
      (finance()
        ? panel(
            tr('الأرصدة والتنبيهات'),
            tr('أرصدة المزرعة كاملة'),
            `<div class="grid2" style="margin:0"><div>${list([
              [tr('العملاء'), SR(r.receivables)],
              [tr('الموردون والأجور'), SR(r.payables)],
              [tr('مخزون المواد'), SR(r.stockValue)],
              [tr('قيمة البيض المتبقي'), SR(r.eggValue)],
            ])}</div><div>${alerts()}</div></div>`,
          )
        : '')
    );
  }

  return { render: dashboard, alerts };
}
