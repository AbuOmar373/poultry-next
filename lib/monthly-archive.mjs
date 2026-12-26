import { In, Like, Not } from 'typeorm';
import { addMonths, compute, fail, monthEnd, prevDay, today, txt } from './engine.mjs';
import { transact } from './database.mjs';
import { buildMonthlyReport } from './monthly-report.mjs';
import { generateReportPdf } from './monthly-report-pdf.mjs';

// History is intentionally cheap to read. Never include the file or the
// financial payload in /state, or look up an edition by version alone.
const metadata = {
  month: true, version: true, farm: true, closed_at: true, closed_by: true,
  created_at: true, reconstructed: true, status: true, pdf_status: true,
  reopened_at: true, reopened_by: true, reopen_reason: true,
};
function entry(row) {
  return {
    month: row.month, version: row.version, previousVersion: row.version - 1 || null,
    farm: row.farm, status: row.status, closedAt: row.closed_at, closedBy: row.closed_by,
    createdAt: row.created_at, reconstructed: !!row.reconstructed, pdfStatus: row.pdf_status,
    reopenedAt: row.reopened_at, reopenedBy: row.reopened_by, reopenReason: row.reopen_reason,
  };
}

function snapshot(data, month, result = compute(data, month), details) {
  return {
    ...buildMonthlyReport(data, month, result),
    schemaVersion: 1, farm: data.name, mode: data.mode, currency: result.baseCurrency, month,
    start: month === data.start.slice(0, 7) ? data.start : month + '-01', end: monthEnd(month),
    version: null, previousVersion: null, closedAt: null, closedBy: null, closeAuditId: null,
    createdAt: new Date().toISOString(), reconstructed: false, correction: null, ...details,
  };
}

