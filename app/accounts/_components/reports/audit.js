import { moneyScale } from '../../../../public/base-currency.js';
const jump = (view, text, params) => ({ view, text, params });
const doc = ref => ({ text: ref, ref });
const account = (state, id) => jump('general-ledger', id + ' · ' + state.accounts[id][0], { account: id });
const assetName = a => a.code + ' · ' + a.name;

function select({ E }, key, label, value, choices) {
  return `<label class="caption">${E(label)}
    <select class="select-top" data-acc-filter="${E(key)}">
    ${choices.map(([id, text]) => `<option value="${E(id)}" ${id === value ? 'selected' : ''}>${E(text)}</option>`).join('')}
    </select></label>`;
}

// Plain numbers represent base currency minor units. A link has a separate text value for CSV.
function grid(ctx, exporting, sub, heads, rows, sums, controls) {
  const { tr, E, M, view, csv, panel, table, btn, link, monthName, state } = ctx;
  const total = heads.map((_, i) => {
    if (!i) return tr('الإجمالي');
    return sums.includes(i) ? rows.reduce((n, row) => n + row[i], 0) : '';
  });
  const plain = cell => typeof cell === 'number' ? cell / moneyScale(state) : cell?.text ?? cell;
  if (exporting) return csv(view, heads, (rows.length ? [...rows, total] : rows).map(row => row.map(plain)));
  function show(cell) {
    if (typeof cell === 'number') return M(cell);
    if (cell?.ref) return btn(cell.text, 'detail', cell.ref, 'small ghost');
    if (cell?.view) return link(cell.view, cell.text, cell.params);
    return E(cell?.text ?? cell);
  }
  return panel(monthName(state.month), sub,
    table(heads, rows.map(row => row.map(show)), {
      total: rows.length ? total.map(show) : null,
      empty: tr('لا توجد حركات مطابقة'), hint: tr('راجع الفترة والفلاتر المحددة.'),
    }), controls);
}

function journals(ctx, exporting) {
  const { state, tr, view, params, TYPE, link } = ctx;
  const dayBook = view === 'day-book';
  const events = new Map(state.events.map(e => [e.ref, e]));
  const types = new Map();
  const days = new Set(), vouchers = new Map();
  for (const j of state.journal) {
    if (j.date.slice(0, 7) !== state.month) continue;
    const event = events.get(j.ref);
    const kind = event?.date === j.date ? event.type : 'auto';
    types.set(kind, kind === 'auto' ? tr('قيد تلقائي') : TYPE[kind]);
    days.add(j.date);
    // A single asset correction can generate both reclassification and cost
    // adjustment entries. Keep each posting and aggregate the entire voucher.
    const key = j.date + '/' + j.ref;
    if (!vouchers.has(key)) vouchers.set(key, { ref: j.ref, date: j.date, kind, entries: [], debit: 0, credit: 0 });
    const voucher = vouchers.get(key);
    voucher.entries.push(j);
    for (const line of j.lines) {
      voucher.debit += line.debit;
      voucher.credit += line.credit;
    }
  }
  const day = days.has(params.get('day')) ? params.get('day') : '';
  const focus = dayBook && day && params.has('voucher') ? vouchers.get(day + '/' + params.get('voucher')) : null;
  const kind = !focus && types.has(params.get('kind')) ? params.get('kind') : '';
  const variance = !dayBook && params.get('variance') === 'yes';
  const rows = [];
  for (const v of vouchers.values()) {
    if ((focus && v !== focus) || (day && v.date !== day) || (kind && v.kind !== kind)) continue;
    if (variance && v.debit === v.credit) continue;
    if (dayBook) {
      const ref = v.kind === 'auto' ? v.ref : doc(v.ref);
      for (const j of v.entries) for (const l of j.lines) {
        rows.push([v.date, ref, j.desc, account(state, l.account), j.flock || '—', l.debit, l.credit]);
      }
    } else {
      rows.push([v.date, jump('day-book', v.ref, { day: v.date, voucher: v.ref }),
        types.get(v.kind), v.debit, v.credit, v.debit - v.credit]);
    }
  }
  let tools = '';
  if (!exporting) {
    if (focus) tools = link('day-book', tr('كل قيود اليوم'), { day }, 'btn small');
    else tools = select(ctx, 'day', tr('التاريخ'), day, [['', tr('كل أيام الشهر')], ...[...days].map(d => [d, d])]) +
      select(ctx, 'kind', tr('نوع الحركة'), kind, [['', tr('الكل')], ...types]);
    if (!dayBook) tools += select(ctx, 'variance', tr('الحالة'), variance ? 'yes' : '',
      [['', tr('الكل')], ['yes', tr('القيود غير المتوازنة فقط')]]);
    tools += dayBook ? link('voucher-wise-balance', tr('توازن القيود حسب المستند'), { day, kind }, 'btn small') :
      link('day-book', tr('دفتر اليومية'), { day, kind }, 'btn small');
  }
  return dayBook ? grid(ctx, exporting,
    tr('تشمل اليومية القيود الافتتاحية والتلقائية. افتح الحساب لعرض حركته في الأستاذ.'),
    [tr('التاريخ'), tr('المرجع'), tr('البيان'), tr('الحساب'), tr('القطيع'), tr('مدين'), tr('دائن')], rows, [5, 6], tools) :
    grid(ctx, exporting, tr('افتح المرجع لمراجعة كل أطراف القيد. يساوي الفرق مجموع المدين ناقص مجموع الدائن.'),
      [tr('التاريخ'), tr('المرجع'), tr('نوع الحركة'), tr('مدين'), tr('دائن'), tr('الفرق')], rows, [3, 4, 5], tools);
}

