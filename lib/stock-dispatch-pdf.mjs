import { regularFace, reportFaces, reportFontFamily } from './report-fonts.mjs';
import { chromiumPath } from './renewal-export.mjs';

// Insert only text into the document, including the repeating page footer.
function text(value) {
  const s = String(value ?? '');
  const safe = s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<bdi dir="${/\p{L}/u.test(s) ? 'auto' : 'ltr'}">${safe}</bdi>`;
}

function html(note) {
  const fields = [
    ['الجهة المستلمة', note.customer], ['جهة الاتصال', note.contact], ['الوجهة', note.destination],
    ['رحلة التسليم', note.trip], ['السائق', note.driver], ['المركبة', note.vehicle],
  ];
  return `<!doctype html><html lang="ar" dir="rtl"><head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
    <title>بيّاض · إشعار التسليم</title>
    <style>${reportFaces}
      * { box-sizing:border-box }
      body { margin:0; color:#17362c; font:14px/1.6 ${reportFontFamily}; print-color-adjust:exact;
        overflow-wrap:anywhere; font-variant-numeric:tabular-nums }
      header { border-top:5px solid #245a46; break-inside:avoid; break-after:avoid }
      .brand,h1,footer { display:flex; align-items:baseline; justify-content:space-between; gap:16px }
      .brand { padding:12px 0; color:#245a46; font-size:18px }
      .brand strong { font-size:22px }
      h1 { font-size:26px; margin:0; padding:10px 14px; background:#e6f1e9 }
      h1 bdi { font-size:17px }
      dl { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:14px; margin:16px 0 }
      dt { color:#526c5f; font-size:12px }
      dd { margin:0; font-weight:bold }
      p { margin:0 0 18px; padding-inline-start:10px; border-inline-start:4px solid #b38a41 }
      table { width:100%; table-layout:fixed; border-collapse:collapse; font-size:13px }
      thead { display:table-header-group }
      thead,tr,footer { break-inside:avoid }
      th,td { padding:7px 10px; text-align:start; border-bottom:1px solid #dce6df }
      th { color:white; background:#245a46 }
      tr:nth-child(even) td { background:#f5f8f6 }
      :is(th,td):nth-last-child(-n+2) { text-align:center }
      footer { margin-top:36px; color:#526c5f; break-before:avoid }
      footer span { flex:1; padding-bottom:36px; border-bottom:1px solid #8fac9c }
    </style></head><body>
    <header>
      <div class="brand"><strong>بيّاض</strong>${text(note.farm)}</div>
      <h1>إشعار التسليم ${text(note.shipment)}</h1>
      <dl>${fields.filter(([,value]) => value).map(([label,value]) =>
        `<div><dt>${label}</dt><dd>${text(value)}</dd></div>`).join('')}</dl>
      <p>التاريخ ${text(note.date)}${note.arrival ? ' · الوصول المتوقع ' + text(note.arrival) : ''}</p>
    </header>
    ${note.items.length ? `<table>
      <colgroup><col style="width:24%"><col><col style="width:19%"><col style="width:16%"></colgroup>
      <thead><tr><th>قائمة التعبئة</th><th>الصنف</th><th>الكمية</th><th>عدد الطرود</th></tr></thead>
      <tbody>${note.items.map(({code,item,qty,packages}) =>
        `<tr><td>${text(code)}</td><td>${text(item)}</td><td>${text(qty)}</td><td>${text(packages)}</td></tr>`).join('')}</tbody>
    </table>` : ''}
    <footer><span>اسم المستلم</span><span>تاريخ الاستلام</span><span>التوقيع</span></footer>
    </body></html>`;
}

export async function dispatchPdf(note) {
  const executablePath = await chromiumPath();
  if (!executablePath) throw new Error('Chromium unavailable');
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath, headless: true, timeout: 20000 });
  // page.pdf has no built-in timeout. Bound the time spent on each attachment.
  const deadline = setTimeout(() => void browser.close().catch(() => {}), 45000);
  try {
    const page = await browser.newPage({ javaScriptEnabled: false, offline: true });
    await page.setContent(html(note));
    return await page.pdf({
      format: 'A4', printBackground: true, displayHeaderFooter: true,
      margin: { top:'12mm', bottom:'18mm', left:'12mm', right:'12mm' },
      headerTemplate: '<div></div>',
      footerTemplate: `<style>${regularFace}</style><div dir="rtl" style="width:100%;margin:0 12mm;border-top:1px solid #c8dace;padding-top:6px;display:flex;justify-content:space-between;font:11px ${reportFontFamily};color:#245a46">
        <span>بيّاض · إشعار التسليم · ${text(note.shipment)}</span>
        <span dir="ltr"><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    });
  } finally {
    clearTimeout(deadline);
    await browser.close();
  }
}
