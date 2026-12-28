import { currencyPrecision, moneyScale } from '../../public/base-currency.js';
import { createStockUnits } from '../../public/stock-units.js';

export function createWidgets(ui) {
  const { model } = ui;
  const { E, I, M, endMonth, F, SR } = ui.format;
  const { tr, locale } = ui.i18n;
  const { eventTypes } = ui.permissions;

  const btn = (label, action, value = '', kind = '', ico = '') => {
    const href = action === 'nav' ? ui.routing.navURL(value)
      : action === 'translations' ? ui.routing.withPeriod('/settings?view=translations')
      : action === 'back-settings' ? ui.routing.navURL('settings')
      : ['register', 'login', 'forgot-password'].includes(action) ? ui.routing.loginURL(action) : null;
    const tag = href ? 'a' : 'button';
    return `<${tag} ${href ? 'href="' + E(href) + '"' : 'type="button"'} class="btn ${E(kind)}" ${action === 'logout' ? 'aria-label="' + tr('تسجيل الخروج') + '"' : ''} data-action="${E(action)}" data-value="${E(value)}">${ico ? I(ico) : ''}${E(label)}</${tag}>`;
  };
  const eventBtn = (t, label = model.TYPE[t], kind = '', ico = 'plus') =>
    eventTypes().includes(t) ? btn(label, 'event', t, kind, ico) : '';
  const pill = (label, cls = 'neutral') => `<span class="pill ${cls}">${E(label)}</span>`;
  const panel = (title, sub, body, actions = '') =>
    `<section class="panel"><div class="panel-header"><div><h2>${E(title)}</h2>${sub ? `<p>${E(sub)}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>${body}</section>`;
  const header = (title, sub, actions = '') =>
    `<header class="page-head"><div><h1>${E(title)}</h1><p>${E(sub)}</p></div><div class="actions">${actions}</div></header>`;
  const empty = (msg = tr('لا توجد حركات في الفترة'), hint = tr('أضف حركة جديدة من الأزرار أعلاه.')) =>
    `<div class="empty">${I('box')}<strong>${E(msg)}</strong>${E(hint)}</div>`;
  const tableHead = (title, search) => {
    const input = search ? `<input type="search" data-column-search aria-label="${E(search + ' · ' + title)}" placeholder="${E(search)}">` : '';
    return `<th scope="col">${E(title)}${input}</th>`;
  };
  const table = (heads, rows, options = {}) =>
    rows.length
      ? `<div class="table-wrap"><table class="${options.compact ? 'compact' : ''}"><thead><tr>${heads.map((h) => tableHead(h, options.columnSearch)).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c,i) => `<td${options.mobileLabels?' data-label="'+E(heads[i] || '')+'"':''}>${c ?? '—'}</td>`).join('')}</tr>`).join('')}${options.total ? `<tr class="total">${options.total.map((c) => `<td>${c}</td>`).join('')}</tr>` : ''}</tbody></table></div>`
      : empty(options.empty, options.hint);
  const list = (rows) =>
    `<div class="summary-list">${rows.map(([l, v]) => `<div><span>${E(l)}</span><strong>${v}</strong></div>`).join('')}</div>`;
  const periodRows = (a) => (a ?? []).filter((x) => x.date?.slice(0, 7) === model.month);
  const selectedRows = () => model.state.report.flocks.filter((r) => !model.flockFilter || r.flock === model.flockFilter);
  const selectedEvents = (types) => periodRows(model.state.events).filter((e) => types.includes(e.type));
  const itemName = (c) => model.state.items.find((x) => x.code === c)?.name ?? c;
  const stockUnits = createStockUnits({ tr, E, M, locale, farm: () => model.state });
  const barnName = (c) => model.state.barns.find((x) => x.code === c)?.name ?? c;
  const locName = (c) => model.state.locations.find((x) => x.code === c)?.name ?? c;
  const refText = (x) => `<span class="table-ref">${E(x)}</span>`;
  const resultClass = (x) => (x < 0 ? 'bad' : 'good');
  function toast(msg, error = false) {
    if (ui.signal.aborted) return;
    document.querySelector('.toast')?.remove();
    const x = document.createElement('div');
    x.className = 'toast' + (error ? ' error' : '');
    x.setAttribute('role', 'status');
    x.textContent = msg;
    document.body.append(x);
    clearTimeout(model.toastTimer);
    model.toastTimer = setTimeout(() => x.remove(), 5500);
  }
  function metrics(items) {
    return `<div class="metrics">${items.map(([label, value, unit, ic, cls = '']) => `<div class="metric"><div class="metric-head"><span>${E(label)}</span><span class="metric-icon">${I(ic)}</span></div><div class="value ${cls}">${E(value)}</div><div class="unit">${E(unit)}</div></div>`).join('')}</div>`;
  }
  function currentStatus() {
    return model.state.closedThrough && model.state.closedThrough >= endMonth(model.month)
      ? pill(tr('مقفل'), 'closed')
      : pill(tr('تكلفة مبدئية'), 'open');
  }
  function demoNote() {
    return model.mode === 'demo'
      ? `<div class="hero-note">${I('help')}<span><strong>${tr('وضع التدريب')} ·</strong> ${tr('جرّب تسجيل الحركات هنا دون التأثير على سجلات المزرعة الفعلية.')}</span></div>`
      : `<div class="hero-note" style="background:#f0f6ee;border-color:#d7e4d4;color:#41654d">${I('check')}<span><strong>${tr('بيانات فعلية')} ·</strong> ${tr('تُحفظ العمليات في قاعدة مزرعتك. راجع المستندات قبل اعتماد التكلفة.')}</span></div>`;
  }
  function costBars(rows) {
    const costs = {};
    for (const r of rows) for (const [k, v] of Object.entries(r.costs ?? {})) costs[k] = (costs[k] ?? 0) + v;
    const pairs = Object.entries(costs)
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1]);
    const total = pairs.reduce((s, x) => s + x[1], 0);
    return total
      ? `${pairs.map(([k, v], i) => `<div class="barline"><span>${E(model.COST[k] ?? k)}</span><div class="track"><span ${i === 0 ? 'class="accent"' : ''} style="width:${Math.max(1, (v / total) * 100)}%"></span></div><span class="num">${F(v / moneyScale(model.state), currencyPrecision(model.state))}</span></div>`).join('')}<div class="total-row"><span>${tr('إجمالي تكلفة الإنتاج')}</span><span>${SR(total)}</span></div>`
      : empty(tr('لا توجد تكاليف إنتاج'), tr('تظهر التكاليف بعد تسجيل الاستهلاك والمصروفات.'));
  }
  function trend() {
    const ds = periodRows(model.state.dailyRecords);
    if (!ds.length) return empty(tr('لا يوجد إنتاج مسجل'), tr('ابدأ بتسجيل يومية القطيع.'));
    const by = {};
    for (const r of ds) by[r.date] = (by[r.date] ?? 0) + r.good;
    const days = Number(endMonth(model.month).slice(8));
    const vals = Array.from({ length: days }, (_, i) => by[model.month + '-' + String(i + 1).padStart(2, '0')] ?? null);
    const max = Math.max(1, ...vals.filter((v) => v !== null)) * 1.15;
    const pts = vals.map((v, i) => (v === null ? null : [32 + i * (340 / (days - 1)), 124 - (v / max) * 97]));
    let segments = [],
      seg = [];
    for (const p of pts) {
      if (p) seg.push(p);
      else if (seg.length) {
        segments.push(seg);
        seg = [];
      }
    }
    if (seg.length) segments.push(seg);
    return `<svg class="chart" viewBox="0 0 400 150" role="img" aria-label="${tr('اتجاه عدد البيض الصالح خلال الشهر')}"><g stroke="#e3e9e0" stroke-width="1">${[27, 59, 92, 124].map((y) => `<line x1="32" x2="372" y1="${y}" y2="${y}"/>`).join('')}</g>${segments.map((a) => `<path d="M${a[0][0]},124 L${a.map((p) => p.join(',')).join(' L')} L${a.at(-1)[0]},124Z" fill="#e8f0e7"/><polyline points="${a.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#3d7958" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round"/>${a.length === 1 ? `<circle cx="${a[0][0]}" cy="${a[0][1]}" r="4" fill="#3d7958"/>` : ''}`).join('')}<g font-size="10" fill="#73867a" font-family="Arial" direction="ltr"><text x="29" y="20">${F(max, 0)}</text><text x="32" y="142">1</text><text x="190" y="142">15</text><text x="360" y="142">${days}</text></g></svg><div class="caption">${tr('البيض الصالح يوميًا · الأيام غير المسجلة تظهر كفراغ.')}</div>`;
  }
  function download(name, content, type) {
    const a = document.createElement('a'),
      url = URL.createObjectURL(new Blob([content], { type }));
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function csvCell(v) {
    if (v === null || v === undefined) return '""';
    const s = typeof v === 'number' ? String(v) : /^[=+\-@\t\r]/.test(String(v)) ? "'" + String(v) : String(v);
    return '"' + s.replaceAll('"', '""') + '"';
  }
  function csv(name, heads, rows) {
    download(
      'bayyad-' + model.user.tenant + '-' + model.mode + '-' + model.month + '-' + name + '.csv',
      '\ufeff' + [heads, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n'),
      'text/csv;charset=utf-8',
    );
  }

  return {
    periodRows, toast, stockUnits, btn, refText, eventBtn, panel, resultClass, header,
    pill, currentStatus, demoNote, metrics, trend, costBars, table, barnName, list,
    empty, locName, itemName, csv, selectedEvents, download, selectedRows,
  };
}
