import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
export function createAssets(ui) {
  const { model } = ui;
  const { tr, locale } = ui.i18n;
  const { barnName, refText, btn, header, eventBtn, metrics, panel, empty, table, pill, list } = ui.widgets;
  const { F, endMonth, today, I, E, SR, monthName, M, N } = ui.format;
  const { finance } = ui.permissions;
  const { dialog } = ui.fields;

  const assetCategories = () => ({
    building: tr('حظيرة / مبنى'),
    land: tr('أرض'),
    equipment: tr('معدات'),
    vehicle: tr('سيارة'),
    other: tr('أصل ثابت آخر'),
  });
  const assetScopes = () => ({
    single: tr('حظيرة واحدة'),
    multiple: tr('عدة حظائر'),
    farm: tr('المزرعة بالكامل'),
  });
  // A house removed during the month keeps its share up to the effective date.
  const allAssetShares = (asset) => asset.allocations.concat(asset.priorAllocations ?? []);
  const assetPeriod = (asset) => allAssetShares(asset).reduce((sum, row) => sum + row.periodDepreciation, 0);
  const sharePercent = (weight, total) =>
    (weight / total).toLocaleString(locale(), { style: 'percent', maximumFractionDigits: 2 });
  function allocationLabel(asset) {
    if (asset.allocationScope === 'single') return barnName(asset.barn);
    return assetScopes()[asset.allocationScope] + ' · ' + F(asset.allocations.length);
  }
  function assets() {
    const rows = model.state.assets ?? [];
    const active = rows.filter(a=>!a.disposed);
    const editable = finance() && !(model.state.closedThrough >= endMonth(model.month)) &&
      (model.mode === 'demo' || model.month <= today().slice(0, 7));
    const byHouse = new Map();
    for (const asset of rows) {
      for (const { barn, periodDepreciation } of allAssetShares(asset))
        byHouse.set(barn, (byHouse.get(barn) ?? 0) + periodDepreciation);
    }
    const houses = model.state.barns.map(({ code, name }) => `
      <article class="asset-house">
        <div class="asset-house-title">
          <span class="metric-icon">${I('barn')}</span>
          <div><bdi>${E(name)}</bdi><br>${refText(code)}</div>
          ${ui.recordDialogs.editTextButton('barn', code)}
        </div>
        <div class="asset-house-cost"><span>${tr('إهلاك الشهر')}</span><strong>${SR(byHouse.get(code) ?? 0)}</strong></div>
        ${btn(tr('تسجيل قيمة الحظيرة'), 'barn-asset', code, 'small ghost', 'plus')}
      </article>`).join('');
    return (
      header(
        tr('الحظائر والأصول'),
        tr('أضف الحظائر وسجّل المباني والأراضي والمعدات والسيارات والأصول الأخرى.'),
        btn(tr('إضافة حظيرة'), 'master', 'barn', '', 'plus') +
          eventBtn('asset', tr('أصل جديد'), 'primary'),
      ) +
      metrics([
        [tr('إجمالي تكلفة الأصول'), F(active.reduce((s, a) => s + a.cost, 0) / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'barn'],
        [tr('مجمع الإهلاك'), F(active.reduce((s, a) => s + a.accumulated, 0) / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'calculator'],
        [tr('صافي قيمة الأصول'), F(active.reduce((s, a) => s + a.cost - a.accumulated, 0) / moneyScale(model.state), currencyPrecision(model.state)), tr('ريال'), 'wallet'],
        [tr('إهلاك الشهر'), F(rows.reduce((s, a) => s + assetPeriod(a), 0) / moneyScale(model.state), currencyPrecision(model.state)), monthName(model.month), 'calendar'],
      ]) +
      panel(
        tr('الحظائر') + ' · ' + F(model.state.barns.length),
        tr('تعريف الحظيرة يتيح ربط القطعان بها. سجّل قيمتها مرة واحدة ضمن الأصول عند الحاجة.'),
        `<div class="asset-houses">${houses || empty(tr('لا توجد تعريفات'), tr('أضف الحظيرة أولًا.'))}</div>`,
      ) +
      panel(
        tr('سجل الأصول'),
        tr('أصول تحت التنفيذ') + ' · ' + F(active.filter((a) => !a.ready).length) + ' · ' + tr('الإهلاك بحسب تاريخ الجاهزية والأيام الفعلية للعمر'),
        `<div class="asset-register">${!editable && rows.length ? `<p class="callout">${tr('اختر شهرًا مفتوحًا لتعديل الأصول.')}</p>` : ''}${table(
          [
            tr('الأصل'),
            tr('التخصيص'),
            tr('التكلفة'),
            tr('إهلاك الشهر'),
            tr('مجمع الإهلاك'),
            tr('القيمة الصافية'),
            tr('الجاهزية'),
          ],
          rows.map((a) => [
            `<bdi>${E(a.name)}</bdi><br>${refText(a.code)} · ${E(assetCategories()[a.category])}<br>` +
             (a.disposed ? pill(tr('مستبعد'))+' '+refText(a.disposed.date)+' '+btn(a.disposed.ref,'detail',a.disposed.ref,'small ghost') :
             `<button type="button" class="btn small ghost" data-action="edit-asset" data-value="${E(a.code)}" ${editable ? '' : 'disabled'}>
               ${I('edit')}${tr('تعديل أصل')}<span class="screen-reader-only"> ${E(a.code)}</span>
             </button>`),
            `<div>${E(allocationLabel(a))}</div>${btn(tr('تفاصيل التوزيع'), 'asset-allocation', a.code, 'small ghost', 'chart')}`,
            M(a.disposed?0:a.cost),
            M(assetPeriod(a)),
            M(a.disposed?0:a.accumulated),
            M(a.disposed?0:a.cost - a.accumulated),
            a.ready ? refText(a.ready) : pill(tr('تحت التنفيذ'), 'open'),
          ]),
          { empty: tr('لا توجد أصول مسجّلة'), hint: tr('اختر «أصل جديد» للشراء أو الإنشاء، أو «أصل افتتاحي» لأصل تملكه عند بداية السجلات.') },
        )}</div>`,
        eventBtn('open_asset', tr('أصل افتتاحي')) +
          eventBtn('asset_add', tr('تكلفة إنشاء')) +
          eventBtn('asset_ready', tr('اعتماد الجاهزية')),
      )
    );
  }
  function assetAllocationDialog(code) {
    const asset = model.state.assets.find((row) => row.code === code);
    if (!asset || !finance()) return;
    const total = asset.allocations.reduce((sum, row) => sum + row.weight, 0);
    const edits = model.state.events.filter((e) => e.type === 'asset_edit' && e.asset === code).reverse();
    dialog(
      tr('تفاصيل التوزيع') + ' · ' + asset.name,
      [asset.code, assetCategories()[asset.category], assetScopes()[asset.allocationScope], monthName(model.month)].join(' · '),
      '<div class="allocation-details">' + table(
        [tr('الحظيرة'), tr('النسبة'), tr('إهلاك الشهر'), tr('منذ بدء التسجيل')],
        allAssetShares(asset).map((row) => [
          E(barnName(row.barn)) + '<br>' + refText(row.barn),
          row.weight ? E(sharePercent(row.weight, total)) : pill(tr('تخصيص سابق')),
          M(row.periodDepreciation),
          M(row.accumulated),
        ]),
        { compact: true, total: [tr('الإجمالي'), E(sharePercent(1, 1)), M(assetPeriod(asset)), M(asset.accumulated - asset.openingAccumulated)] },
      ) + '</div>' +
      list([
        [tr('العمر (شهر)'), N(asset.lifeMonths)],
        [tr('القيمة المتبقية'), SR(asset.residual)],
        [tr('مجمع الإهلاك حتى الافتتاح'), SR(asset.openingAccumulated)],
        ...(asset.disposed ? [
          [tr('تاريخ استبعاد الأصل'), refText(asset.disposed.date)],
          [tr('مرجع استبعاد الأصل'), btn(asset.disposed.ref,'detail',asset.disposed.ref,'small ghost')],
          [tr('التكلفة المستبعدة'), SR(asset.cost)],
          [tr('مجمع الإهلاك المستبعد'), SR(asset.accumulated)],
          [tr('صافي القيمة عند الاستبعاد'), SR(asset.cost-asset.accumulated)],
          [tr('الحساب'), refText(asset.disposed.lossAccount)],
        ] : []),
        [tr('مجمع الإهلاك'), SR(asset.disposed?0:asset.accumulated)],
        [tr('القيمة الصافية'), SR(asset.disposed?0:asset.cost - asset.accumulated)],
      ]) +
      `<p class="callout">${asset.category === 'land'
        ? tr('لا تخضع الأرض للإهلاك.')
        : tr('تُحمّل حصة كل حظيرة على قطيعها بحسب أيام التربية والإنتاج. تُسجّل حصة أيام الخلو ضمن الإهلاك غير الموزع.')}</p>` +
      (edits.length ? `<h3>${tr('سجل تعديلات الأصل')}</h3>` + table(
        [tr('تاريخ السريان'), tr('التخصيص'), tr('المرجع')],
        edits.map((edit) => [
          refText(edit.date),
          E(edit.barn ? barnName(edit.barn) : assetScopes()[edit.allocationScope] ?? '—'),
          btn(edit.ref, 'detail', edit.ref, 'small ghost'),
        ]),
        { compact: true },
      ) : ''),
    );
  }

  return { render: assets, sharePercent, assetCategories, assetScopes, assetPeriod, assetAllocationDialog };
}
