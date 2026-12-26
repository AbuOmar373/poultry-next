export const accountGroups = tr => ({
  asset: tr('الأصول'), liability: tr('الالتزامات'), equity: tr('حقوق الملكية'),
  income: tr('الإيرادات'), expense: tr('المصروفات'),
});

export const accountLabel = row => (row.number ?? row.code) + ' · ' + row.name;

export function accountChildren(entries) {
  const children = new Map();
  for (const row of entries) {
    const parent = row.parent || row.group;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  }
  return children;
}

// Use actual parent links, not account number prefixes. The ledger code is
// stable even when a user renumbers a branch or moves it to another parent.
export function accountScope(entries, code) {
  const children = accountChildren(entries);
  const scope = new Set([code]);
  for (const parent of scope) {
    for (const child of children.get(parent) ?? []) scope.add(child.code);
  }
  return scope;
}