export function monthlyArchive({ db, tenant, reportData, audit }) {
  const reports = db.manager.getRepository('monthly_reports');
  const datasets = db.manager.getRepository('datasets');
  const scope = mode => ({ tenant_id: tenant, mode });
  function key(mode, month, version) {
    monthEnd(month);
    if (typeof version === 'string' && /^[1-9]\d{0,8}$/.test(version)) version = Number(version);
    if (!Number.isSafeInteger(version) || version < 1 || version > 999999999) fail('إصدار التقرير غير صالح.');
    return { ...scope(mode), month, version };
  }
  async function list(mode, month) {
    monthEnd(month);
    return (await reports.find({
      select: metadata, where: { ...scope(mode), month }, order: { version: 'DESC' },
    })).map(entry);
  }
  async function find(mode, month, version, fields = {}) {
    const row = await reports.findOne({ select: { ...metadata, ...fields }, where: key(mode, month, version) });
    if (!row) fail('إصدار التقرير غير متاح.');
    return row;
  }
  async function read(mode, month, version) {
    if (version !== null) {
      const row = await find(mode, month, version, { snapshot: true });
      return { report: entry(row), snapshot: JSON.parse(row.snapshot) };
    }
    const data = await reportData(mode);
    if (monthEnd(month) <= data.closedThrough) fail('اختر إصدارًا محفوظًا للفترة المقفلة.');
    return { report: null, snapshot: snapshot(data, month) };
  }
  async function download(mode, month, version) {
    const row = await find(mode, month, version, { pdf_base64: true });
    if (row.pdf_status !== 'ready') fail('لم يجهز ملف التقرير بعد.');
    return { bytes: Buffer.from(row.pdf_base64, 'base64'), name: `bayyad-${mode}-${month}-v${row.version}.pdf` };
  }
  async function retry(mode, month, version) {
    const report = entry(await find(mode, month, version));
    const where = key(mode, month, version);
    if (report.pdfStatus === 'ready') return { report, jobs: [] };
    await reports.update(where, { pdf_status: 'pending' });
    return { report: { ...report, pdfStatus: 'pending' }, jobs: [where] };
  }
  async function save(data, month, result, previous, details) {
    const version = (previous?.version ?? 0) + 1;
    const where = key(data.mode, month, version);
    const saved = snapshot(data, month, result, {
      ...details, version, previousVersion: previous?.version ?? null, correction: previous?.reopenReason ?? null,
    });
    if (previous) {
      await reports.update(key(data.mode, month, previous.version), { status: 'superseded' });
    }
    const row = {
      ...where, farm: saved.farm, closed_at: saved.closedAt, closed_by: saved.closedBy,
      created_at: saved.createdAt, reconstructed: Number(saved.reconstructed),
      snapshot: JSON.stringify(saved), status: 'current', pdf_status: 'pending',
      reopened_at: null, reopened_by: null, reopen_reason: null,
    };
    await reports.insert(row);
    return { report: entry(row), job: where };
  }

  // Legacy "close" audit rows identify the last month covered by the action.
  // A later boundary alone cannot prove when an earlier month was approved.
  // Only credit the last explicit approval of this month, unless reopened.
  async function legacyApproval(mode, month) {
    const last = await db.manager.getRepository('audit').findOne({
      where: { ...scope(mode), action: In(['close', 'reopen']), detail: Like(month + '%') },
      order: { id: 'DESC' },
    });
    const approval = last?.action === 'close' ? last : null;
    return {
      closedAt: Number.isFinite(Date.parse(approval?.time)) ? approval.time : null,
      closedBy: approval?.actor || null, closeAuditId: approval?.id ?? null,
    };
  }
  async function reconstruct(mode, month, actor) {
    const end = monthEnd(month);
    const period = await datasets.findOneByOrFail(scope(mode));
    if (end < period.start || end > period.closed_through) fail('اختر فترة مقفلة لإنشاء التقرير.');
    const [previous] = await list(mode, month);
    if (previous?.status === 'current') return { report: previous, jobs: [] };
    const approval = await legacyApproval(mode, month);
    const data = await reportData(mode);
    const { report, job } = await save(data, month, undefined, previous, {
      ...approval, reconstructed: true, createdBy: actor,
    });
    await audit(mode, 'reconstruct', actor, month + ' · ' + report.version);
    return { report, jobs: [job] };
  }

  // Called inside the same farm write transaction as event creation, edits,
  // voiding and settings. A single failed insert rolls the entire range back.
  async function close(mode, { month, confirmed, previousVersion }, user, t) {
    const end = monthEnd(month);
    if (end >= today()) fail('لا يقفل الشهر قبل انتهائه');
    if (confirmed !== true) fail('أكد مراجعة الجرد والفواتير والاستحقاقات');
    const period = await datasets.findOneByOrFail(scope(mode));
    const [latest] = await list(mode, month);
    if (end <= period.closed_through && latest?.status === 'current')
      return { closedThrough: period.closed_through, report: latest, jobs: [] };
    if (end <= period.closed_through || end < period.start) fail('فترة غير صالحة للإقفال');
    if (previousVersion !== undefined && previousVersion !== (latest?.version ?? null))
      fail('تغيّرت حالة الفترة. حدّث الصفحة قبل الاعتماد.');
    const data = await reportData(mode);
    if (!data.events.some(e => !e.voided && e.date <= end)) fail('لا توجد حركات في الفترة');
    const result = compute(data, month);
    const issues = result.warnings.filter(w => monthEnd(w.month) > data.closedThrough);
    if (issues.length) {
      const localized = compute(data, month, t).warnings.filter(w => monthEnd(w.month) > data.closedThrough);
      fail('أكمل المراجعات قبل الإقفال: {issues}', {
        issues: localized.slice(0, 4).map(w => w.month + ' ' + w.flock + ' ' + w.message).join(t('؛ ')),
      });
    }
    const unit = result.basePrecision === 3 ? ' · نتيجة التشغيل (جزء من ألف): ' : ' · نتيجة التشغيل (جزء من مئة): ';
    const label = result.baseCurrency === 'SAR' ? ' · نتيجة التشغيل (هللة): ' : unit + result.baseCurrency + ' ';
    const { id, time } = await audit(mode, 'close', user.username,
      month + label + result.report.result + ' · ميزان: ' + result.trialTotal);
    const approval = {
      closeAuditId: id, closedAt: time, closedBy: user.username, closedByName: user.name,
      createdBy: user.username, approvedThrough: end,
    };
    const first = data.closedThrough ? addMonths(data.closedThrough.slice(0, 7) + '-01', 1) : data.start;
    const jobs = [];
    let report;
    for (let cursor = month + '-01'; cursor.slice(0, 7) >= first.slice(0, 7); cursor = addMonths(cursor, -1)) {
      const current = cursor.slice(0, 7);
      const prior = current === month ? latest : (await list(mode, current))[0];
      const saved = await save(data, current, current === month ? result : undefined, prior, approval);
      report ??= saved.report;
      jobs.push(saved.job);
    }
    await datasets.update(scope(mode), { closed_through: end });
    return { closedThrough: end, report, jobs };
  }
  async function currentVersion(mode, month) {
    const row = await reports.findOne({
      select: { version: true }, where: { ...scope(mode), month, status: 'current' },
    });
    return row?.version ?? null;
  }
  async function reopen(mode, { reason, closedThrough, closedVersion }, actor) {
    reason = txt(reason, 'سبب إعادة الفتح', 500);
    const { start, closed_through: end } = await datasets.findOneByOrFail(scope(mode));
    if (!end) fail('لا توجد فترة مقفلة');
    const month = end.slice(0, 7);
    if ((closedThrough !== undefined && closedThrough !== end) ||
        (closedVersion !== undefined && closedVersion !== await currentVersion(mode, month)))
      fail('تغيّرت حالة الفترة. حدّث الصفحة قبل الاعتماد.');
    const prev = prevDay(month + '-01');
    const next = prev < start ? '' : prev;
    const { time } = await audit(mode, 'reopen', actor, end + ' — ' + reason);
    await reports.update({ ...scope(mode), month, status: 'current' }, {
      status: 'reopened', reopened_at: time, reopened_by: actor, reopen_reason: reason,
    });
    await datasets.update(scope(mode), { closed_through: next });
    return { closedThrough: next };
  }

  return { list, read, download, retry, reconstruct, close, reopen, currentVersion };
}

// Only keys produced by the authenticated write transaction enter this queue.
// Serialize Chromium work, and never hold a database transaction while printing.
// A crashed process leaves a pending edition that can be retried from the UI.
let queue = Promise.resolve();
export function produceMonthlyPdf(where, connection) {
  const access = (write, work) => transact(
    db => work(db.manager.getRepository('monthly_reports')), write, where.tenant_id, connection,
  );
  async function print() {
    const row = await access(false, reports => reports.findOneOrFail({
      where, select: { snapshot: true, pdf_status: true },
    }));
    if (row.pdf_status === 'ready') return 'ready';
    const pdf = await generateReportPdf(JSON.parse(row.snapshot));
    await access(true, reports => reports.update({ ...where, pdf_status: Not('ready') }, {
      pdf_base64: pdf.toString('base64'), pdf_status: 'ready',
    }));
    return 'ready';
  }
  queue = queue.then(print).catch(async () => {
    // A renderer or storage failure must never turn an approved close into an
    // HTTP error. A concurrently stored file always takes precedence.
    try {
      return await access(true, async reports => {
        await reports.update({ ...where, pdf_status: Not('ready') }, { pdf_status: 'failed' });
        return (await reports.findOneOrFail({ where, select: { pdf_status: true } })).pdf_status;
      });
    } catch {
      return 'failed';
    }
  });
  return queue;
}