const categories = { land: '131', building: '132', equipment: '133', vehicle: '134', other: '135' };
const disposedIn = (a,month) => a.disposed?.date.slice(0,7)===month;

function balances(ctx, exporting) {
  const { state, tr, params, link } = ctx;
  const fixed=new Set(['130',...Object.values(categories),...state.assets.map(a=>a.capitalWorkInProgressAccount).filter(Boolean)]);
  const grouped = params.get('groupBy') === 'account';
  const events = new Map(state.events.map(e => [e.ref, e]));
  const changes = new Map();
  for (const j of state.journal) {
    if (j.date.slice(0, 7) !== state.month) continue;
    const e = events.get(j.ref);
    if (!['asset', 'asset_add', 'asset_edit'].includes(e?.type)) continue;
    const key = e.type === 'asset' ? e.code : e.asset;
    // Sum only the gross cost legs. Moving an asset from construction into
    // service, or from one fixed asset account to another, adds no cost.
    for (const line of j.lines) if (fixed.has(line.account))
      changes.set(key, (changes.get(key) || 0) + line.debit - line.credit);
  }
  const rows = new Map();
  const removals = state.assets.some(a=>disposedIn(a,state.month));
  const references = !grouped && state.assets.some(a=>a.disposed);
  for (const a of state.assets) {
    const id = a.ready ? categories[a.category] : a.capitalWorkInProgressAccount || '130';
    const key = grouped ? id : a.code;
    const removed = disposedIn(a,state.month);
    const cost = a.disposed ? 0 : a.cost;
    const accumulated = a.disposed ? 0 : a.accumulated;
    const removedCost = removed ? a.cost : 0;
    const removedDepreciation = removed ? a.accumulated : 0;
    const delta = (changes.get(a.code) || 0) - removedCost;
    const charge = [...a.allocations, ...a.priorAllocations].reduce((n, r) => n + r.periodDepreciation, 0);
    // A disposal removes the full accumulated amount, including the charge
    // booked earlier this month. It does not reverse that month's expense.
    const values = [cost - delta, delta, cost, accumulated + removedDepreciation - charge, charge,
      accumulated, cost - accumulated, ...(removals ? [removedCost,removedDepreciation] : [])];
    if (!rows.has(key)) rows.set(key, [
      grouped ? { text: 0 } : jump('asset-depreciation-ledger', assetName(a), { asset: a.code }),
      account(state, id), ...values.map(() => 0),
    ]);
    const row = rows.get(key);
    if (grouped) row[0].text++;
    values.forEach((v, i) => { row[i + 2] += v; });
    if (references) row.push(a.disposed?.date ?? '',a.disposed ? doc(a.disposed.ref) : '');
  }
  const controls = exporting ? '' : select(ctx, 'groupBy', tr('تجميع حسب'), grouped ? 'account' : '',
    [['', tr('الأصل')], ['account', tr('الحساب')]]) +
    link('asset-depreciation-ledger', tr('دفتر إهلاك الأصول'), {}, 'btn small');
  return grid(ctx, exporting, tr('يُعرض الأصل بتصنيفه الحالي. تشمل تكلفة أول المدة الأصول الافتتاحية وتشمل حركة التكلفة التعديلات.'),
    [grouped ? tr('العدد') : tr('الأصل'), tr('الحساب'), tr('تكلفة أول المدة'), tr('حركة التكلفة'), tr('تكلفة آخر المدة'),
      tr('مجمع أول المدة'), tr('إهلاك الشهر'), tr('مجمع الإهلاك'), tr('صافي القيمة الدفترية'),
      ...(removals ? [tr('التكلفة المستبعدة'),tr('مجمع الإهلاك المستبعد')] : []),
      ...(references ? [tr('تاريخ استبعاد الأصل'),tr('مرجع استبعاد الأصل')] : [])],
    [...rows.values()], [2, 3, 4, 5, 6, 7, 8, ...(removals ? [9,10] : [])], controls);
}

