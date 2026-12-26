export function createDaily(ui) {
  const { model } = ui;
  const {
    periodRows, header, eventBtn, metrics, panel, table, refText, stockUnits, pill,
    btn, csv,
  } = ui.widgets;
  const { tr } = ui.i18n;
  const { F, N, Q } = ui.format;
  const { alerts } = ui.dashboard;

  function dailyFeed() {
    const feeds = periodRows(model.state.materialMoves).filter(
      (x) => x.type === 'consume' && model.state.items.find((i) => i.code === x.item)?.group === 'feed',
    );
    const feedBy = {};
    for (const x of feeds) feedBy[x.date + '|' + x.flock] = (feedBy[x.date + '|' + x.flock] ?? 0) - x.qty;
    return feedBy;
  }
  function daily() {
    const rows = periodRows(model.state.dailyRecords);
    const entries = new Map(model.state.events.filter((e) => e.type === 'daily').map((e) => [e.ref, e]));
    const feedBy = dailyFeed();
    const r = model.state.report;
    return (
      header(
        tr('يومية الإنتاج'),
        tr('سجّل البيض كما جُمع، وسجّل العلف كما استُهلك. لا خصم تلقائي بينهما.'),
        eventBtn('daily', tr('إضافة يومية'), 'primary') +
          eventBtn('consume', tr('تسجيل استهلاك العلف')) +
          eventBtn('egg_waste', tr('تلف بيض مخزن')),
      ) +
      metrics([
        [tr('البيض المجمع'), F(r.flocks.reduce((s, x) => s + x.collected, 0)), tr('بيضة'), 'egg'],
        [tr('البيض المرفوض'), F(r.flocks.reduce((s, x) => s + x.rejected, 0)), tr('بيضة قبل المخزون'), 'alert'],
        [tr('البيض الصالح'), F(r.produced), tr('بيضة للمخزون'), 'stock'],
        [tr('العلف المستهلك'), F(r.flocks.reduce((s, x) => s + x.feedQty, 0) / 1000, 3), tr('كجم'), 'box'],
      ]) +
      panel(
        tr('السجل اليومي'),
        tr('سجل واحد لكل قطيع في اليوم. يُسجل النفوق خلال اليوم، ويظهر النقص في بداية اليوم التالي.'),
        table(
          [
            tr('التاريخ'),
            tr('القطيع'),
            tr('طيور البداية'),
            tr('البيض المجمع'),
            tr('المرفوض'),
            tr('الصالح'),
            tr('النفوق'),
            tr('علف (كجم)'),
            tr('التالف المخزن'),
            tr('طيور النهاية'),
          ],
          rows
            .slice()
            .reverse()
            .map((x) => [
              refText(x.date),
              refText(x.flock),
              N(x.birds),
              N(x.collected) + (entries.get(x.ref)?.eggUom ?
                `<br><small>${stockUnits.amount(entries.get(x.ref).collected, entries.get(x.ref).eggUom)}</small>` : ''),
              N(x.rejected),
              N(x.good),
              N(x.dead),
              feedBy[x.date + '|' + x.flock] === undefined
                ? pill(tr('غير مسجل'), 'open')
                : Q(feedBy[x.date + '|' + x.flock]),
              N(x.waste),
              N(x.endBirds),
            ]),
        ),
        btn(tr('تصدير اليومية'), 'export', 'daily', 'small', 'download'),
      ) +
      panel(
        tr('تنبيهات اكتمال التسجيل'),
        tr('عدم كفاية العلف لا يمنع حفظ البيض، لكنه يستدعي مراجعة حركة العلف قبل الإقفال.'),
        alerts(),
      )
    );
  }
  function dailyPreview() {
    const f = document.getElementById('event-form'),
      x = document.getElementById('daily-preview');
    if (!f || !x) return;
    const v = Object.fromEntries(new FormData(f)),
      c = v.eggPack ? Number(v.collected) * Number(v.eggPack) : NaN,
      r = Number(v.rejected);
    x.innerHTML = `<div class="mini"><span class="caption">${tr('البيض الصالح')}</span><strong>${v.collected !== '' && c >= r ? N(c - r) : '—'}</strong><span class="caption">${tr('بيضة للمخزون')}</span></div>`;
  }
  function exportDaily(which) {
    const feed = dailyFeed();
    const entries = new Map(model.state.events.filter((e) => e.type === 'daily').map((e) => [e.ref, e]));
    return csv(
      which,
      [
        tr('التاريخ'),
        tr('القطيع'),
        tr('بداية الطيور'),
        tr('البيض المجمع'),
        tr('المرفوض'),
        tr('الصالح'),
        tr('النفوق'),
        tr('تالف المخزون'),
        tr('نهاية الطيور'),
        tr('علف (كجم)'),
        tr('الكمية المدخلة'), tr('وحدة القياس'), tr('عدد البيض في الوحدة'),
      ],
      periodRows(model.state.dailyRecords).map((x) => [
        x.date,
        x.flock,
        x.birds,
        x.collected,
        x.rejected,
        x.good,
        x.dead,
        x.waste,
        x.endBirds,
        feed[x.date + '|' + x.flock] === undefined ? '' : feed[x.date + '|' + x.flock] / 1000,
        entries.get(x.ref)?.collected ?? x.collected,
        entries.get(x.ref)?.eggUom || stockUnits.packName(entries.get(x.ref)?.eggPack || '1'),
        entries.get(x.ref)?.eggPack || '1',
      ]),
    );
  }

  return { dailyPreview, render: daily, exportDaily };
}
