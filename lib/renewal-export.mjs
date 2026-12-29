import { existsSync } from 'node:fs';
import { regularFace, reportFaces, reportFont, reportFontFamily } from './report-fonts.mjs';
import { translator } from './server-locales.mjs';
import { planLanguage } from './plans.mjs';

const labels = {
  title: ['سجل طلبات تجديد الاشتراك', 'Subscription renewal history', 'सदस्यता नवीनीकरण का इतिहास'],
  sheet: ['طلبات التجديد', 'Renewals', 'नवीनीकरण'],
  zone: ['بتوقيت الرياض', 'Riyadh time', 'रियाद का समय'],
  allDates: ['جميع تواريخ الطلبات', 'All request dates', 'अनुरोध की सभी तारीखें'],
  from: ['من', 'From', 'से'],
  to: ['إلى', 'To', 'तक'],
  farm: ['المزرعة', 'Farm', 'फ़ार्म'],
  tenant: ['رمز المزرعة', 'Farm code', 'फ़ार्म कोड'],
  allFarms: ['جميع المزارع', 'All farms', 'सभी फ़ार्म'],
  allStatuses: ['جميع الحالات', 'All statuses', 'सभी स्थितियाँ'],
  pending: ['قيد المراجعة', 'Pending', 'समीक्षाधीन'],
  approved: ['مقبول', 'Approved', 'स्वीकृत'],
  declined: ['مرفوض', 'Declined', 'अस्वीकृत'],
  requestedAt: ['تاريخ الطلب', 'Request date', 'अनुरोध की तारीख'],
  requestedBy: ['مقدّم الطلب', 'Requested by', 'अनुरोधकर्ता'],
  plan: ['الباقة المطلوبة', 'Requested plan', 'अनुरोधित योजना'],
  monthly: ['شهرية', 'Monthly', 'मासिक'],
  annual: ['سنوية', 'Annual', 'वार्षिक'],
  status: ['حالة الطلب', 'Status', 'स्थिति'],
  resolvedAt: ['تاريخ القرار', 'Decision date', 'निर्णय की तारीख'],
  resolvedBy: ['صاحب القرار', 'Decided by', 'निर्णयकर्ता'],
  reason: ['سبب الرفض', 'Reason for declining', 'अस्वीकृति का कारण'],
  count: ['عدد الطلبات', 'Requests', 'कुल अनुरोध'],
};
const colors = {
  pending: ['805409', 'FCF1D9'],
  approved: ['215E45', 'E2F1E8'],
  declined: ['A23D36', 'FCEAE5'],
};

// Use the same fields, ordering and Riyadh wall-clock values for both formats.
// Excel's native date cells have no time zone. UTC getters on these adjusted
// dates give the intended calendar time even if the host is in another zone.
function report({ rows, language, admin, start, end, tenant, status }) {
  const index = ['ar', 'en', 'hi'].indexOf(language);
  const t = (key) => labels[key][index];
  // Truncate milliseconds, so Excel never rounds 23:59:59.999 into tomorrow.
  const stamp = (iso) => (iso ? new Date(Math.floor(Date.parse(iso) / 1000) * 1000 + 3 * 3600000) : null);
  const calendar = new Intl.DateTimeFormat(language, {
    calendar: 'gregory',
    numberingSystem: 'latn',
    timeZone: 'UTC',
    dateStyle: 'long',
  });
  const bound = (key, value) => {
    if (!value) return '';
    const day = calendar.format(new Date(value));
    return language === 'hi' ? day + ' ' + t(key) : t(key) + ' ' + day;
  };
  const period = [bound('from', start), bound('to', end)].filter(Boolean).join('   ') || t('allDates');
  const scope = tenant ? [rows[0].farm, tenant].filter(Boolean).join('  /  ') : t('allFarms');
  const summary = [period, t(status || 'allStatuses'), t('zone'), t('count') + '  ' + rows.length].join('   ·   ');
  const columns = [
    ...(admin
      ? [
          ['farm', 27],
          ['tenant', 19],
        ]
      : []),
    ['requestedAt', 24],
    ['requestedBy', 20],
    ...(rows.some((row) => row.plan) ? [['plan', 20]] : []),
    ['status', 18],
    ['resolvedAt', 24],
    ...(admin ? [['resolvedBy', 18]] : []),
    ['reason', admin ? 43 : 54],
  ].map(([key, width]) => ({ key, width, label: t(key) }));
  const values = rows.map((row) => ({
    ...row,
    plan: row.package ? row.package.names[planLanguage(row.package, language)] : row.plan ? t(row.plan) : null,
    requestedAt: stamp(row.requestedAt),
    resolvedAt: stamp(row.resolvedAt),
    status: t(row.status),
    tone: colors[row.status],
  }));
  return {
    rtl: language === 'ar',
    language,
    columns,
    values,
    scope,
    summary,
    title: t('title'),
    sheet: t('sheet'),
  };
}

