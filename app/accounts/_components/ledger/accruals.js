import { currencyStep, moneyScale } from '../../../../public/base-currency.js';
import { accrualsMenu as menu } from '../extension-menus.js';
export function types(tr) {
  return {
    deferred_contract: tr('عقد إيراد مؤجل أو مصروف مقدم'),
    subscription_plan: tr('خطة اشتراك دوري'),
    subscription: tr('اشتراك دوري'),
    subscription_charge: tr('تسوية دورة اشتراك'),
    subscription_stop: tr('إيقاف اشتراك دوري'),
  };
}

const side = (tr, flow) => flow === 'income' ? tr('إيراد') : tr('مصروف');
const basisName = (tr, basis) => basis === 'days' ? tr('بحسب أيام الخدمة') : tr('بالتساوي بين الأشهر');
const booking = (tr, flow) => flow === 'income' ? tr('قبض') : tr('سداد');

export function render(ctx, exporting) {
  const { view, state, month, tr, btn, panel, link, table, params, csv, E, M } = ctx;
  const { contracts, recognition, plans, subscriptions } = state.accruals;
  const planByRef = new Map(plans.map(p => [p.ref, p]));
  const detail = ref => ref ? btn(ref, 'detail', ref, 'small ghost') : '—';
  const all = params.get('period') !== 'month';
  const picker = `<label class="caption">${E(tr('الفترة'))}
    <select class="select-top" data-acc-filter="period">
      <option value="all">${E(tr('جميع الفترات'))}</option>
      <option value="month" ${all ? '' : 'selected'}>${E(ctx.monthName(month))}</option>
    </select></label>`;
  const today = state.mode === 'live' ? ctx.today() : '2099-12-31';
  const end = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10);
  const cutoff = today < end ? today : end;
  const addPlan = btn(tr('إضافة خطة'), 'acc-accruals-plan', '', 'primary', 'plus');
  const addSub = plans.length ? btn(tr('إضافة اشتراك'), 'acc-accruals-subscribe', '', 'primary', 'plus') : addPlan;

  // Keep source values for export. Only document references and amount cells
  // require special presentation, and action controls never enter a CSV file.
  function show(subtitle, headers, rows, moneyCols, refs, controls, action) {
    if (exporting) return csv(view, headers, rows.map(row =>
      headers.map((_, i) => moneyCols.includes(i) ? row[i] / moneyScale(state) : row[i])));
    const format = (v, i) => moneyCols.includes(i) ? M(v) : refs.includes(i) ? detail(v) : E(v);
    const body = rows.map(row => {
      const cells = row.slice(0, headers.length).map(format);
      if (action) cells.push(action(row.at(-1)));
      return cells;
    });
    return panel(menu(tr)[2][view], subtitle, table(action ? [...headers, ''] : headers, body, {
      empty: tr('لا توجد حركات في الفترة'), hint: tr('اختر فترة أخرى'),
    }), controls);
  }

  if (view === 'deferred-accounting') {
    return show(tr('يتحرك البنك عند تسجيل العقد، وتُثبت حصة الخدمة شهريًا في النتائج.'),
      [tr('المرجع'), tr('التاريخ'), tr('العقد'), tr('الطرف'), tr('النوع'), tr('بداية الخدمة'),
        tr('نهاية الخدمة'), tr('طريقة التوزيع'), tr('المبلغ'), tr('المثبت حتى الآن'), tr('المتبقي')],
      contracts.map(c => [c.ref, c.date, c.name, c.party, side(tr, c.flow), c.serviceStart, c.serviceEnd,
        basisName(tr, c.basis), c.amount, c.recognized, c.remaining]), [8, 9, 10], [0],
      link('recognition-schedule', tr('جدول إثبات العقود')) +
        btn(tr('إضافة عقد'), 'acc-accruals-contract', '', 'primary', 'plus'));
  }
  if (view === 'recognition-schedule') {
    const byRef = new Map(contracts.map(row => [row.ref, row]));
    const rows = recognition.filter(r => all || r.date.startsWith(month)).map(r => {
      const c = byRef.get(r.contractRef);
      return [r.date, c.ref, c.name, c.party, side(tr, c.flow), r.ref || '—', r.value, r.remaining];
    });
    return show(tr('حصص الخدمة حتى نهاية الشهر المحدد. التسويات في الأشهر المفتوحة تقديرية.'),
      [tr('التاريخ'), tr('العقد'), tr('الاسم'), tr('الطرف'), tr('النوع'), tr('مرجع القيد'),
        tr('حصة الفترة'), tr('المتبقي')], rows, [6, 7], [1],
      picker + link('deferred-accounting', tr('الإيرادات المؤجلة والمصروفات المقدمة')));
  }
  if (view === 'subscription-plans') {
    return show(tr('تحدد الخطة مبلغ كل دورة واتجاهها والفاصل بين الاستحقاقات.'),
      [tr('المرجع'), tr('التاريخ'), tr('الخطة'), tr('النوع'), tr('الفاصل بالأشهر'), tr('مبلغ الدورة')],
      plans.map(p => [p.ref, p.date, p.name, side(tr, p.flow), p.interval, p.amount, p.ref]), [5], [0], addPlan,
      p => btn(tr('إضافة اشتراك'), 'acc-accruals-subscribe', p, 'small'));
  }
  if (view === 'subscriptions') {
    const rows = subscriptions.map(s => {
      const plan = planByRef.get(s.planRef);
      const pending = s.schedule.filter(r => !r.ref && !r.cancelled);
      const outstanding = pending.filter(r => r.dueDate <= cutoff).reduce((sum, r) => sum + (r.amount ?? plan.amount), 0);
      const overdue = s.policy && pending.length && Date.parse(pending[0].dueDate) + s.policy.graceDays * 86400000 < Date.parse(cutoff);
      const status = s.autoStopped ? tr('متوقف بعد فترة السماح') : s.stopDate ? tr('متوقف') :
        !pending.length ? tr('مكتمل') : overdue ? tr('متأخر') : tr('نشط');
      return [s.ref, s.party, plan.name, side(tr, plan.flow), s.serviceStart, s.schedule.length,
        pending[0]?.dueDate || '—', outstanding, status, s];
    });
    return show(tr('تشمل القيمة المستحقة الدورات التي حلّ موعدها ولم تُسوَّ بعد.'),
      [tr('المرجع'), tr('الطرف'), tr('الخطة'), tr('النوع'), tr('بداية الخدمة'), tr('عدد الدورات'),
        tr('أقرب استحقاق مفتوح'), tr('المستحق'), tr('الحالة')], rows, [7], [0],
      link('subscription-schedule', tr('دورات القبض والصرف')) + addSub,
      s => s.stopRef ? detail(s.stopRef) : !s.stopDate && s.schedule.at(-1).dueDate > cutoff
        ? btn(tr('إيقاف'), 'acc-accruals-stop', s.ref, 'small danger') : '');
  }
  const rows = [];
  for (const sub of subscriptions) {
    const plan = planByRef.get(sub.planRef);
    for (const r of sub.schedule) {
      if (!all && !r.dueDate.startsWith(month)) continue;
      const due = r.dueDate <= cutoff;
      const status = r.cancelled ? tr('ملغاة') : r.ref ? tr('مسددة') : due ? tr('مستحقة') : tr('مجدولة');
      rows.push([r.dueDate, sub.ref, sub.party, plan.name, r.cycle, booking(tr, plan.flow),
        r.amount ?? plan.amount, status, r.date || '—', r.ref || '', !r.cancelled && !r.ref && due ?
          { ref: sub.ref, cycle: r.cycle, flow: plan.flow } : null]);
    }
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  return show(tr('تُعرض الدورات بحسب الاستحقاق. أكّد القبض أو السداد الفعلي لترحيل المبلغ مرة واحدة.'),
    [tr('تاريخ الاستحقاق'), tr('مرجع الاشتراك'), tr('الطرف'), tr('الخطة'), tr('رقم الدورة'),
      tr('العملية'), tr('المبلغ'), tr('الحالة'), tr('تاريخ الحركة'), tr('المرجع')], rows, [6], [1, 9],
    picker + link('subscriptions', tr('اشتراكات العملاء والموردين')),
    row => row ? btn(booking(tr, row.flow), 'acc-accruals-charge', JSON.stringify([row.ref, row.cycle]), 'small') : '');
}

