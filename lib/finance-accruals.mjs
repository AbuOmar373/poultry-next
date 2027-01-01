// Settlement is explicit. Only deferrals generate month-end entries during
// replay, in the same way as depreciation. No timer posts cash on a schedule.
export const types = {
  deferred_contract: 'عقد إيراد مؤجل أو مصروف مقدم',
  subscription_plan: 'خطة اشتراك دوري',
  subscription: 'اشتراك دوري',
  subscription_charge: 'تسوية دورة اشتراك',
  subscription_stop: 'إيقاف اشتراك دوري',
};

export const accounts = {
  AC1: ['مصروفات مدفوعة مقدمًا', 'asset'],
  AC2: ['إيرادات مؤجلة', 'liability'],
  AC3: ['مصروفات العقود المستحقة', 'expense'],
  AC4: ['إيرادات العقود المكتسبة', 'income'],
  AC5: ['مصروفات الاشتراكات', 'expense'],
  AC6: ['إيرادات الاشتراكات', 'income'],
};

function monthIndex(day) {
  return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
}

export function normalize(e, raw, { fail, txt, date, money, scale, accountCode }) {
  if (e.type === 'deferred_contract' || e.type === 'subscription_plan') {
    if (!['income', 'expense'].includes(raw.flow)) fail('اختر إيرادًا أو مصروفًا.');
    e.flow = raw.flow;
    e.name = txt(raw.name, 'الاسم');
    money(raw.amount, 'المبلغ', false);
    e.amount = String(raw.amount);
  }
  if (e.type === 'deferred_contract' || e.type === 'subscription') {
    e.party = txt(raw.party, 'الطرف');
    e.serviceStart = date(raw.serviceStart, 'بداية الخدمة');
    if (e.serviceStart < e.date) fail('لا يمكن أن تسبق بداية الخدمة تاريخ المستند.');
  }
  if (e.type === 'deferred_contract' || e.type === 'subscription_charge')
    e.cashAccount = accountCode(raw.cashAccount);
  if (e.type === 'deferred_contract') {
    e.serviceEnd = date(raw.serviceEnd, 'نهاية الخدمة');
    if (e.serviceEnd < e.serviceStart || monthIndex(e.serviceEnd) - monthIndex(e.serviceStart) >= 120)
      fail('راجع تاريخي الخدمة. الحد الأقصى 120 شهرًا تقويميًا.');
    if (!['days', 'months'].includes(raw.basis)) fail('اختر طريقة توزيع قيمة العقد.');
    e.basis = raw.basis;
  } else if (e.type === 'subscription_plan') {
    e.interval = scale(raw.interval, 0, 'الفاصل بالأشهر', false, 12);
  } else if (e.type === 'subscription') {
    e.planRef = txt(raw.planRef, 'مرجع الخطة', 80);
    e.cycles = scale(raw.cycles, 0, 'عدد الدورات', false, 120);
  } else {
    e.subscriptionRef = txt(raw.subscriptionRef, 'مرجع الاشتراك', 80);
    if (e.type === 'subscription_charge') e.cycle = scale(raw.cycle, 0, 'رقم الدورة', false, 120);
    if (e.type === 'subscription_stop' && !e.note) fail('أدخل سبب إيقاف الاشتراك.');
  }
}