async function spreadsheet({ columns, values, scope, summary, title, sheet, rtl }) {
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const ws = book.addWorksheet(sheet, {
    views: [{ state: 'frozen', ySplit: 5, showGridLines: false, rightToLeft: rtl }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '1:5',
    },
  });
  ws.columns = columns.map(({ key, width }) => ({ key, width }));
  const last = columns.length;
  const font = (argb, bold = false, size = 10) => ({ name: reportFont, size, bold, color: { argb: 'FF' + argb } });
  const fill = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + argb } });
  const align = { horizontal: rtl ? 'right' : 'left', vertical: 'middle', wrapText: true };
  ws.getRow(1).height = 7;
  for (const [line, text] of [title, scope, summary].entries()) {
    const index = line + 2;
    ws.mergeCells(index, 1, index, last);
    const cell = ws.getCell(index, 1);
    cell.value = text;
    cell.font = font(line === 0 ? 'FFFFFF' : '1D493D', line !== 2, line === 0 ? 14 : 10);
    cell.fill = fill(line === 0 ? '173E33' : 'EFF5F1');
    cell.alignment = { ...align, readingOrder: rtl ? 'rtl' : 'ltr', indent: 1 };
    ws.getRow(index).height = line === 0 ? 32 : line === 1 && text.length > 90 ? 42 : 24;
  }
  const headings = ws.addRow(columns.map((column) => column.label));
  headings.height = 30;
  headings.eachCell((cell) => {
    cell.fill = fill('26664F');
    cell.font = font('FFFFFF', true);
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  for (const [index, entry] of values.entries()) {
    // Keep all user input as literal text, including reasons beginning with '='.
    const row = ws.addRow(columns.map(({ key }) => entry[key] ?? null));
    let lines = 1;
    for (const [i, { key, width }] of columns.entries()) {
      const cell = row.getCell(i + 1);
      const selected = key === 'status';
      const date = key === 'requestedAt' || key === 'resolvedAt';
      cell.font = font(selected ? entry.tone[0] : '213C33', selected);
      cell.fill = fill(selected ? entry.tone[1] : index % 2 ? 'F2F6F3' : 'FFFFFF');
      cell.alignment = { ...align, horizontal: selected || date ? 'center' : align.horizontal };
      if (date) cell.numFmt = 'yyyy-mm-dd hh:mm:ss';
      else if (cell.value) {
        const count = cell.value
          .split(/\r\n?|\n/)
          .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / (width * 0.8))), 0);
        lines = Math.max(lines, count);
      }
    }
    row.height = Math.min(409, 10 + 16 * lines);
  }
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: ws.rowCount, column: last } };
  return book.xlsx.writeBuffer();
}

// Prefer a configured executable or Playwright's local Chromium. No remote
// rendering service or user browser session is involved.
export async function chromiumPath() {
  if (process.env.FARM_CHROMIUM_PATH)
    return existsSync(process.env.FARM_CHROMIUM_PATH) ? process.env.FARM_CHROMIUM_PATH : null;
  const { chromium } = await import('playwright-core');
  return (
    [
      chromium.executablePath(),
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/google-chrome',
      (process.env.ProgramFiles || 'C:\\Program Files') + '\\Google\\Chrome\\Application\\chrome.exe',
    ].find((path) => existsSync(path)) || null
  );
}

