const key = (value) => (value || '').normalize().trim().replace(/\s+/gu, ' ').toLowerCase();
const indexes = new WeakMap();

// A stock unit may have a user-translated label. Use its persistent code when
// available, and match alternative labels against the farm's own dictionary.
export function findUnit(data, name, code) {
  const rows = data.units;
  if (!rows) return;
  let index = indexes.get(rows);
  if (!index) {
    index = { codes: new Map(), labels: new Map() };
    for (const unit of rows) {
      index.codes.set(unit.code, unit);
      for (const alias of [unit.name, ...(unit.aliases ?? [])]) index.labels.set(key(alias), unit);
    }
    indexes.set(rows, index);
  }
  return index.codes.get(code) ?? index.labels.get(key(name));
}
