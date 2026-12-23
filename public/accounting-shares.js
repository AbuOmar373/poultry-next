export function menu(tr) {
  return [tr('إدارة الأسهم'), 'user', {
    shareholders: tr('المساهمون'),
    'share-types': tr('أنواع الأسهم'),
    'share-transfer': tr('إصدار الأسهم ونقلها واستردادها'),
    'share-ledger': tr('دفتر حركة الأسهم'),
    'share-balance': tr('أرصدة الأسهم والملكية'),
  }];
}

export function types(tr) {
  return {
    shareholder: tr('إضافة مساهم'),
    share_type: tr('إضافة نوع أسهم'),
    share_issue: tr('إصدار أسهم'),
    share_transfer: tr('نقل ملكية أسهم'),
    share_redeem: tr('استرداد أسهم'),
  };
}

const actions = {
  'acc-shares-holder': 'shareholder', 'acc-shares-type': 'share_type',
  'acc-shares-issue': 'share_issue', 'acc-shares-transfer': 'share_transfer',
  'acc-shares-redeem': 'share_redeem',
};

function totals(rows, key) {
  const sums = new Map();
  for (const row of rows) {
    const id = row[key];
    const total = sums.get(id) ?? { count: 0, value: 0 };
    total.count += row.count;
    total.value += row.value;
    sums.set(id, total);
  }
  return sums;
}

// A transfer has two ledger lines but no cash movement. Compute the holder's
// running balance before applying the month filter to include opening shares.
function ledger(movements) {
  const rows = [], running = new Map();
  for (const move of movements) {
    for (const holder of [move.fromHolder, move.toHolder]) {
      if (!holder) continue;
      const key = move.shareType + ':' + holder;
      const incoming = holder === move.toHolder ? move.count : 0;
      const outgoing = incoming ? 0 : move.count;
      const balance = (running.get(key) ?? 0) + incoming - outgoing;
      running.set(key, balance);
      rows.push({ ...move, holder, incoming, outgoing, balance });
    }
  }
  return rows;
}

const label = row => row.code + ' · ' + row.name;

