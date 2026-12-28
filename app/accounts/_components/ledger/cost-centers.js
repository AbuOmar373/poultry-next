import { moneyScale } from '../../../../public/base-currency.js';
import { splitEntry } from '../../../../public/center-allocation.js';

function childrenByParent(rows) {
  const children = new Map();
  for (const row of rows) {
    const parent = row.parentCenter || '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(row);
  }
  return children;
}

export function centerScope(state, center) {
  const children = childrenByParent(state.setup.filter(row => row.type === 'cost_center'));
  const scope = new Set([center]);
  for (const ref of scope) for (const child of children.get(ref) ?? []) scope.add(child.ref);
  return scope;
}

export function costCenterChart(ctx, rows, exporting) {
  const { state, tr, E, M, btn, link, csv, panel, periodRows, table } = ctx;
  const children = childrenByParent(rows);
  const totals = new Map(rows.map(row => [row.ref, { income: 0, expense: 0 }]));
  for (const entry of periodRows(state.journal).filter(row => row.periodClosing !== true).flatMap(splitEntry)) {
    const amounts = totals.get(entry.center);
    if (!amounts) continue;
    for (const line of entry.lines) {
      const group = state.accounts[line.account][1];
      if (group === 'income') amounts.income += line.credit - line.debit;
      if (group === 'expense') amounts.expense += line.debit - line.credit;
    }
  }
  // Propagate each amount once, from the lowest level to the root.
  const ordered = [...(children.get('') ?? [])];
  for (const row of ordered) for (const child of children.get(row.ref) ?? []) ordered.push(child);
  for (let i = ordered.length - 1; i >= 0; --i) {
    const row = ordered[i];
    const parent = totals.get(row.parentCenter);
    if (!parent) continue;
    const child = totals.get(row.ref);
    parent.income += child.income;
    parent.expense += child.expense;
  }
  const amounts = row => {
    const { income, expense } = totals.get(row.ref);
    return [income, expense, income - expense];
  };
  const heads = [tr('الإيرادات'), tr('المصروفات'), tr('صافي النتيجة')];
  if (exporting) return csv(ctx.view,
    [tr('المرجع'), tr('تاريخ الحركة'), tr('الاسم'), tr('النوع'), tr('المجموعة الرئيسية'), ...heads],
    ordered.map(r => [r.ref, r.date, r.name, r.isGroup ? tr('مجموعة') : tr('مركز تكلفة'),
      r.parentCenter ?? '', ...amounts(r).map(value => value / moneyScale(state))]));

  const ledger = row => link('general-ledger', row.name, { center: row.ref });
  const add = ref => btn(tr('مركز تكلفة'), 'acc-setup-cost_center', ref, ref ? 'small ghost' : 'primary', 'plus');
  function branch(ref) {
    const nodes = children.get(ref) ?? [];
    const leaves = nodes.filter(row => !row.isGroup);
    const detail = leaves.length ? table([tr('المرجع'), tr('تاريخ الحركة'), tr('الاسم'), ...heads],
      leaves.map(row => [btn(row.ref,'detail',row.ref,'small ghost'), E(row.date), ledger(row), ...amounts(row).map(M)])) : '';
    return detail + nodes.filter(row => row.isGroup).map(row => {
      const [income, expense, net] = amounts(row);
      return `<details class="acc-tree" open><summary><b>${E(row.ref + ' · ' + row.name)}</b>
        <span class="acc-amount">${E(tr('صافي النتيجة'))} ${M(net)}</span></summary>
        <div class="rowline">${btn(row.ref,'detail',row.ref,'small ghost')}${ledger(row)}
          <span>${E(heads[0])} ${M(income)}</span><span>${E(heads[1])} ${M(expense)}</span></div>
        ${branch(row.ref)}${add(row.ref)}</details>`;
    }).join('');
  }
  return panel(tr('دليل مراكز التكلفة'), tr('تعرض المجموعة مجموع مراكزها الفرعية لهذا الشهر. تُسجّل الحركات على المراكز الفرعية فقط.'),
    rows.length ? branch('') : ctx.empty(tr('مراكز التكلفة')), add(''));
}