const escape = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function pdfHtml({ columns, values, scope, summary, title, rtl, language }) {
  const cell = (key, entry) => {
    const value = entry[key];
    if (!value) return '<td class="muted">—</td>';
    if (value instanceof Date) {
      const iso = value.toISOString();
      return `<td class="date" dir="ltr">${iso.slice(0, 10)}<br><span>${iso.slice(11, 19)}</span></td>`;
    }
    if (key === 'status') {
      return `<td><strong style="color:#${entry.tone[0]};background:#${entry.tone[1]}">${escape(value)}</strong></td>`;
    }
    return `<td><div dir="auto">${escape(value)}</div></td>`;
  };
  const total = columns.reduce((n, column) => n + column.width, 0);
  return `<!doctype html>
    <html lang="${language}" dir="${rtl ? 'rtl' : 'ltr'}">
    <head>
      <meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
      <title>${title}</title>
      <style>
        ${reportFaces}
        * {box-sizing:border-box}
        body {margin:0; color:#173e33; font:12px/1.55 ${reportFontFamily};
          print-color-adjust:exact; -webkit-print-color-adjust:exact}
        header {border-block-start:4px solid #24614c;margin-bottom:14px; padding-top:10px; break-after:avoid}
        h1 {font-size:21px; margin:0; font-weight:700}
        h2 {font-weight:600; font-size:14px; overflow-wrap:anywhere; margin:3px 0}
        p {color:#4b675b; margin:0; white-space:pre-wrap}
        table {width:100%; table-layout:fixed; border-collapse:collapse; font-size:12px}
        thead {display:table-header-group}
        tr {break-inside:avoid}
        th, td {padding:8px; text-align:start; overflow-wrap:anywhere; vertical-align:middle}
        th {background:#1e5141;color:white; font-weight:bold}
        td {border-bottom:1px solid #dce6df}
        td div {white-space:pre-wrap; unicode-bidi:plaintext; text-align:${rtl ? 'right' : 'left'}}
        td.date {text-align:${rtl ? 'right' : 'left'}; font-variant-numeric:tabular-nums}
        .muted, .date span {color:#5c7469}
        tr:nth-child(even) td {background:#f3f7f4}
        strong {display:inline-block; border-radius:8px; padding:3px 6px; font-size:11px}
      </style>
    </head>
    <body>
      <header><h1>${title}</h1><h2>${escape(scope)}</h2><p>${escape(summary)}</p></header>
      <table>
        <colgroup>${columns.map((c) => `<col style="width:${(100 * c.width) / total}%">`).join('')}</colgroup>
        <thead><tr>${columns.map((c) => `<th>${c.label}</th>`).join('')}</tr></thead>
        <tbody>${values.map((entry) => `<tr>${columns.map(({ key }) => cell(key, entry)).join('')}</tr>`).join('')}</tbody>
      </table>
    </body></html>`;
}

async function pdf(data, executablePath) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 20000 });
  try {
    const page = await browser.newPage({ javaScriptEnabled: false, offline: true });
    await page.setContent(pdfHtml(data));
    return await page.pdf({
      format: 'A4',
      landscape: true,
      printBackground: true,
      displayHeaderFooter: true,
      margin: { top: '11mm', bottom: '16mm', left: '12mm', right: '12mm' },
      headerTemplate: '<div></div>',
      footerTemplate: `<style>${regularFace}</style><div style="font:10px ${reportFontFamily};color:#52685f;width:100%;margin:0 12mm;border-top:1px solid #dce6df;padding:6px 0;display:flex;justify-content:space-between;direction:${data.rtl ? 'rtl' : 'ltr'}">
         <span>${data.title}</span><span dir="ltr"><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    });
  } finally {
    await browser.close();
  }
}

export async function renewalExport(history) {
  const { format, language, tenant, start, end } = history;
  const failure = (message, status) =>
    Response.json({ error: translator(language)(message) }, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    const excel = format === 'xlsx';
    const path = excel ? null : await chromiumPath();
    if (!excel && !path) return failure('تصدير PDF غير متاح. راجع إعدادات المتصفح على الخادم.', 503);
    const data = report(history);
    const body = excel ? await spreadsheet(data) : await pdf(data, path);
    const filename = ['renewals', tenant || 'all', start && 'from-' + start, end && 'to-' + end, history.status]
      .filter(Boolean)
      .join('_');
    return new Response(body, {
      headers: {
        'Content-Type': excel
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'application/pdf',
        'Content-Disposition': `attachment; filename="${filename}.${format}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    // Avoid logging report contents or file paths from browser errors.
    console.error('Renewal export failed', format, error.name, error.code || '');
    return failure('تعذّر إنشاء ملف التصدير. حاول مرة أخرى.', 500);
  }
}