export function render(ctx, exporting = false) {
  const { state, view, params, month, E, tr, M, F, btn, link, table, panel, csv } = ctx;
  const { holders, classes, movements, lots, count, capital } = state.shares;
  const names = new Map(holders.map(h => [h.code, label(h)]));
  const kinds = new Map(classes.map(c => [c.code, c]));
  const party = params.get('party') || '';
  const period = params.get('period') || 'all';
  const titles = types(tr);
  const money = amount => exporting ? amount / 100 : M(amount);
  const number = n => exporting ? n : E(F(n));
  const text = s => exporting ? s : E(s);
  const holder = id => !id ? '—' : exporting ? names.get(id) : link('share-ledger', names.get(id), { party: id });
  const ref = row => exporting ? row.ref : btn(row.ref, 'detail', row.ref, 'small ghost');
  const share = value => {
    if (!capital) return '—';
    const percent = 100 * value / capital;
    return (exporting ? percent.toFixed(2) : E(F(percent, 2))) + '%';
  };
  const addHolder = btn(titles.shareholder, 'acc-shares-holder', '', 'primary', 'plus');
  const addType = btn(titles.share_type, 'acc-shares-type', '', 'primary', 'plus');
  const controls = [];
  const setup = !holders.length ? addHolder : !classes.length ? addType :
    link('share-transfer', tr('تسجيل حركة أسهم'), {}, 'btn small');
  const filter = (name, title, options, selected) =>
    `<label class="caption">${E(title)} <select class="select-top" data-acc-filter="${name}">
      ${options.map(([value, caption]) => `<option value="${E(value)}" ${selected === value ? 'selected' : ''}>${E(caption)}</option>`).join('')}
    </select></label>`;
  const byHolder = [...names];
  if (party && !names.has(party)) byHolder.push([party, tr('الطرف غير موجود في الفترة')]);
  if (['share-balance', 'share-ledger', 'share-transfer'].includes(view)) {
    controls.push(filter('party', tr('المساهم'), [['', tr('جميع المساهمين')], ...byHolder], party));
    if (view !== 'share-balance') controls.push(filter('period', tr('الفترة'), [
      ['all', tr('جميع الفترات')], ['month', tr('الشهر المحدد')],
    ], period));
  }
  function show(title, subtitle, heads, rows, tools) {
    if (exporting) return csv(view, heads, rows);
    const summary = ctx.metrics([
      [tr('المساهمون'), F(holders.length), '', 'user'],
      [tr('أنواع الأسهم'), F(classes.length), '', 'audit'],
      [tr('الأسهم القائمة'), F(count), '', 'chart'],
      [tr('رأس مال الأسهم'), F(capital / 100, 2), tr('ريال'), 'wallet'],
    ]);
    const links = [link('general-ledger', tr('رأس مال الأسهم'), { account: 'SH1' }),
      link('share-balance', tr('أرصدة الأسهم والملكية'), party ? { party } : {})];
    return summary + `<div class="actions acc-controls">${[...controls, ...links].join('')}</div>` +
      panel(title, subtitle, table(heads, rows, { hint: tr('سجّل المساهم ونوع السهم ثم أصدر الأسهم من صفحة الحركات.') }), tools);
  }
  const entry = [tr('التاريخ'), tr('المرجع')];
  const cap = [tr('عدد الأسهم'), tr('القيمة الاسمية'), tr('نسبة رأس مال الأسهم')];
  const countAndValue = (sum = { count: 0, value: 0 }) => [number(sum.count), money(sum.value), share(sum.value)];
  if (view === 'shareholders') {
    const sums = totals(lots, 'holder');
    return show(tr('المساهمون'), tr('يُستخدم رقم سجل المساهم لتتبّع ملكيته في جميع أنواع الأسهم.'),
      [...entry, tr('سجل المساهم'), ...cap],
      holders.map(h => [h.date, ref(h), holder(h.code), ...countAndValue(sums.get(h.code))]),
      addHolder + link('share-types', tr('أنواع الأسهم'), {}, 'btn small') +
        link('share-transfer', tr('تسجيل حركة أسهم'), {}, 'btn small'));
  }
  if (view === 'share-types') {
    const sums = totals(lots, 'shareType');
    return show(tr('أنواع الأسهم'), tr('تُعتمد القيمة الاسمية لكل نوع عند الإصدار والاسترداد.'),
      [...entry, tr('نوع السهم'), tr('القيمة الاسمية للسهم'), ...cap],
      classes.map(c => [c.date, ref(c), text(label(c)), money(c.price), ...countAndValue(sums.get(c.code))]),
      addType + link('share-transfer', tr('تسجيل حركة أسهم'), {}, 'btn small'));
  }
  if (view === 'share-balance') {
    const grouped = new Map();
    for (const lot of lots) {
      if (party && lot.holder !== party) continue;
      const key = lot.holder + ':' + lot.shareType;
      if (!grouped.has(key)) grouped.set(key, { holder: lot.holder, kind: kinds.get(lot.shareType), serials: [], count: 0, value: 0 });
      const row = grouped.get(key);
      row.serials.push(lot.first === lot.last ? String(lot.first) : lot.first + '–' + lot.last);
      row.count += lot.count;
      row.value += lot.value;
    }
    return show(tr('أرصدة الأسهم والملكية'), tr('نسبة الملكية تساوي القيمة الاسمية للحصة مقسومة على رأس مال الأسهم القائم.'),
      [tr('المساهم'), tr('نوع السهم'), tr('أرقام الأسهم'), tr('القيمة الاسمية للسهم'), ...cap],
      [...grouped.values()].map(row => [holder(row.holder), text(label(row.kind)),
        ctx.refText && !exporting ? ctx.refText(row.serials.join(', ')) : row.serials.join(', '),
        money(row.kind.price), ...countAndValue(row)]), setup);
  }
  const inPeriod = row => period === 'all' || row.date.slice(0, 7) === month;
  if (view === 'share-ledger') {
    const rows = ledger(movements).filter(r => inPeriod(r) && (!party || r.holder === party));
    return show(tr('دفتر حركة الأسهم'), tr('الرصيد بعد كل حركة للمساهم ونوع السهم المحددين في السطر.'),
      [...entry, tr('المساهم'), tr('نوع السهم'), tr('العملية'), tr('وارد'), tr('صادر'), tr('الرصيد'), tr('القيمة الاسمية')],
      rows.map(r => [r.date, ref(r), holder(r.holder), text(label(kinds.get(r.shareType))), text(titles[r.type]),
        number(r.incoming), number(r.outgoing), number(r.balance), money(r.value)]), setup);
  }

  const rows = movements.filter(r => inPeriod(r) && (!party || r.fromHolder === party || r.toHolder === party)).reverse();
  const buttons = [];
  if (!classes.length) buttons.push(addType);
  if (holders.length < 2) buttons.push(addHolder);
  if (classes.length && holders.length) buttons.push(btn(titles.share_issue, 'acc-shares-issue', '', 'primary', 'plus'));
  if (count && holders.length > 1) buttons.push(btn(titles.share_transfer, 'acc-shares-transfer'));
  if (count) buttons.push(btn(titles.share_redeem, 'acc-shares-redeem'));
  return show(tr('إصدار الأسهم ونقلها واستردادها'), tr('يؤثر الإصدار والاسترداد في النقدية ورأس المال. يغيّر نقل الملكية أرصدة المساهمين فقط.'),
    [...entry, tr('العملية'), tr('نوع السهم'), tr('المساهم الناقل'), tr('المساهم المستلم'),
      tr('رقم أول سهم'), tr('رقم آخر سهم'), tr('عدد الأسهم'), tr('القيمة الاسمية'), tr('حساب نقدي')],
    rows.map(r => [r.date, ref(r), text(titles[r.type]), text(label(kinds.get(r.shareType))), holder(r.fromHolder),
      holder(r.toHolder), r.firstShare, r.firstShare + r.count - 1, number(r.count), money(r.value), text(r.cashAccount || '—')]),
    buttons.join(''));
}