export function create({ post, t, fail, money, addMonths, dayNo, fromDay, liveThrough, mulDiv, balances }) {
  const contracts = [], recognition = [], plans = new Map(), subscriptions = new Map();
  const active = new Set();

  // Cancellation only affects future service. Work already billed remains
  // collectible, and paying a late installment cannot silently restart service.
  function applyGrace(sub, asOf) {
    if (!sub.policy || sub.stopDate) return;
    const unpaid = sub.schedule.find(row => !row.ref && !row.cancelled);
    if (!unpaid) return;
    const lastDay = dayNo(unpaid.dueDate) + sub.policy.graceDays;
    if (dayNo(asOf) <= lastDay) return;
    if (sub.policy.cancelAfterGrace) {
      sub.stopDate = fromDay(lastDay + 1);
      sub.autoStopped = true;
      for (const row of sub.schedule) if (row.dueDate >= sub.stopDate) row.cancelled = true;
    }
  }

  function settle(e, flow, debitOrCredit, value, label) {
    const [debit, credit] = flow === 'income' ? [e.cashAccount, debitOrCredit] : [debitOrCredit, e.cashAccount];
    post(e.date, e.ref, label, [[debit, value, 0], [credit, 0, value]]);
  }

  function apply(e) {
    const { ref, date, name, flow, party, serviceStart } = e;
    if (e.type === 'deferred_contract') {
      const amount = money(e.amount);
      const account=e.postedCompanyAccounts?.[flow==='income'?'defaultDeferredRevenueAccount':'defaultDeferredExpenseAccount'];
      const row = { ref, date, name, flow, party, serviceStart, serviceEnd: e.serviceEnd, basis: e.basis, ...(account && {account}),
        amount, recognized: 0, remaining: amount };
      contracts.push(row);
      active.add(row);
      settle(e, flow, account || (flow === 'income' ? 'AC2' : 'AC1'), amount, t(types[e.type]) + ' · ' + name);
      return { value: amount, detail: name + ' · ' + party };
    }
    if (e.type === 'subscription_plan') {
      plans.set(ref, { ref, date, name, flow, amount: money(e.amount), interval: e.interval });
      return { value: 0, detail: name };
    }
    if (e.type === 'subscription') {
      const plan = plans.get(e.planRef);
      if (!plan) fail('خطة الاشتراك غير متاحة في هذا التاريخ.');
      // Always start from the anchor date. A Jan 31 start is due on Feb 28
      // (or 29), then Mar 31, and does not drift back to Mar 28.
      const policy = e.postedSubscription;
      const anchor = policy?.prorate ? serviceStart.slice(0, 7) + '-01' : serviceStart;
      const schedule = Array.from({ length: e.cycles }, (_, i) => ({
        cycle: i + 1, dueDate: i === 0 ? serviceStart : addMonths(anchor, plan.interval * i),
      }));
      if (anchor !== serviceStart) {
        const end = dayNo(addMonths(anchor, plan.interval));
        const amount = mulDiv(plan.amount, end - dayNo(serviceStart), end - dayNo(anchor));
        if (!amount) fail('مبلغ الدورة الجزئية أقل من دقة التسجيل.');
        schedule[0].amount = amount;
      }
      if (schedule.at(-1).dueDate > '2099-12-31') fail('تجاوز جدول الاشتراك النطاق الزمني المدعوم.');
      subscriptions.set(ref, { ref, date, party, serviceStart, planRef: e.planRef, schedule, ...(policy ? { policy } : {}) });
      return { value: 0, detail: plan.name + ' · ' + party };
    }
    const sub = subscriptions.get(e.subscriptionRef);
    if (!sub) fail('الاشتراك غير متاح في هذا التاريخ.');
    const plan = plans.get(sub.planRef);
    applyGrace(sub, date);
    if (e.type === 'subscription_stop') {
      if (sub.stopDate || sub.schedule.at(-1).dueDate <= date)
        fail('لا توجد دورات مستقبلية يمكن إيقافها.');
      sub.stopDate = date;
      sub.stopRef = ref;
      for (const row of sub.schedule) if (row.dueDate > date) row.cancelled = true;
      return { value: 0, detail: sub.ref + ' · ' + sub.party };
    }
    const row = sub.schedule[e.cycle - 1];
    if (!row || row.cancelled || row.dueDate > date) fail('الدورة غير مستحقة أو أُوقفت.');
    if (row.ref) fail('تمت تسوية هذه الدورة مسبقًا.');
    row.ref = ref;
    row.date = date;
    // The immutable plan fixes the price and side of every settlement.
    const amount = row.amount ?? plan.amount;
    settle(e, plan.flow, plan.flow === 'income' ? 'AC6' : 'AC5', amount,
      t(types[e.type]) + ' · ' + plan.name + ' · ' + sub.party);
    return { value: amount, detail: sub.ref + ' · ' + sub.party };
  }

  function finishMonth(month, endDate) {
    const asOf = liveThrough && liveThrough < endDate ? liveThrough : endDate;
    for (const sub of subscriptions.values()) applyGrace(sub, asOf);
    for (const row of active) {
      if (row.serviceStart > endDate) continue;
      const date = row.serviceEnd < endDate ? row.serviceEnd : endDate;
      const index = row.basis === 'days' ? dayNo : monthIndex;
      const elapsed = index(date) - index(row.serviceStart) + 1;
      const units = index(row.serviceEnd) - index(row.serviceStart) + 1;
      // Round the cumulative entitlement, not the installment. The last
      // posting clears the entire control balance, even for a single halala.
      const recognized = mulDiv(row.amount, elapsed, units);
      const value = recognized - row.recognized;
      row.recognized = recognized;
      row.remaining = row.amount - recognized;
      if (date === row.serviceEnd) active.delete(row);
      const ref = 'AC-' + month + '-' + row.ref;
      const [debit, credit] = row.flow === 'income' ? [row.account || 'AC2', 'AC4'] : ['AC3', row.account || 'AC1'];
      if (value) post(date, ref, t('إثبات حصة العقد') + ' · ' + row.name,
        [[debit, value, 0], [credit, 0, value]]);
      recognition.push({ date, ref: value ? ref : '', contractRef: row.ref, value, remaining: row.remaining });
    }
  }
  function result() {
    const remaining=new Map([['AC1',0],['AC2',0]]);
    for (const row of contracts) {
      const income=row.flow==='income',account=row.account || (income?'AC2':'AC1');
      remaining.set(account,(remaining.get(account) || 0)+(income?-row.remaining:row.remaining));
    }
    if ([...remaining].some(([account,amount])=>amount!==balances[account]))
      fail('فشل مطابقة السجلات الفرعية مع الحسابات');
    return { contracts, recognition, plans:[...plans.values()], subscriptions:[...subscriptions.values()] };
  }
  return { apply, finishMonth, result };
}
