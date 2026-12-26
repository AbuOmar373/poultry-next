function policyFor(state, kind) {
  return state.professional?.find(row => row.kind === kind) ?? {
    version: 0, graceDays: 0, cycles: 12, staleDays: 0, showBalances: true,
  };
}

export function policyPanel(ctx, kind) {
  const { state, panel, list, btn, tr, E, link } = ctx;
  const settings = policyFor(state, kind);
  const yesNo = value => value ? tr('نعم') : tr('لا');
  const edit = btn(tr('تعديل'), 'acc-policy-' + kind, '', 'small', 'edit');
  if (kind === 'subscriptions') {
    return panel(tr('إعدادات الاشتراك'), tr('تسري هذه الخيارات على الاشتراكات الجديدة فقط. لا يُسجّل أي قبض أو دفع دون تأكيد.'),
      list([
        [tr('عدد الدورات الافتراضي'), settings.cycles],
        [tr('فترة السماح بالأيام'), settings.graceDays],
        [tr('إيقاف الدورات المقبلة بعد فترة السماح'), yesNo(settings.cancelAfterGrace)],
        [tr('احتساب الدورة الأولى بحسب أيام الخدمة'), yesNo(settings.prorate)],
      ]), edit + link('subscriptions', tr('اشتراكات العملاء والموردين'), {}, 'btn small') +
        link('subscription-schedule', tr('دورات القبض والصرف'), {}, 'btn small'));
  }
  const label = ref => E(state.setup.find(row => row.ref === ref)?.name || ref || '—');
  return panel(tr('ضوابط الترحيل والقيم الافتراضية'), '',
    list([
      [tr('شرط تحصيل المبيعات'), label(settings.saleTerm)],
      [tr('شرط سداد المشتريات'), label(settings.purchaseTerm)],
      [tr('طريقة الدفع'), label(settings.paymentMode)],
      [tr('عرض الأرصدة في الشجرة المحاسبية'), yesNo(settings.showBalances)],
      [tr('أقصى عمر لسعر الصرف بالأيام'), settings.enforceFreshRates ? settings.staleDays : tr('غير مفعّل')],
    ]), edit + link('payment-terms', tr('شروط السداد'), {}, 'btn small') +
      link('payment-modes', tr('طرق الدفع'), {}, 'btn small'));
}

export function open(ctx, action) {
  const { state, tr, sf, nf, E, dialog, formHTML } = ctx;
  const kind = action.slice('acc-policy-'.length);
  const settings = policyFor(state, kind);
  const choice = (name, title) => sf(name, title, [['yes', tr('نعم')], ['no', tr('لا')]], settings[name] ? 'yes' : 'no');
  const select = (name, title, type) => sf(name, title, state.setup.filter(row => row.type === type)
    .map(row => [row.ref, row.name + ' · ' + row.ref]), settings[name] ?? '', false);
  const subscriptions = kind === 'subscriptions';
  const fields = subscriptions ? [
    { ...nf('cycles', tr('عدد الدورات الافتراضي'), settings.cycles, '1', 1), max:120 },
    { ...nf('graceDays', tr('فترة السماح بالأيام'), settings.graceDays, '1'), max:365 },
    choice('cancelAfterGrace', tr('إيقاف الدورات المقبلة بعد فترة السماح')),
    choice('prorate', tr('احتساب الدورة الأولى بحسب أيام الخدمة')),
  ] : [
    select('saleTerm', tr('شرط تحصيل المبيعات'), 'payment_term'),
    select('purchaseTerm', tr('شرط سداد المشتريات'), 'payment_term'),
    select('paymentMode', tr('طريقة الدفع'), 'payment_mode'),
    choice('showBalances', tr('عرض الأرصدة في الشجرة المحاسبية')),
    choice('enforceFreshRates', tr('منع الترحيل بأسعار صرف قديمة')),
    { ...nf('staleDays', tr('أقصى عمر لسعر الصرف بالأيام'), settings.staleDays, '1'), max:365 },
  ];
  const hint = subscriptions ? tr('عند التوزيع النسبي تبدأ الدورات التالية في أول الشهر. تبقى الدورات المستحقة قابلة للتسوية بعد الإيقاف.') :
    tr('عند تفعيل حدّ عمر السعر تعني القيمة صفر اشتراط سعر منشور بتاريخ الحركة نفسه.');
  dialog(subscriptions ? tr('إعدادات الاشتراك') : tr('ضوابط الترحيل والقيم الافتراضية'), state.name,
    formHTML(action, fields, `<p class="callout">${E(hint)}</p>`, `data-version="${settings.version}"`));
}

export function payload(form, raw) {
  const kind = form.id.slice('acc-policy-'.length);
  const values = { ...raw };
  for (const name of ['prorate','cancelAfterGrace','showBalances','enforceFreshRates'])
    if (Object.hasOwn(values, name)) values[name] = values[name] === 'yes';
  return ['accounting/professional', { kind, code:kind, version:Number(form.dataset.version), values }];
}