export function open(ctx, action) {
  const { state, tr, E, M, nf, sf, tf, df, dialog, formHTML, newRef, defaultDate, noteField } = ctx;
  const type = actions[action];
  const { holders, classes, lots } = state.shares;
  const fields = [
    { ...df('date', tr('تاريخ الحركة'), defaultDate(type)), min: state.start },
    { ...tf('ref', tr('رقم المستند'), newRef(type)), maxLength: 80 },
  ];
  const definition = type === 'shareholder' || type === 'share_type';
  if (definition) {
    fields.push({ ...tf('code', type === 'shareholder' ? tr('رقم سجل المساهم') : tr('رمز نوع السهم')), maxLength: 50 },
      tf('name', type === 'shareholder' ? tr('اسم المساهم') : tr('اسم نوع السهم')));
    if (type === 'share_type') fields.push(nf('price', tr('القيمة الاسمية للسهم'), '', '0.01', 0.01));
  } else {
    const options = holders.map(h => [h.code, label(h)]);
    fields.push(sf('shareType', tr('نوع السهم'), classes.map(c => [c.code, label(c)]),
      classes.length === 1 ? classes[0].code : ''));
    if (type !== 'share_issue') fields.push(sf('fromHolder', tr('المساهم الناقل'), options));
    if (type !== 'share_redeem') fields.push(sf('toHolder', tr('المساهم المستلم'), options));
    if (type !== 'share_transfer') {
      const cash = state.chartOfAccounts.filter(a => a.cash).map(a => [a.code, label(a)]);
      fields.push(sf('cashAccount', tr('حساب نقدي'), cash, state.accountingSettings.cashAccount));
    }
    fields.push(nf('firstShare', tr('رقم أول سهم'), '', '1', 1), nf('count', tr('عدد الأسهم'), '', '1', 1));
  }
  fields.push(noteField());
  const extra = definition ? '' : '<div class="callout" data-share-info aria-live="polite"></div>';
  dialog(types(tr)[type], state.name, formHTML(action, fields, extra));
  if (definition) return;
  const form = document.getElementById(action);
  function preview() {
    const { shareType, firstShare, count, fromHolder } = form.elements;
    const kind = classes.find(c => c.code === shareType.value);
    const owner = fromHolder?.value;
    const ranges = lots.filter(r => r.shareType === kind?.code && (!owner || r.holder === owner));
    const entries = ranges.map(r => r.first === r.last ? String(r.first) : r.first + '–' + r.last);
    const end = Number(firstShare.value) + Number(count.value) - 1;
    const value = Number(count.value) * kind?.price;
    const parts = [E(tr('القيمة الاسمية للسهم')) + ' ' + M(kind?.price)];
    if (owner || type === 'share_issue') parts.push(E(tr('أرقام الأسهم')) +
      ' <bdi dir="ltr">' + E(entries.join(', ') || '—') + '</bdi>');
    if (count.value && firstShare.value && count.validity.valid && firstShare.validity.valid &&
      Number.isSafeInteger(end) && Number.isSafeInteger(value))
      parts.push(E(tr('رقم آخر سهم')) + ' ' + end, E(tr('القيمة الاسمية')) + ' ' + M(value));
    form.querySelector('[data-share-info]').innerHTML = parts.join(' · ');
  }
  form.addEventListener('input', preview);
  form.addEventListener('change', preview);
  preview();
}

export function payload(form, raw) {
  return ['event', { event: { ...raw, type: actions[form.id] } }];
}
