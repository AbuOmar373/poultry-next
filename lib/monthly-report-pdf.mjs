import { readFile } from 'node:fs/promises';
import { chromiumPath } from './renewal-export.mjs';

// Only literal text from the snapshot may enter the shared screen/print template.
const escape = (value) => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const text = (value) => `<bdi dir="${/\p{L}/u.test(value) ? 'auto' : 'ltr'}">${escape(value)}</bdi>`;
const riyadh = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Riyadh', dateStyle: 'short', timeStyle: 'medium',
});
const stamp = (value) => text(riyadh.format(new Date(value)));
const statuses = {
  draft: 'مسودة غير معتمدة',
  current: 'الإصدار المعتمد حاليًا',
  reopened: 'نسخة تاريخية · أُعيد فتح الفترة',
  superseded: 'نسخة تاريخية · استُبدلت بإصدار أحدث',
  archived: 'نسخة محفوظة عن فترة مقفلة',
};

function heading(s, status) {
  const draft = status === 'draft';
  const approver = s.closedByName && s.closedByName !== s.closedBy
    ? `${text(s.closedByName)} (${text(s.closedBy)})` : text(s.closedBy);
  const field = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  return `<header>
    <div class="masthead">
      <strong>بيّاض <small> / ${s.mode === 'demo' ? 'بيانات تجريبية' : 'جميع القطعان'}</small></strong>
      <span class="status${['current', 'archived'].includes(status) ? '' : ' warning'}">${statuses[status]}</span>
    </div>
    <h1>${draft ? 'معاينة تقرير الشهر' : 'تقرير الإقفال الشهري'}</h1>
    <p class="farm">${text(s.farm)}</p>
    <dl class="meta">
      ${field('الفترة', `من ${text(s.start)} إلى ${text(s.end)}`)}
      ${field('العملة', s.currency === 'SAR' ? 'ريال سعودي (SAR)' : text(s.currency))}
      ${draft ? '' : field('رقم الإصدار', text(s.version))}
      ${draft ? '' : field('تاريخ الإقفال', s.closedAt ? stamp(s.closedAt) : 'غير محفوظ')}
      ${field(draft ? 'وقت المعاينة' : 'تاريخ إنشاء النسخة', stamp(s.createdAt))}
      ${s.closedBy ? field('اعتمد الإقفال', approver) : ''}
    </dl>
    <p class="caption">تقرير إداري داخلي للمزرعة بأكملها وفق منهج الحساب في بيّاض. التواريخ بتوقيت الرياض.</p>
    ${status === 'archived' ? '<p class="caption">للتأكد من استمرار اعتماد هذا الإصدار، راجع سجل الإصدارات في بيّاض.</p>' : ''}
    ${s.reconstructed ? `<p class="notice">أُعيد تكوين هذا التقرير من البيانات المتاحة بتاريخ ${stamp(s.createdAt)} لفترة مقفلة سابقًا.</p>` : ''}
  </header>`;
}

function table({ title, headers, rows, total }, summary) {
  if (summary && headers.length === 2 && !total) {
    return `<dl class="metrics">${rows.map(([key, value]) =>
      `<div><dt>${text(key)}</dt><dd>${text(value)}</dd></div>`).join('')}</dl>`;
  }
  // Keep compound identifiers in RTL field order, and each code in its own
  // writing direction, including the sign on negative balances.
  const cells = (row) => row.map((value) =>
    `<td>${String(value).split(' · ').map(text).join(' · ')}</td>`).join('');
  // Keep the total in tbody: repeating a tfoot on every page suggests a subtotal.
  return `<div class="scroll${rows.length < 5 ? ' short' : ''}"><table class="${headers.length > 6 ? 'wide' : ''}">
    <thead>
      ${title ? `<tr><th class="title" colspan="${headers.length}">${text(title)}</th></tr>` : ''}
      <tr>${headers.map((label) => `<th scope="col">${text(label)}</th>`).join('')}</tr>
    </thead>
    <tbody>
      ${rows.map((row) => `<tr>${cells(row)}</tr>`).join('')}
      ${total ? `<tr class="total">${cells(total)}</tr>` : ''}
    </tbody>
  </table></div>`;
}

