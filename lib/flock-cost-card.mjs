// A view of the selected month's actual postings. Keep it outside report/history
// because the latter also feed immutable month-end editions.
export function flockCostCards({ reports, flocks, costItems = [], moves, journal, events }) {
  const { month, flocks: rows } = reports.at(-1);
  const prior = new Map(reports.at(-2)?.flocks.map(row => [row.flock, row]));
  const order = new Map(costItems.map(item => [item.id, item.sortOrder]));
  const ready = new Map();
  for (const e of events) {
    if (e.type === 'ready') ready.set(e.flock, e.ref);
    if (e.type === 'open_flock' && e.producing === 'yes') ready.set(e.code, e.ref);
  }
  const transfers = new Map();
  for (const entry of journal) {
    if (!entry.flock || entry.date.slice(0, 7) !== month) continue;
    for (const line of entry.lines) {
      if (line.account === '141' && line.credit)
        transfers.set(entry.flock, (transfers.get(entry.flock) ?? 0) + line.credit);
    }
  }
  const entries = Map.groupBy(moves, move => move.flock);
  return rows.map(row => {
    const { flock, birds, rearingCost, produced, productionCost, unallocated, unitCost, admin } = row;
    const f = flocks.get(flock);
    const opening = f.ready && f.ready.slice(0, 7) < month ? 0 :
      prior.get(flock)?.rearingCost ?? row.rearingParts.opening ?? 0;
    const transferred = transfers.get(flock) ?? 0;
    const groups = new Map();
    for (const { costItemId, flock: _, ...move } of entries.get(flock) ?? []) {
      if (!groups.has(costItemId)) groups.set(costItemId, { costItemId, rearing: 0, production: 0, admin: 0, moves: [] });
      const item = groups.get(costItemId);
      if (costItemId === 'flockLoad') move.ref = ready.get(flock);
      item[move.phase] += move.amount;
      item.moves.push(move);
    }
    const items = [...groups.values()].sort((a, b) => (order.get(a.costItemId) ?? 0) - (order.get(b.costItemId) ?? 0));
    for (const item of items) item.moves.sort((a, b) => a.date.localeCompare(b.date));
    return {
      flock, month, phase: f.disposed ? 'disposed' : f.ready ? 'production' : 'rearing', birds,
      opening, additions: items.reduce((sum, item) => sum + item.rearing, 0),
      transferred, ...(transferred && { transferRef: ready.get(flock) }), closing: f.rear, rearingCost,
      produced, productionCost, unallocated, unitCost, trayCost: unitCost == null ? null : unitCost * 30, admin, items,
    };
  });
}
