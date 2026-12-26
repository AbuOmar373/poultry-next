export function createPlans(ui) {
  const { model } = ui;
  const { locale, tr } = ui.i18n;
  const { N, I, E } = ui.format;

  function subscriptionDate(value, includeTime = false) {
    return new Intl.DateTimeFormat(locale(), {
      timeZone: 'Asia/Riyadh',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      ...(includeTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    }).format(new Date(value));
  }
  function planLanguage(offer) {
    return [model.language, 'ar', 'en', 'hi'].find((code) => offer.names[code]);
  }
  function planName({ plan, package: offer }) {
    if (offer) return offer.names[planLanguage(offer)];
    return (
      {
        unlimited: tr('بلا مدة محددة'),
        monthly: tr('خطة شهرية'),
        annual: tr('خطة سنوية'),
        trial: tr('فترة تجريبية'),
        custom: tr('مدة مخصصة'),
      }[plan] ?? tr('باقة اشتراك')
    );
  }
  const trialPolicy = () =>
    tr('بعد انتهاء التجربة يتوقف دخول فريق المزرعة حتى تفعيل باقة أو تجديد الاشتراك من الإدارة.');
  function planTerms(offer) {
    // Platform subscription prices are independent of the farm's ledger.
    const price = offer.price == null ? tr('تواصل مع الإدارة لمعرفة السعر') : `${N(offer.price, 2)} ${tr('ر.س', undefined, 'SAR')}`;
    const duration = new Intl.NumberFormat(locale(), {
      style: 'unit',
      unit: offer.unit,
      unitDisplay: 'long',
    }).format(offer.duration);
    return `<span class="plan-terms"><span class="plan-price">${price}</span>
      <span class="plan-duration">${I('calendar')}${E(duration)}</span></span>`;
  }
  function planFeatures(offer) {
    const code = planLanguage(offer);
    const features = offer.features[code] || [];
    if (!features.length) return '';
    return `<span class="plan-features" role="list" lang="${code}">${features
      .map((feature) => `<span role="listitem">${I('check')}<bdi>${E(feature)}</bdi></span>`)
      .join('')}</span>`;
  }
  function planSnapshot(record, showName = true) {
    const offer = record.package;
    const name = showName ? `<bdi>${E(planName(record))}</bdi>` : '';
    if (!offer) return name;
    const features = planFeatures(offer);
    return `<div class="plan-snapshot">${name}${planTerms(offer)}
      ${features ? `<details><summary>${tr('مميزات الباقة')}</summary>${features}</details>` : ''}</div>`;
  }
  const availablePlans = (sub) => (sub.plans ?? []).filter((offer) => offer.active);
  const noPlans = () =>
    `<p class="callout">${tr('لا توجد باقات متاحة حاليًا. تواصل مع مدير النظام لتجديد الاشتراك.')}</p>`;
  function planField(sub, required, selection) {
    const offers = availablePlans(sub);
    const current = offers.find((offer) => offer.id === sub.plan);
    const selected = selection ?? current?.id ?? (required ? offers[0]?.id : '');
    const cards = offers
      .map(
        (offer) => `<label class="plan-card">
        <span class="plan-name"><input type="radio" name="plan" value="${E(offer.id)}"
          data-version="${E(offer.version)}" required ${selected === offer.id ? 'checked' : ''}>
          <bdi lang="${planLanguage(offer)}">${E(planName({ package: offer }))}</bdi></span>
        ${planTerms(offer)}${planFeatures(offer)}
      </label>`,
      )
      .join('');
    return `<fieldset class="plan-picker"><legend>${tr('الباقة المطلوبة')}</legend>
      <div class="plan-choices">${cards}</div>
      ${required ? '' : `<label class="plan-unspecified"><input type="radio" name="plan" value="" required ${!selected ? 'checked' : ''}>${tr('دون تفضيل')}</label>`}
    </fieldset>`;
  }
  function selectedPlan(form) {
    const choice = form.querySelector('input[name=plan]:checked');
    if (!choice) throw new Error(tr('تغيّرت الباقات المتاحة. راجع التفاصيل واختر باقة من جديد.'));
    return choice.value ? { plan: choice.value, planVersion: Number(choice.dataset.version) } : {};
  }
  function requestDetails(request) {
    const plan = request.plan
      ? `<div class="requested-plan">${tr('الباقة المطلوبة')} · ${planSnapshot(request)}</div>`
      : '';
    const refusal =
      request.status === 'declined' && request.reason
        ? `<div class="renewal-reason"><b>${tr('سبب الرفض')}</b><p dir="auto">${E(request.reason)}</p></div>`
        : '';
    return plan + refusal;
  }
  // Only validated owner credentials reveal the renewal option. The login
  // form holds the credentials until submission, never the renewal panel.
  function expiredOffer(login, sub, selection) {
    document.getElementById('expired-subscription')?.remove();
    login.expiredSubscription = sub;
    if (!sub) return;
    const request = sub.renewal;
    const pending = request?.status === 'pending';
    const offers = availablePlans(sub);
    if (pending || !offers.length) login.elements.password.value = '';
    const title = sub.plan === 'trial' ? tr('انتهت التجربة المجانية') : tr('انتهى اشتراك المزرعة');
    const details =
      request && request.status !== 'approved'
        ? `<div class="renewal-history" data-renewal="${E(request.status)}">
          <strong>${E(ui.subscription.renewalLabel(request))}</strong>${requestDetails(request)}</div>`
        : '';
    const action = pending
      ? `<p>${tr('يمكنك تسجيل الدخول بعد موافقة مدير النظام على طلبك.')}</p>`
      : !offers.length
        ? noPlans()
        : `<form id="expired-renewal-form">
          <p>${tr('اختر باقة واطلب تفعيلها من مدير النظام لاستئناف الدخول.')}</p>
          ${planField(sub, true, selection)}
          <div class="form-error" role="alert"></div>
          <button type="submit" class="btn primary">${I('check')}${tr('إرسال الطلب')}</button>
        </form>`;
    login.insertAdjacentHTML(
      'afterend',
      `<section id="expired-subscription" aria-labelledby="expired-title" tabindex="-1">
      <h3 id="expired-title">${title}</h3>
      <p>${tr('رمز المزرعة')} · <bdi dir="ltr">${E(sub.tenant)}</bdi></p>
      <p>${tr('تاريخ الانتهاء')} · ${E(subscriptionDate(sub.end))}</p>
      ${details}${action}
    </section>`,
    );
    document.getElementById('expired-subscription').focus();
  }

  return {
    expiredOffer, trialPolicy, subscriptionDate, planSnapshot, requestDetails, availablePlans,
    noPlans, planName, planField, selectedPlan,
  };
}
