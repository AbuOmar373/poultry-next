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

export function statementAccounts(state, tr) {
  const roots = Object.entries(accountGroups(tr)).map(([code, name], i) =>
    ({code, name, number:String(i + 1), isGroup:true}));
  const accounts = new Map((state.trial ?? []).map(row => [row.account, {...row, code:row.account}]));
  for (const row of state.chartOfAccounts ?? []) accounts.set(row.code, {...accounts.get(row.code), ...row});
  const children = accountChildren(accounts.values());
  const order = new Intl.Collator('en', {numeric:true});
  for (const siblings of children.values())
    siblings.sort((a, b) => order.compare(a.number ?? a.code, b.number ?? b.code));

  // Build the same pre-order as the chart from parent keys, independently
  // of editable account numbers. Group amounts are always derived from leaves.
  const rows = [];
  const stack = roots.reverse().map(account => ({account, depth:0, parent:''}));
  while (stack.length) {
    const {account, depth, parent} = stack.pop();
    const {code, name, number = code, isGroup = false} = account;
    rows.push({code, number, name, label:accountLabel(account), parent, depth, isGroup});
    const kids = children.get(code) ?? [];
    for (let i = kids.length - 1; i >= 0; i--)
      stack.push({account:kids[i], depth:depth + 1, parent:code});
  }
  return rows;
}
