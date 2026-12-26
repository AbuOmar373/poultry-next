// The printed document and the review pane show the same Arabic report.
// Archive controls follow the operator's language and always cover the farm.
export function monthlyReports({ tr, E, I, btn, pill, panel, state, tenant, monthName, stamp }) {
  const { month, mode, closedThrough, monthlyReports: entries } = state;
  const isClosed = closedThrough >= month + '-01';
  const query = version => new URLSearchParams({ mode, tenant, month, version });
  const edition = report => tr('الإصدار {number}', { number: report.version });
  const fileStatus = report => ({
    ready: tr('ملف PDF جاهز'),
    failed: tr('التقرير محفوظ وتعذّر إنشاء PDF. أعد المحاولة.'),
    pending: tr('ملف PDF قيد الإعداد'),
  })[report.pdfStatus];
  function download(report) {
    return `<a class="btn monthly-download" href="/api/monthly-report/pdf?${E(query(report.version))}" download>
      ${I('download')}${tr('تنزيل PDF')}</a>`;
  }
  function item(report) {
    const active = report.status === 'current';
    const status = active ? tr('الإصدار الحالي') : report.status === 'reopened'
      ? tr('نسخة تاريخية · أُعيد فتح الفترة') : tr('نسخة تاريخية · استُبدلت بإصدار أحدث');
    const fields = [
      [tr('تاريخ الإقفال'), report.closedAt ? stamp(report.closedAt, true) : tr('غير محفوظ')],
      [tr('تاريخ إنشاء النسخة'), stamp(report.createdAt, true)],
      ...(report.closedBy ? [[tr('اعتمد الإقفال'), report.closedBy]] : []),
    ];
    const previous = report.reopenedAt
      ? `<p class="caption">${E(stamp(report.reopenedAt, true))} · <bdi>${E(report.reopenedBy)}</bdi> · ${tr('سبب إعادة فتح الفترة')} · ${E(report.reopenReason)}</p>`
      : '';
    const file = report.pdfStatus === 'ready' ? download(report)
      : btn(tr('إعادة محاولة إنشاء PDF'), 'monthly-retry', report.version, '', 'clock');
    return `<article class="monthly-edition" data-version="${report.version}">
      <div class="badge-line"><strong><bdi>${E(report.farm)}</bdi> · ${E(monthName(report.month))} · ${E(edition(report))}</strong>
        ${pill(status, active ? 'closed' : 'open')}${report.reconstructed ? pill(tr('أُعيد تكوينه لاحقًا')) : ''}</div>
      <dl>${fields.map(([label, value]) => `<div><dt>${E(label)}</dt><dd><bdi>${E(value)}</bdi></dd></div>`).join('')}</dl>
      ${previous}
      <div class="actions"><a class="btn ${active ? 'primary' : ''}" data-action="monthly-view" data-value="${report.version}"
        href="/api/monthly-report?${E(query(report.version))}&amp;format=html">${I('chart')}${tr('عرض تقرير الإقفال')}</a>
        ${file}<span class="${report.pdfStatus === 'failed' ? 'bad' : 'caption'}" role="status">${E(fileStatus(report))}</span></div>
    </article>`;
  }
  function archive() {
    const [latest, ...older] = entries;
    const active = latest?.status === 'current';
    const scope = tr('يشمل التقرير المزرعة كاملة وجميع القطعان. يُعرض بالعربية.');
    let body = '';
    if (!isClosed) {
      body = `<div class="actions">${btn(tr('معاينة تقرير الشهر'), 'monthly-view', '', '', 'chart')}
        ${pill(tr('مسودة غير معتمدة'), 'open')}</div>`;
    } else if (!active) {
      body = `<p class="callout">${tr('أُقفلت الفترة قبل حفظ تقرير لها. يمكنك تكوينه من البيانات المتاحة اليوم دون إعادة فتحها.')}</p>
        ${btn(tr('إنشاء تقرير لفترة مقفلة سابقًا'), 'monthly-reconstruct', '', 'primary', 'chart')}`;
    }
    if (latest) body += item(latest);
    if (older.length) body += `<details class="monthly-history"><summary>${tr('سجل الإصدارات')} (${older.length})</summary>
      ${older.map(item).join('')}</details>`;
    return panel(tr('تقرير الإقفال الشهري') + ' · ' + monthName(month), scope, body);
  }
  function viewer(report) {
    const title = report ? tr('عرض تقرير الإقفال') + ' · ' + edition(report) : tr('معاينة تقرير الشهر');
    const tools = report?.pdfStatus === 'ready' ? download(report) : '';
    return {
      title, subtitle: monthName(month) + ' · ' + (report ? fileStatus(report) : tr('مسودة غير معتمدة')),
      body: `${tools ? '<div class="actions">' + tools + '</div>' : ''}
        <iframe class="monthly-viewer" title="${E(title)}" sandbox=""></iframe>`,
    };
  }
  return { archive, viewer, item };
}
