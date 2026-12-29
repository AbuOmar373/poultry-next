import { monthlyReports } from './monthly-reports.js';

export function createMonthly(ui) {
  const { model, root } = ui;
  const { tr } = ui.i18n;
  const { E, I, monthName } = ui.format;
  const { btn, pill, panel, toast } = ui.widgets;
  const { alerts } = ui.dashboard;
  const { owner } = ui.permissions;
  const { dialog, formHTML } = ui.fields;
  const { refresh } = ui.workspace;

  function monthlyDesk() {
    return monthlyReports({ tr, E, I, btn, pill, panel, state: model.state, tenant: model.user.tenant, monthName, stamp: ui.plans.subscriptionDate });
  }
  // Earlier months of a range may still be printing. Update their cards
  // without resetting the confirmation checkbox or an open review dialog.
  function watchMonthlyFiles(view, workspace, attempts = 30) {
    setTimeout(async () => {
      if (view !== model.state || !workspace.isConnected) return;
      try {
        const { reports } = await ui.periods.editions(view.month);
        if (view !== model.state || !workspace.isConnected) return;
        for (const old of view.monthlyReports) {
          const saved = reports.find(r => r.version === old.version);
          if (old.pdfStatus !== 'pending' || !saved || saved.pdfStatus === 'pending') continue;
          old.pdfStatus = saved.pdfStatus;
          const card = workspace.querySelector(`.monthly-edition[data-version="${old.version}"]`);
          if (card) card.outerHTML = monthlyDesk().item(old);
        }
      } catch {
        // A disconnected client can still retry the same edition manually.
      }
      if (attempts > 1 && view.monthlyReports.some(r => r.pdfStatus === 'pending'))
        watchMonthlyFiles(view, workspace, attempts - 1);
    }, 3000);
  }
  function closeReport() {
    const closed = model.state.closedThrough;
    const open = !closed || closed < model.month + '-01';
    const review = open ? `
      ${alerts(false)}
      <div class="close-check"><label class="checkbox-row"><input id="closeConfirm" type="checkbox">
        ${tr('أؤكد اكتمال جرد المواد والبيض والطيور، ومراجعة الاستحقاقات والأصول والذمم والنقدية والمستندات لجميع الفترات المراد إقفالها.')}</label></div>` : '';
    return monthlyDesk().archive() + panel(
      tr('اعتماد تكلفة الشهر'),
      tr('يقفل النظام كل الفترات حتى نهاية الشهر المحدد؛ لا يمكن تعديل مستند في فترة مقفلة.'),
      `<div class="rowline"><span>${tr('آخر تاريخ مقفل')}</span>${closed ? pill(closed, 'closed') : pill(tr('لم يتم الإقفال'), 'open')}</div>
      ${review}
      <div class="actions">
        ${open ? btn(tr('اعتماد وإقفال حتى {month}', { month: monthName(model.month) }), 'close-period', '', 'primary', 'check') : ''}
        ${owner() && closed ? btn(tr('إعادة فتح آخر شهر'), 'reopen', '', '', 'clock') : ''}
        ${open && model.state.warnings.length ? btn(tr('تصدير التنبيهات'), 'export', 'close', 'small', 'download') : ''}
      </div>
      <p class="caption" style="margin-top:10px">${tr('الإقفال يثبت الفترة إجرائيًا، ولا يغلق حسابات الدخل سنويًا. يشترط انتهاء الشهر واكتمال اليومية واستهلاك العلف المسجل لكل يوم إنتاج.')}</p>`,
    );
  }
  async function showMonthlyReport(version) {
    const { report, html } = await ui.periods.monthly(model.month, version);

    function open() {
      const d = document.getElementById('dialog');
      const { title, subtitle, body } = monthlyDesk().viewer(report);
      d.reopen = open;
      dialog(title, subtitle, body, d);
      d.querySelector('iframe').srcdoc = html;
    }
    open();
  }
  const periodDialogs = {
    reopen: (closedThrough, closedVersion) => {
      dialog(
        tr('إعادة فتح آخر شهر'),
        closedThrough + ' · ' + tr('هذا الإجراء للمالك فقط ويظهر في سجل التدقيق.'),
        formHTML('reopen-form', [
          { name: 'reason', label: tr('سبب إعادة فتح الفترة'), type: 'textarea', full: true },
        ], '', `data-through="${E(closedThrough)}" data-version="${closedVersion ?? ''}"`),
      );
    },
  };
  async function viewMonthly(v) {
    model.loading = true;
    try {
      await showMonthlyReport(v);
    } finally {
      model.loading = false;
    }
  }

  async function retryMonthly(a, v, b) {
    model.loading = b.disabled = true;
    const historyOpen = root.querySelector('.monthly-history')?.open;
    const text = b.innerHTML;
    b.textContent = tr('ملف PDF قيد الإعداد');
    try {
      const task = a === 'monthly-retry' ? 'retry' : 'reconstruct';
      const { report } = await ui.periods.run(task, model.month, v);

      await refresh();
      if (historyOpen) root.querySelector('.monthly-history')?.setAttribute('open', '');
      root.querySelector(`.monthly-edition[data-version="${report.version}"]`)?.scrollIntoView({ block: 'nearest' });
    } finally {
      model.loading = b.disabled = false;
      b.innerHTML = text;
    }
  }

  async function closePeriod(b) {
    if (document.getElementById('closeConfirm')?.checked !== true) {
      toast(tr('أكّد مراجعة الجرد والمستندات أولًا'), true);
      return;
    }
    const question = tr('اعتماد جميع الفترات حتى {month}؟', { month: monthName(model.month) });
    if (!(await ui.fields.confirmAction(question))) return;
    model.loading = b.disabled = true;
    const text = b.innerHTML;
    b.textContent = tr('جارٍ حفظ الإقفال وإعداد التقرير…');
    try {
      const previousVersion = model.state.monthlyReports[0]?.version ?? null;
      const { report } = await ui.periods.close(model.month, previousVersion);
      await refresh();
      const card = root.querySelector(`.monthly-edition[data-version="${report.version}"]`);
      if (card) {
        const status = card.querySelector('[role=status]');
        status.textContent = tr('تم إقفال الفترة') + ' · ' + status.textContent;
        card.scrollIntoView({ block: 'nearest' });
      }
    } finally {
      model.loading = b.disabled = false;
      b.innerHTML = text;
    }
  }

  return { watchMonthlyFiles, closeReport, periodDialogs, viewMonthly, retryMonthly, closePeriod };
}
