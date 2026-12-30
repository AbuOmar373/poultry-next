import test from 'node:test';
import assert from 'node:assert/strict';
import { generateReportPdf, renderReportHtml } from '../lib/monthly-report-pdf.mjs';
import { chromiumPath } from '../lib/renewal-export.mjs';

const snapshot = {
  farm: 'مزرعة التجربة', month: '2026-01', mode: 'live', currency: 'SAR',
  start: '2026-01-01', end: '2026-01-31', version: 1, reconstructed: true,
  closedAt: null, closedBy: null, createdAt: '2026-08-15T22:30:00Z',
  sections: [
    { title: 'الملخص التنفيذي', tables: [{ headers: ['المؤشر', 'القيمة'], rows: [['النقدية', '-50.25']] }] },
    {
      title: 'المخزون',
      tables: [{
        headers: ['المرجع', 'الكمية'],
        rows: Array.from({ length: 80 }, (_, i) => ['A-' + i + ' · علف للدجاج', '10']),
        total: ['الإجمالي', '800'],
      }],
    },
  ],
};

test('العرض يعزل الأرقام والمراجع ويحمي أسماء المزرعة والملاحظات، ويعرض الحالة وقت القراءة', () => {
  const html = renderReportHtml({
    ...snapshot, farm: '</title><script>unsafe()</script> &', previousVersion: 1, version: 2,
    correction: '<img src="https://example.test/">', closedAt: '2026-04-01T00:00:12Z', closedBy: 'owner',
  }, 'superseded');
  assert.match(html, /<html lang="ar" dir="rtl">/);
  assert.match(html, /IBM Plex Sans Arabic/);
  assert.equal(html.match(/data:font\/woff2;base64,/g)?.length, 2);
  assert.match(html, /استُبدلت بإصدار أحدث/);
  assert.match(html, /2026-04-01 03:00:12/);
  assert.match(html, /2026-08-16 01:30:00/);
  assert.match(html, /اعتمد الإقفال/);
  assert.match(html, /<bdi dir="ltr">-50\.25<\/bdi>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<script|<img/);
  assert.equal(html.match(/الإجمالي/g)?.length, 1);
  const legacy = renderReportHtml(snapshot, 'current');
  assert.match(legacy, /أُعيد تكوين/);
  assert.match(legacy, /غير محفوظ/);
  assert.doesNotMatch(legacy, /اعتمد الإقفال/);
  assert.match(renderReportHtml(snapshot, 'reopened'), /أُعيد فتح الفترة/);
  const draft = renderReportHtml({ ...snapshot, version: null, reconstructed: false }, 'draft');
  assert.match(draft, /مسودة غير معتمدة/);
  assert.doesNotMatch(draft, /تاريخ الإقفال|رقم الإصدار/);
});

test('طباعة جداول عربية ممتدة على عدة صفحات بخطوط مضمّنة', { timeout: 60000 }, async t => {
  if (!(await chromiumPath())) return t.skip('Chromium غير مثبّت');
  const pdf = (await generateReportPdf(snapshot)).toString('latin1');
  assert.match(pdf, /^%PDF-/);
  assert.match(pdf, /%%EOF\s*$/);
  assert.ok(pdf.match(/\/Type\s*\/Page\b/g).length >= 3);
  assert.match(pdf, /IBMPlexSansArabic\b(?!-)/);
  assert.match(pdf, /IBMPlexSansArabic-Bold/);
  assert.match(pdf, /\/FontFile2\b/);
});
