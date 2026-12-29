import { currencyPrecision, moneyScale } from '../../public/base-currency.js';
export function createFormat(ui) {
  const { locale, tr } = ui.i18n;

  const E = (x) =>
    String(x ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const F = (v, d = 0) =>
    v == null ? '—' : Number(v).toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
  const N = (v, d = 0) => `<span class="num">${E(F(v, d))}</span>`;
  const M = (v) => (v == null ? '—' : N(v / moneyScale(ui.model?.state), currencyPrecision(ui.model?.state))),
    Q = (v) => (v == null ? '—' : N(v / 1000, Number(v) % 1000 ? 3 : 0)),
    SR = (v) => `${M(v)} <span class="caption">${tr('ر.س')}</span>`;
  const today = () =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  const endMonth = (m) => {
    const [y, n] = m.split('-').map(Number);
    return new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10);
  };
  const nextDay = (d) => new Date(Date.parse(d + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
  const monthName = (m) =>
    new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(
      new Date(m + '-01T00:00:00Z'),
    );
  const icons = {
    copy: 'M8 8h13v13H8z M16 5V3H3v13h2',
    trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
    languages: 'M3 5h12M9 2v3M6 8c1 3 4 6 7 7M13 5c-1 5-5 10-10 12M13 21l4-11 4 11M14.5 17h5',
    mail: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 6l9 7 9-7',
    edit: 'm14 5 5 5M4 20l5-1L21 7l-4-4L5 15Z',
    sparkle: 'M10 4 12 10 18 12 12 14 10 20 8 14 2 12 8 10ZM19 2v5M16.5 4.5h5',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
    refresh: 'M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6m-5 4a8 8 0 0 0 14 3l3-3m0 6v-6h-6',
    egg: 'M12 3c-4 0-8 7-8 12a8 8 0 1 0 16 0c0-5-4-12-8-12Z M8 15l3-3 3 2 3-4',
    dashboard: 'M3 3h8v8H3z M14 3h7v5h-7z M3 14h8v7H3z M14 11h7v10h-7z',
    home: 'M3 10 12 2l9 8v10a1 1 0 0 1-1 1h-5v-8H9v8H4a1 1 0 0 1-1-1Z',
    journal: 'M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-7 M2 7h4 M2 12h4 M2 17h4 M11 11l8-8a2 2 0 0 1 3 3l-8 8-4 1z',
    table: 'M3 4h18v16H3z M3 10h18 M3 15h18 M9 10v10 M15 10v10',
    bank: 'M2 8 12 3l10 5H2z M5 11v6 M10 11v6 M14 11v6 M19 11v6 M2 21h20',
    percent: 'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20 M8 16l8-8 M9 8a1 1 0 1 0 0 2 1 1 0 1 0 0-2 M15 14a1 1 0 1 0 0 2 1 1 0 1 0 0-2',
    database: 'M3 6a9 4 0 1 0 18 0 9 4 0 1 0-18 0 M3 6v12a9 4 0 0 0 18 0V6 M3 12a9 4 0 0 0 18 0',
    back: 'M10 5 3 12l7 7 M3 12h12a6 6 0 0 1 6 6',
    menu: 'M3 6h18 M3 12h18 M3 18h18',
    sidebar: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM15 4v16m-7-11 3 3-3 3',
    barn: 'M3 10 12 3l9 7v11H3z M9 21v-8h6v8 M8 8h8',
    bird: 'M16 7h3l2 2-3 1c0 5-3 9-8 9H4l3-4-3-4 6 1 2-5c1-2 3-2 4 0Z M9 19l-1 2 M13 19l1 2',
    stock: 'M3 6 12 2l9 4v12l-9 4-9-4z M3 6l9 4 9-4 M12 10v12 M7 4l10 4',
    daily: 'M8 4H5v17h14V4h-3 M8 2h8v5H8z M8 11h8 M8 15h8 M8 18h5',
    sale: 'M4 3h16v18l-4-2-4 2-4-2-4 2z M8 8h8 M8 12h8 M8 16h4',
    purchase: 'M3 4h3l3 12h10l2-8H7 M10 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0 M20 20a1 1 0 1 1-2 0 1 1 0 0 1 2 0',
    wallet: 'M3 6h18v15H3z M3 6V4l15-2v4 M15 12h6v5h-6z',
    chart: 'M3 3v18h18 M7 16v-4 M12 16V7 M17 16V4',
    settings:
      'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',
    audit: 'M8 3h9l4 4v14H4V3z M8 10h9 M8 14h9 M8 18h6',
    plus: 'M12 5v14 M5 12h14',
    download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
    upload: 'M5 14v7h14v-7 M12 3v12 M7 8l5-5 5 5',
    sortDown: 'M4 5h11M4 10h8M4 15h5M18 5v15m-4-4 4 4 4-4',
    sortUp: 'M4 5h5M4 10h8M4 15h11M18 20V4m-4 4 4-4 4 4',
    check: 'M4 12l5 5L20 6',
    alert: 'M12 3 2 21h20L12 3Z M12 9v5 M12 17h.01',
    arrow: 'M6 4l8 8-8 8',
    logout: 'M11 4H4v16h7 M10 12h11 M17 8l4 4-4 4',
    lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM12 14v3',
    calendar: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 15l3 3 5-5',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v6l4 2',
    calculator: 'M5 2h14v20H5z M8 5h8v4H8z M8 13h1 M15 13h1 M8 17h1 M15 17h1',
    close: 'M6 6l12 12 M18 6 6 18',
    box: 'M3 8h18v13H3z M2 3h20v5H2z M9 12h6',
    tree: 'M9 3h6v5H9z M3 16h6v5H3z M15 16h6v5h-6z M12 8v4m-6 4v-4h12v4',
    ruler: 'M3 15 15 3l6 6L9 21z M12 6l3 3 M9 9l2 2 M6 12l3 3',
    categories: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    convert: 'M3 7h18l-4-4m4 14H3l4 4',
    list: 'M4 5h1M4 12h1M4 19h1M9 5h11M9 12h11M9 19h11',
    cash: 'M2 5h20v14H2z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M5 12h.01 M19 12h.01',
    user: 'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M4 21v-2a8 8 0 0 1 16 0v2',
    help: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M9 8a3 3 0 1 1 4 3c-1 1-1 2-1 3 M12 17h.01',
  };
  const I = (k) =>
    `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[k] || icons.box}"/></svg>`;

  return { E, I, M, endMonth, F, SR, today, nextDay, monthName, N, Q };
}
