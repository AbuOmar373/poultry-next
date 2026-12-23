// A folio is the shareholder code. Serial numbers are unique within a class.
// Keep ranges, never one row per share, even for very large issues.
export const types = {
  shareholder: 'إضافة مساهم',
  share_type: 'إضافة نوع أسهم',
  share_issue: 'إصدار أسهم',
  share_transfer: 'نقل ملكية أسهم',
  share_redeem: 'استرداد أسهم',
};
export const accounts = { SH1: ['رأس مال الأسهم', 'equity'] };

export function normalize(e, raw, { fail, code, txt, money, integer, accountCode }) {
  if (e.type === 'shareholder' || e.type === 'share_type') {
    e.code = code(raw.code);
    e.name = txt(raw.name, 'الاسم');
    if (e.type === 'share_type') {
      money(raw.price, 'القيمة الاسمية للسهم', false);
      e.price = String(raw.price);
    }
    return;
  }
  e.shareType = code(raw.shareType, 'نوع السهم');
  e.firstShare = integer(raw.firstShare, 'رقم أول سهم', false);
  e.count = integer(raw.count, 'عدد الأسهم', false);
  integer(e.firstShare + e.count - 1, 'رقم آخر سهم', false);
  if (e.type !== 'share_issue') e.fromHolder = code(raw.fromHolder, 'المساهم الناقل');
  if (e.type !== 'share_redeem') e.toHolder = code(raw.toHolder, 'المساهم المستلم');
  if (e.type !== 'share_transfer') e.cashAccount = accountCode(raw.cashAccount);
  if (e.fromHolder === e.toHolder) fail('اختر مساهمين مختلفين لنقل الأسهم.');
}

// Replace a fully owned interval with its new owner, preserving both ends.
// Adjacent ranges merge so a later transfer can span separate issues.
function move(ranges, e, fail) {
  const first = e.firstShare, last = first + e.count - 1;
  let lo = 0, hi = ranges.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (ranges[mid].last < first) lo = mid + 1;
    else hi = mid;
  }
  const range = ranges[lo];
  if (e.type === 'share_issue') {
    if (range && range.first <= last) fail('تتداخل أرقام الإصدار مع أسهم قائمة من النوع نفسه.');
  } else if (!range || range.holder !== e.fromHolder || range.first > first || range.last < last) {
    fail('لا يملك المساهم كامل نطاق الأسهم المحدد.');
  }
  const parts = [];
  if (e.fromHolder && range.first < first) parts.push({ ...range, last: first - 1 });
  if (e.toHolder) parts.push({ first, last, holder: e.toHolder });
  if (e.fromHolder && range.last > last) parts.push({ ...range, first: last + 1 });
  ranges.splice(lo, e.fromHolder ? 1 : 0, ...parts);
  for (let i = Math.min(lo + parts.length, ranges.length - 1); i >= Math.max(lo, 1); i--) {
    const left = ranges[i - 1], right = ranges[i];
    if (left.last + 1 === right.first && left.holder === right.holder) {
      left.last = right.last;
      ranges.splice(i, 1);
    }
  }
}

export function create({ post, t, fail, balances, money }) {
  const holders = new Map(), classes = new Map(), blocks = new Map(), movements = [];
  function apply(e) {
    const { type, date, ref, code, name, fromHolder, toHolder, shareType, count, firstShare, cashAccount } = e;
    if (type === 'shareholder' || type === 'share_type') {
      const index = type === 'shareholder' ? holders : classes;
      if (index.has(code)) fail('الرمز مستخدم');
      const row = { ref, date, code, name };
      if (type === 'share_type') {
        row.price = money(e.price);
        blocks.set(code, []);
      }
      index.set(code, row);
      return { value: 0, detail: code + ' · ' + name };
    }
    const category = classes.get(shareType);
    if (!category) fail('نوع السهم غير موجود في تاريخ الحركة.');
    for (const id of [fromHolder, toHolder])
      if (id && !holders.has(id)) fail('المساهم غير موجود في تاريخ الحركة.');
    const value = count * category.price;
    if (!Number.isSafeInteger(value)) fail('تجاوز حد الدقة الحسابية');
    move(blocks.get(shareType), e, fail);
    const detail = [shareType, fromHolder, toHolder].filter(Boolean).join(' · ');
    // A private transfer changes ownership only. Cash issues and buybacks
    // settle at the class's nominal price, fixed at its creation.
    if (type !== 'share_transfer') {
      const [dr, cr] = type === 'share_issue' ? [cashAccount, 'SH1'] : ['SH1', cashAccount];
      post(date, ref, t(types[type]) + ' · ' + detail, [[dr, value, 0], [cr, 0, value]]);
    }
    movements.push({ type, date, ref, shareType, fromHolder, toHolder, firstShare, count, value, cashAccount });
    return { value: type === 'share_transfer' ? 0 : value, detail };
  }

  function result() {
    const lots = [];
    let count = 0, capital = 0;
    for (const [shareType, rows] of blocks) {
      const price = classes.get(shareType).price;
      for (const row of rows) {
        const qty = row.last - row.first + 1;
        lots.push({ ...row, shareType, count: qty, value: price * qty });
        count += qty;
        capital += price * qty;
      }
    }
    if (capital !== -balances.SH1) fail('رصيد الأسهم لا يطابق حساب رأس مال الأسهم.');
    return { holders: [...holders.values()], classes: [...classes.values()], movements, lots, count, capital };
  }
  return { apply, result };
}
