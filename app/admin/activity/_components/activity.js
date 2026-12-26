export function createActivity(model, ui, plans, farms) {
  const { date, escape, t, badge } = ui;
  const { farmStatus } = farms;
  const { planSummary } = plans;

  function logCells(row) {
    return [
      date(row.time, true),
      `<bdi class="mono">${escape(row.tenant)}</bdi>`,
      t(row.action === 'subscription' ? 'edit' : row.action),
      `<bdi dir="auto">${escape(row.actor)}</bdi>`,
      farmStatus(row),
      (row.plan ? planSummary(row) : '—') + (row.cancelled ? ' ' + badge('cancelled', 'red') : ''),
      date(row.start),
      date(row.end),
    ];
  }

  function table() {
    return {
      rows: model.data.activity,
      heads: ['time', 'farm', 'action', 'actor', 'status', 'plan', 'start', 'end'],
      cells: logCells,
      image: 'activity',
      empty: 'noActivity',
    };
  }

  return { title: 'activity', table };
}