const actions = {
  'acc-accruals-contract': 'deferred_contract',
  'acc-accruals-plan': 'subscription_plan',
  'acc-accruals-subscribe': 'subscription',
  'acc-accruals-charge': 'subscription_charge',
  'acc-accruals-stop': 'subscription_stop',
};

export function open(ctx, action, value) {
  const { state, tr, E, M, formHTML, dialog, tf, nf, sf, df } = ctx;
  const { subscriptions, plans } = state.accruals;
  const type = actions[action];
  const date = ctx.defaultDate(type);
  const fields = [
    { ...df('date', tr('تاريخ الحركة'), date), min: state.start },
    { ...tf('ref', tr('رقم المستند'), ctx.newRef(type)), maxLength: 80 },
  ];
  let extra = '';
  if (type === 'deferred_contract' || type === 'subscription_plan') {
    fields.push(tf('name', type === 'deferred_contract' ? tr('العقد') : tr('الخطة')),
      sf('flow', tr('النوع'), ['income', 'expense'].map(k => [k, side(tr, k)])),
      nf('amount', type === 'deferred_contract' ? tr('المبلغ (ريال)') : tr('مبلغ الدورة'), '', currencyStep(state), 1 / moneyScale(state)));
  }
  if (type === 'subscription')
    fields.push(sf('planRef', tr('الخطة'), plans.map(p => [p.ref, p.ref + ' · ' + p.name + ' · ' + side(tr, p.flow)]), value));
  if (type === 'deferred_contract' || type === 'subscription')
    fields.push({ ...tf('party', tr('الطرف')), partyType: type }, df('serviceStart', tr('بداية الخدمة'), date));
  if (type === 'deferred_contract') {
    fields.push(df('serviceEnd', tr('نهاية الخدمة')),
      sf('basis', tr('طريقة التوزيع'), ['days', 'months'].map(k => [k, basisName(tr, k)]), 'days'));
    extra = `<p class="callout">${E(tr('يسجّل العقد القبض أو الدفع كاملًا. التوزيع المتساوي يحسب الشهر الجزئي شهرًا كاملًا.'))}</p>`;
  } else if (type === 'subscription_plan') {
    fields.push({ ...nf('interval', tr('الفاصل بالأشهر'), 1, '1', 1), max: 12 });
  } else if (type === 'subscription') {
    fields.push({ ...nf('cycles', tr('عدد الدورات'), state.professional?.find(r => r.kind === 'subscriptions')?.cycles ?? 12, '1', 1), max: 120 });
  } else {
    const [ref, cycle] = type === 'subscription_stop' ? [value] : JSON.parse(value);
    const sub = subscriptions.find(s => s.ref === ref);
    if (!sub) return;
    const plan = plans.find(p => p.ref === sub.planRef);
    const dateField = fields[0];
    dateField.min = sub.date;
    fields.push({ ...tf('subscriptionRef', tr('مرجع الاشتراك'), ref), readOnly: true });
    if (type === 'subscription_stop') {
      extra = `<p class="callout warning">${E(tr('تُلغى الدورات اللاحقة لتاريخ الإيقاف فقط، وتبقى الاستحقاقات السابقة.'))}</p>`;
    } else {
      const row = sub.schedule[cycle - 1];
      dateField.min = row.dueDate;
      fields.push({ ...tf('cycle', tr('رقم الدورة'), cycle), readOnly: true });
      extra = ctx.list([[tr('الطرف'), E(sub.party)], [tr('الخطة'), E(plan.name)],
        [tr('تاريخ الاستحقاق'), row.dueDate], [booking(tr, plan.flow), M(row.amount ?? plan.amount)]]);
    }
    if (dateField.value < dateField.min) dateField.value = dateField.min;
  }
  if (type === 'deferred_contract' || type === 'subscription_charge') {
    fields.push(sf('cashAccount', tr('حساب نقدي'), state.chartOfAccounts.filter(a => a.cash)
      .map(a => [a.code, a.code + ' · ' + a.name]), state.accountingSettings.cashAccount));
  }
  fields.push(ctx.noteField(type === 'subscription_stop'));
  dialog(types(tr)[type], state.name, formHTML(action, fields, extra));
}

export function payload(form, raw) {
  return ['event', { event: { ...raw, type: actions[form.id] } }];
}

export { menu };