const styles = `
  * { box-sizing:border-box }
  body { margin:0; font:14px/1.65 Report, "Noto Sans Arabic", Tahoma, Arial, sans-serif;
    color:#17362c; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; print-color-adjust:exact }
  main { max-width:980px; margin:auto; padding:clamp(12px, 3vw, 32px) }
  h1,h2,dl,dd,p { margin:0 }
  header { border-top:5px solid #245a46 }
  .masthead { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap;
    gap:10px; padding:14px 0; color:#245a46; font-size:20px }
  small,.caption { font-size:12px; color:#50695e; font-weight:400 }
  .status { font-size:13px; font-weight:bold; background:#e6f1e9; border-radius:6px; padding:4px 10px }
  .warning,.notice { background:#fcf3dc; color:#795421 }
  h1 { font-size:28px; line-height:1.5 }
  .farm { font-size:19px; color:#245a46 }
  dl { display:grid; gap:12px 28px }
  dl div { min-width:0; break-inside:avoid }
  .meta { grid-template-columns:1.5fr 1fr 1fr; margin:16px 0 10px; padding:12px 0;
    border-block:1px solid #d3e2d9 }
  .meta dt { color:#526c5f; font-size:12px }
  dd { font-weight:bold }
  section { margin-top:22px }
  h2 { font-size:18px; margin-bottom:8px; padding-inline-start:10px;
    border-inline-start:4px solid #b38a41; break-after:avoid }
  .metrics { grid-template-columns:1fr 1fr; row-gap:0 }
  .metrics div { display:flex; align-items:baseline; gap:10px; justify-content:space-between;
    padding:10px 0; border-bottom:1px solid #dce6df }
  .metrics dd { color:#245a46; font-size:16px; text-align:end }
  .note,.notice { margin:12px 0; white-space:pre-line; padding:10px 14px; break-inside:avoid }
  .note { background:#eef5ef; color:#24533f }
  .scroll { margin:0 0 14px }
  table { width:100%; border-collapse:collapse; font-size:13px; line-height:1.55 }
  thead { display:table-header-group; break-inside:avoid }
  tr { break-inside:avoid }
  th,td { padding:6px; text-align:center; border-bottom:1px solid #dce6df }
  th:first-child,td:first-child { text-align:start }
  th { background:#e3eee6; color:#1a4735 }
  th.title { background:#245a46; color:white; font-size:13px; padding:6px 10px }
  td { white-space:pre-line }
  tr:nth-child(even) td { background:#f6f8f6 }
  tr.total td { background:#f6efdf; font-weight:bold; border-top:1px solid #c7a461 }
  tr.total { break-before:avoid }
  @media screen {
    .scroll { overflow-x:auto }
    th { white-space:nowrap }
    th,td { padding-inline:10px; overflow-wrap:break-word }
  }
  @media screen and (max-width:680px) {
    .meta { grid-template-columns:1fr 1fr; gap:10px }
    .meta div:first-child { grid-column:1/-1 }
    .metrics { grid-template-columns:1fr }
    h1 { font-size:23px }
  }
  @media print {
    main { padding:0 }
    .overview { break-after:page }
    .short { break-inside:avoid }
    .note { break-before:avoid }
    .metrics div { padding-block:8px }
    th,td,th.title { padding-block:4.5px }
    .wide { font-size:11.5px }
    .wide th,.wide td { padding-inline:4px }
  }
`;

function documentHtml(snapshot, status, fonts = '') {
  const sections = snapshot.sections.map(({ title, tables, note }, index) => `
    <section class="${index ? '' : 'overview'}">
      <h2>${text(title)}</h2>
      ${tables.map((value) => table(value, index === 0)).join('')}
      ${note ? `<p class="note">${text(note)}</p>` : ''}
      ${!index && snapshot.correction ? `<p class="notice">أُعيد فتح الفترة بعد الإصدار ${text(snapshot.previousVersion)} للسبب التالي<br>${text(snapshot.correction)}</p>` : ''}
    </section>`).join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
    <title>بيّاض · ${escape(snapshot.farm)} · ${escape(snapshot.month)}</title>
    <style>${fonts}${styles}</style></head>
    <body><main>${heading(snapshot, status)}${sections}</main></body></html>`;
}

export function renderReportHtml(snapshot, status) {
  return documentHtml(snapshot, status);
}

// Noto Sans Arabic 2.010, SIL OFL 1.1 (report-fonts/OFL.txt). Embed local
// faces even on hosts without Arabic fonts. No report is sent off-site.
async function fontFace(name, weight) {
  const file = new URL(`./report-fonts/NotoSansArabic-${name}.ttf`, import.meta.url);
  const data = await readFile(file, 'base64');
  return `@font-face{font-family:Report;font-weight:${weight};src:url(data:font/ttf;base64,${data}) format('truetype')}`;
}

export async function generateReportPdf(snapshot) {
  const executablePath = await chromiumPath();
  if (!executablePath) throw new Error('Chromium unavailable');
  const fonts = await Promise.all([fontFace('Regular', 400), fontFace('Bold', 700)]);
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 20000 });
  // Playwright's page.pdf has no timeout. Don't let a stalled renderer
  // indefinitely block other farms' queued reports.
  const deadline = setTimeout(() => void browser.close().catch(() => {}), 45000);
  try {
    const page = await browser.newPage({ javaScriptEnabled: false, offline: true });
    await page.setContent(documentHtml(snapshot, 'archived', fonts.join('')));
    return await page.pdf({
      format: 'A4', printBackground: true, displayHeaderFooter: true,
      margin: { top: '12mm', bottom: '18mm', left: '12mm', right: '12mm' },
      headerTemplate: '<div></div>',
      footerTemplate: `<div dir="rtl" style="width:100%;margin:0 12mm;border-top:1px solid #c8dace;padding:6px 0;display:flex;justify-content:space-between;font:11px Arial,'Noto Sans Arabic',sans-serif;color:#245a46">
        <span>بيّاض · ${text(snapshot.month)} · الإصدار ${text(snapshot.version)}</span>
        <span dir="ltr"><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    });
  } finally {
    clearTimeout(deadline);
    await browser.close();
  }
}