function depreciation(ctx, exporting) {
  const { state, tr, params, link } = ctx;
  const assets = new Map(state.assets.map(a => [a.code, a]));
  const barns = new Map(state.barns.map(b => [b.code, b.code + ' · ' + b.name]));
  const asset = assets.has(params.get('asset')) ? params.get('asset') : '';
  const barn = barns.has(params.get('barn')) ? params.get('barn') : '';
  const ledgers=[...new Set(state.assets.filter(a=>!asset || a.code===asset).map(a=>a.accumulatedDepreciationAccount || '139'))];
  const accumulated = new Map(state.assets.map(a => [a.code, a.openingAccumulated]));
  const rows = [];
  const disposals = state.assets.filter(a=>disposedIn(a,state.month) && (!asset || a.code===asset) &&
    (!barn || [...a.allocations,...a.priorAllocations].some(s=>s.barn===barn)));
  // Apply the full asset's history before filtering by barn. Filtering must
  // never drop prior allocations from its accumulated depreciation.
  for (const m of [...state.depreciationMoves].sort((a, b) => a.date.localeCompare(b.date))) {
    const before = accumulated.get(m.asset);
    accumulated.set(m.asset, before + m.amount);
    if (m.date.slice(0, 7) !== state.month || (asset && m.asset !== asset) || (barn && m.barn !== barn)) continue;
    const a = assets.get(m.asset);
    rows.push([m.date, jump('asset-depreciation-ledger', assetName(a), { asset: a.code }), barns.get(m.barn),
      m.cost, before, m.amount, before + m.amount, m.cost - before - m.amount,
      ...(disposals.length ? [0,0,''] : [])]);
  }
  // One closing movement for the asset, never one per barn or allocation.
  // Sort it after any same-day depreciation.
  for (const a of disposals) rows.push([a.disposed.date,
    jump('asset-depreciation-ledger',assetName(a),{asset:a.code}),'—',
    0,a.accumulated,0,0,0,a.cost,a.accumulated,doc(a.disposed.ref)]);
  if (disposals.length) rows.sort((a,b)=>a[0].localeCompare(b[0]));
  const tools = exporting ? '' : select(ctx, 'asset', tr('الأصل'), asset,
    [['', tr('الكل')], ...state.assets.map(a => [a.code, assetName(a)])]) +
    select(ctx, 'barn', tr('الحظيرة'), barn, [['', tr('الكل')], ...barns]) +
    link('asset-depreciations-and-balances', tr('أرصدة الأصول وإهلاكها'), {}, 'btn small') +
    link('general-ledger', tr('مجمع الإهلاك'), ledgers.length>1?{glMulti:JSON.stringify({account:ledgers})}:{account:ledgers[0] || '139'}, 'btn small');
  return grid(ctx, exporting,
    tr('كل سطر يمثل حصة حظيرة. يظهر المجمع وصافي القيمة للأصل كله بعد احتساب كل حصة، حتى عند تصفية الحظائر.'),
    [tr('التاريخ'), tr('الأصل'), tr('الحظيرة'), tr('التكلفة'), tr('المجمع السابق'), tr('حصة الإهلاك'),
      tr('مجمع الإهلاك'), tr('صافي القيمة الدفترية'),
      ...(disposals.length ? [tr('التكلفة المستبعدة'),tr('مجمع الإهلاك المستبعد'),tr('مرجع استبعاد الأصل')] : [])],
    rows, disposals.length ? [5,8,9] : [5], tools);
}

export function render(ctx, exporting = false) {
  if (ctx.view === 'asset-depreciation-ledger') return depreciation(ctx, exporting);
  if (ctx.view === 'asset-depreciations-and-balances') return balances(ctx, exporting);
  return journals(ctx, exporting);
}

export { auditMenu as menu } from '../extension-menus.js';
