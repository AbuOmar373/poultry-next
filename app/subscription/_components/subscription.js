export function createSubscription(ui) {
  const { model } = ui;
  const { owner } = ui.permissions;
  const { I, E } = ui.format;
  const { tr } = ui.i18n;
  const {
    subscriptionDate, requestDetails, availablePlans, noPlans, planName, planSnapshot,
    trialPolicy, planField, selectedPlan, expiredOffer,
  } = ui.plans;
  const { btn, header, pill, list } = ui.widgets;
  const { renewalLogPanel } = ui.history;
  const { dialog } = ui.fields;
  const { refresh } = ui.workspace;
  const { loginCredentials } = ui.login;
  const { draw } = ui.shell;

  function subscriptionAlert() {
    const sub = model.state.subscription;
    if (owner() && model.page === 'dashboard' && sub?.plan === 'trial' && !sub.expiring)
      return `<aside class="trial-overview">
        ${I('calendar')}<div><strong>${tr('تجربتك المجانية سارية حتى نهاية يوم {date}', { date: E(subscriptionDate(sub.end)) })}</strong></div>
        ${btn(tr('عرض الاشتراك'), 'nav', 'subscription', 'small', 'calendar')}
      </aside>`;
    if (!owner() || !sub?.expiring) return '';
    const days = sub.daysRemaining;
    const message =
      days === 0
        ? tr('ينتهي اشتراك المزرعة اليوم')
        : days === 1
          ? tr('ينتهي اشتراك المزرعة غدًا')
          : days === 2
            ? tr('ينتهي اشتراك المزرعة بعد يومين')
            : tr('ينتهي اشتراك المزرعة بعد {days} أيام', { days });
    return `<aside id="subscription-alert" class="hero-note" role="status">
      ${I('alert')}<div><strong>${E(message)}</strong> <time datetime="${E(sub.end)}">${E(subscriptionDate(sub.end))}</time>
      ${model.page !== 'subscription' && sub.renewal?.status === 'pending' ? `<span>${tr('طلب التجديد قيد المراجعة')}</span>` : ''}</div>
      ${model.page === 'subscription' ? '' : btn(tr('عرض الاشتراك'), 'nav', 'subscription', 'small', 'calendar')}
    </aside>`;
  }
  function renewalLabel(request) {
    if (request.status === 'pending') return tr('طلب التجديد قيد المراجعة');
    return request.status === 'approved' ? tr('تمت الموافقة على طلب التجديد') : tr('رُفض طلب التجديد');
  }
  function latestRenewal(sub, details) {
    const request = sub?.renewal;
    if (!request || (!details && !sub.decisionUnread)) return '';
    const { status } = request;
    const unread = sub.decisionUnread && status !== 'pending';
    const issued = details
      ? `<div>${tr('تاريخ الطلب')} · ${E(subscriptionDate(request.requestedAt, true))} · <bdi>${E(request.requestedBy)}</bdi></div>`
      : '';
    const resolved = request.resolvedAt
      ? `<div>${tr('تاريخ القرار')} · ${E(subscriptionDate(request.resolvedAt, true))}</div>`
      : '';
    const duration =
      !details && status === 'approved'
        ? `<div>${sub.end ? tr('تاريخ الانتهاء') + ' · ' + E(subscriptionDate(sub.end)) : tr('بلا مدة محددة')}</div>`
        : '';
    return `<div class="renewal-history" data-renewal="${E(status)}"
        ${unread ? `id="renewal-notification" data-decision="${E(status)}"` : ''}>
      <div role="status" aria-atomic="true">
        <strong>${I(status === 'pending' ? 'clock' : status === 'approved' ? 'check' : 'close')}${E(renewalLabel(request))}</strong>
        ${requestDetails(request)}${issued}${resolved}${duration}
      </div>
      ${unread ? btn(tr('تم الاطلاع'), 'read-renewal', String(request.id), 'small', 'check') : ''}
    </div>`;
  }
  function renewalSection(sub) {
    const request = sub.renewal;
    const waiting = request?.status === 'pending';
    const canChoose = !waiting && sub.end && availablePlans(sub).length;
    const action = canChoose
      ? btn(
          sub.plan === 'trial' ? tr('اختيار باقة') : tr('طلب التجديد'),
          'request-renewal',
          String(sub.version),
          'primary',
          'refresh',
        )
      : '';
    let explanation;
    if (!sub.end) explanation = tr('خطة مزرعتك مستمرة ولا تحتاج إلى طلب تجديد.');
    else if (request?.status === 'approved')
      explanation = tr('تظهر مدة الاشتراك الحالية أعلاه. يمكنك طلب تمديدها مرة أخرى.');
    else if (request?.status === 'declined')
      explanation = tr('لم يتغيّر تاريخ الانتهاء بسبب الرفض. يمكنك إرسال طلب جديد.');
    else explanation = tr('يراجع مدير النظام الطلب. يبقى تاريخ الانتهاء الحالي ساريًا حتى اعتماد التجديد.');
    return `<section class="panel renewal-panel">
      <div class="renewal-controls"><div><h2>${sub.plan === 'trial' ? tr('باقات الاشتراك') : tr('تجديد الاشتراك')}</h2>
        ${!waiting && sub.end && !canChoose ? noPlans() : `<p>${E(explanation)}</p>`}</div>${action}</div>${latestRenewal(sub, true)}
    </section>`;
  }
  function subscriptionPage() {
    const sub = model.state.subscription;
    const dates = sub.end
      ? `<dl class="subscription-dates">
      <div><dt>${tr('تاريخ بداية الاشتراك')}</dt><dd>${E(subscriptionDate(sub.start))}</dd></div>
      <div><dt>${tr('تاريخ الانتهاء')}</dt><dd>${E(subscriptionDate(sub.end))}</dd></div>
      <div><dt>${tr('الأيام المتبقية')}</dt><dd class="${sub.expiring ? 'warn' : 'good'}">${sub.daysRemaining || tr('ينتهي اليوم')}</dd></div>
    </dl>
    <p class="caption">${tr('يشمل الاشتراك يوم الانتهاء كاملًا بتوقيت الرياض.')}</p>`
      : `<p class="subscription-unlimited">${tr('لا يوجد تاريخ انتهاء لهذا الاشتراك.')}</p>`;
    return `<div id="subscription-details">
      ${header(tr('اشتراك المزرعة'), tr('رمز المزرعة') + ' · ' + sub.tenant)}
      <section class="panel subscription-plan">
        <div class="subscription-title">
          <span class="metric-icon">${I('calendar')}</span>
          <div><p>${tr('الخطة الحالية')}</p><h2><bdi>${E(planName(sub))}</bdi></h2></div>
          ${pill(tr('اشتراك سارٍ'), 'closed')}
        </div>
        ${planSnapshot(sub, false)}
        ${dates}
        ${sub.plan === 'trial' ? `<p class="callout">${trialPolicy()}</p>` : ''}
      </section>
      ${renewalSection(sub)}
      ${renewalLogPanel()}
    </div>`;
  }
  function renewalDialog(version) {
    const sub = model.state.subscription;
    // A different owner or the administrator may have changed the term while
    // this dialog was open. Never apply a previous confirmation to a new term.
    if (
      !owner() ||
      !sub?.end ||
      sub.renewal?.status === 'pending' ||
      Number(version) !== sub.version ||
      !availablePlans(sub).length
    )
      return;
    dialog(
      sub.plan === 'trial' ? tr('اختيار باقة') : tr('طلب تجديد الاشتراك'),
      tr('رمز المزرعة') + ' · ' + sub.tenant,
      `<form id="renewal-form" data-version="${sub.version}">
        ${list([
          [tr('الخطة الحالية'), `<bdi>${E(planName(sub))}</bdi>`],
          [tr('تاريخ الانتهاء'), E(subscriptionDate(sub.end))],
        ])}
        <p class="callout">${tr('يراجع مدير النظام طلبك قبل تفعيل الاشتراك. يُرسل الطلب فعليًا حتى في وضع التدريب.')}</p>
        ${planField(sub, sub.plan === 'trial')}
        <div class="plan-actions">
          <div class="form-error" role="alert"></div>
          <div class="form-foot"><button type="submit" class="btn primary">${I('check')}${tr('إرسال الطلب')}</button>
          ${btn(tr('رجوع'), 'close-dialog')}</div>
        </div>
      </form>`,
    );
  }
  async function readRenewal(v, b) {
    const requestId = Number(v);
    const sub = model.state.subscription;
    if (!sub.decisionUnread || sub.renewal.id !== requestId) return;
    model.loading = true;
    b.disabled = true;
    try {
      await ui.subscriptions.markRead(requestId);
      // Leave other forms, drafts and the current scroll position alone.
      if (model.state.subscription.renewal?.id === requestId) {
        model.state.subscription.decisionUnread = false;
        const banner = document.getElementById('renewal-notification');
        if (banner) banner.outerHTML = latestRenewal(model.state.subscription, model.page === 'subscription');
      }
    } catch (err) {
      if (err.status === 409 && model.user) await refresh();
      throw err;
    } finally {
      b.disabled = false;
      model.loading = false;
    }
  }
  async function submitExpiredRenewal(login, f, save, saved) {
    const sub = login?.expiredSubscription;
    if (!sub || sub.renewal?.status === 'pending') return;
    const result = await ui.subscriptions.renewExpired(save, {
      ...loginCredentials(login),
      tenant: sub.tenant,
      version: sub.version,
      ...selectedPlan(f),
    });
    if (f.isConnected) expiredOffer(login, result);
    saved(tr('أُرسل طلب التجديد إلى مدير النظام.'));
  }
  async function submitRenewal(f, save, saved) {
    model.state.subscription = await ui.subscriptions.renew(save, {
      version: Number(f.dataset.version),
      ...selectedPlan(f),
    });
    document.getElementById('dialog')?.close();
    draw();
    saved(tr('أُرسل طلب التجديد إلى مدير النظام.'));
  }

  return {
    renewalLabel, latestRenewal, render: subscriptionPage, subscriptionAlert, renewalDialog,
    readRenewal, submitExpiredRenewal, submitRenewal,
  };
}
