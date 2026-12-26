export function createFlocks(ui) {
  const { model } = ui;
  const { finance } = ui.permissions;
  const { eventBtn, header, panel, table, refText, barnName, pill, list, empty } = ui.widgets;
  const { tr } = ui.i18n;
  const { E, N, M, SR } = ui.format;

  function flocks() {
    const rows = model.state.flocks;
    const tools = finance()
      ? eventBtn('flock', tr('استلام قطيع'), 'primary') +
        eventBtn('open_flock', tr('قطيع افتتاحي')) +
        eventBtn('ready', tr('بدء الإنتاج')) +
        eventBtn('mortality', tr('نفوق تربية')) +
        eventBtn('dispose', tr('استبعاد القطيع'))
      : eventBtn('mortality', tr('نفوق تربية'), 'primary');
    return (
      header(tr('إدارة القطعان'), tr('رقم مستقل لكل دورة؛ النفوق يُخصم بعد بداية اليوم'), tools) +
      panel(
        tr('القطعان حسب التاريخ'),
        tr('عند تشغيل دورة جديدة في الحظيرة يجب إنهاء السابقة'),
        table(
          [
            tr('القطيع'),
            tr('الحظيرة'),
            tr('تاريخ الاستقبال'),
            tr('العدد الأول'),
            tr('المتبقي'),
            tr('المرحلة'),
            ...(finance() ? [tr('التكلفة الصافية')] : []),
          ],
          rows.map((f) => [
            refText(f.code),
            E(barnName(f.barn)),
            refText(f.start),
            N(f.initialCount),
            N(f.count),
            f.disposed
              ? pill(tr('مستبعد'), 'neutral')
              : f.ready
                ? pill(tr('منتج'), 'closed')
                : pill(tr('تربية'), 'open'),
            ...(finance() ? [M(f.ready ? f.gross - f.loaded : f.rear)] : []),
          ]),
        ),
      ) +
      (finance()
        ? panel(
            tr('تكلفة تجهيز القطعان'),
            tr('تظهر مكونات التهيئة من الحركات والمصروفات والإهلاك'),
            rows.length
              ? rows
                  .map((f) => {
                    const r = model.state.report.flocks.find((x) => x.flock === f.code);
                    return `<div class="callout"><div class="rowline"><strong>${E(f.code)} · ${E(barnName(f.barn))}</strong>${pill(f.disposed ? tr('مستبعد') : f.ready ? tr('جاهز') : tr('تحت التربية'))}</div>${
                      r
                        ? list([
                            ...Object.entries(r.rearingParts ?? {})
                              .filter(([, v]) => v)
                              .map(([k, v]) => [model.COST[k] ?? k, M(v)]),
                            [tr('إجمالي التهيئة'), SR(r.rearingCost)],
                            [tr('عدد الجاهزية'), N(r.readyCount)],
                            [tr('تكلفة الطائر الجاهز'), r.readyCount ? M(r.rearingCost / r.readyCount) : '—'],
                          ])
                        : ''
                    }</div>`;
                  })
                  .join('')
              : empty(),
          )
        : '')
    );
  }

  return { render: flocks };
}
