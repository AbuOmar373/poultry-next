import { farmPage, syncWorkspaceLinks } from '../../public/farm-routes.js';
import { mountPartyPicker } from './party-picker.js';
import { isProfessional } from '../accounts/_components/professional-menu.js';
import { professionalNavigation } from '../accounts/_components/professional-navigation.js';

export function createShell(ui) {
  const { model, root } = ui;
  const { owner, finance } = ui.permissions;
  const { today, I, E } = ui.format;
  const { locale, tr, languagePicker } = ui.i18n;
  const { writeURL, withPeriod, address, currentURL, navURL } = ui.routing;
  const { btn } = ui.widgets;

  function initialLetter(name) {
    if (!Intl.Segmenter) return Array.from(name)[0];
    return new Intl.Segmenter(model.language).segment(name).containing(0)?.segment;
  }
  function navItems() {
    return model.navigation.filter(([id]) =>
      id === 'subscription'
        ? owner()
        : finance() || ['dashboard', 'flocks', 'inventory', 'daily', 'settings'].includes(id),
    );
  }
  function regularNavigation(nav, jumpButton) {
    function navLink(id, label, icon, href = navURL(id)) {
      const active = model.page === id;
      return `<a href="${E(href)}" class="${active ? 'active' : ''}" data-action="nav" data-value="${id}" ${active ? 'aria-current="page"' : ''}>${I(icon)}${E(label)}</a>`;
    }
    let navButtons = nav.map(([id, label, icon]) => navLink(id, label, icon)).join('');
    if (finance()) navButtons += navLink('professional', tr('متقدم'), 'calculator', navURL('accounts', 'professional'));
    return {
      desktop: `<div class="nav-label">${tr('مساحة العمل')}</div><nav class="nav">${navButtons}</nav>`,
      mobile: `<nav class="mobile-nav">${jumpButton}${navButtons}</nav>`,
    };
  }
  // Native month inputs follow the browser's language instead of the app's.
  function periodPicker() {
    const year = Number(model.month.slice(0, 4));
    const first = model.state.start.slice(0, 7);
    const last = model.mode === 'live' ? today().slice(0, 7) : '2099-12';
    const names = new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC' });
    const months = Array.from({ length: 12 }, (_, i) => {
      const value = year + '-' + String(i + 1).padStart(2, '0');
      return `<option value="${value}" ${model.month === value ? 'selected' : ''} ${value < first || value > last ? 'disabled' : ''}>${names.format(Date.UTC(year, i, 1))}</option>`;
    });
    const years = [];
    for (let y = Number(first.slice(0, 4)); y <= Number(last.slice(0, 4)); y++) {
      years.push(`<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`);
    }
    return `<div class="period-picker">
      <select id="month" class="select-top" aria-label="${tr('شهر التقرير')}">${months.join('')}</select>
      <select id="year" class="select-top" aria-label="${tr('سنة التقرير')}">${years.join('')}</select>
    </div>`;
  }
  function draw() {
    if (ui.signal.aborted || !model.user || !model.state) return;
    const nav = navItems();
    if (!nav.some(([id]) => id === model.page)) model.page = 'dashboard';
    if (model.ledgerAccount && !Object.hasOwn(model.state.accounts ?? {}, model.ledgerAccount)) model.ledgerAccount = '';
    if (model.flockFilter && !model.state.report.flocks.some((row) => row.flock === model.flockFilter)) model.flockFilter = '';
    // The master editors already encode their record, list filters and tab.
    // Keep those details when the period changes or a live update redraws the screen.
    writeURL(ui.masters.masterDesks[model.page] && farmPage(location.pathname) === model.page ? withPeriod(address()) : currentURL());
    const jumpButton = `<button type="button" data-jump class="jump-search" aria-label="${tr('البحث السريع')}"
      aria-keyshortcuts="Control+k Meta+k">${I('search')}<span>${tr('البحث السريع')}</span><kbd dir="ltr">${/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd></button>`;
    const professional = model.page === 'accounts' && isProfessional(model.accountingPath);
    const navigation = professional ? professionalNavigation(ui, jumpButton) : regularNavigation(nav, jumpButton);
    if (model.page !== 'subscription') model.renewalLog = null;
    const decision = model.page !== 'subscription' && owner() ? ui.subscription.latestRenewal(model.state.subscription, false) : '';
    const sectionView = ui.masters.masterDesks[model.page] ?? ui[model.page];
    const body = decision + sectionView.render();
    const farmControls =
      model.page === 'subscription'
        ? ''
        : `<label class="screen-reader-only" for="mode">${tr('وضع العمل')}</label><select id="mode" class="select-top"><option value="demo" ${model.mode === 'demo' ? 'selected' : ''}>${tr('وضع التدريب')}</option><option value="live" ${model.mode === 'live' ? 'selected' : ''}>${tr('مزرعتي الفعلية')}</option></select>${periodPicker()}`;
    ui.render({
      kind: 'workspace',
      page: model.page,
      sidebar: `<div class="brand"><div class="brandmark">${I('egg')}</div><div><b>${tr('بيّاض')}</b><small>${tr('إدارة وتكاليف المزرعة')}</small></div></div>${jumpButton}${navigation.desktop}<div class="side-bottom"><strong>${tr('رمز المزرعة')} <bdi id="tenant-code" dir="ltr">${E(model.user.tenant)}</bdi></strong><bdi>${E(model.user.name)}</bdi> · ${E(model.ROLE[model.user.role])}</div>`,
      controls: `<div class="topbar"><div class="titleline"><div class="brandmark" style="display:none">${I('egg')}</div>${E(model.state.name)}</div><div class="top-actions">${languagePicker()}${farmControls}<bdi class="mobile-tenant" dir="ltr" title="${tr('رمز المزرعة')} · ${E(model.user.tenant)}">${E(model.user.tenant)}</bdi><div class="userbox"><div class="avatar">${E(initialLetter(model.user.name))}</div><span class="caption">${E(model.ROLE[model.user.role])}</span></div>${btn('', 'logout', '', 'icon-only ghost', 'logout')}</div></div>${navigation.mobile}`,
      content: `${ui.subscription.subscriptionAlert()}${body}<footer class="footer">${tr('بيّاض · التقارير إدارية وليست قوائم نظامية معتمدة.')}</footer>`,
    });
    if (ui.masters.masterDesks[model.page]) {
      mountPartyPicker(root.querySelector('.workspace'), model.state, tr);
      ui.masters.masterDesks[model.page].mounted?.();
      syncWorkspaceLinks(root.querySelector('.workspace'));
    }
    const mobileNav = root.querySelector('.mobile-nav');
    const current = mobileNav.querySelector('.active');
    if (professional) {
      const sidebar = root.querySelector('.sidebar');
      const selected = sidebar.querySelector('[aria-current="page"]');
      if (sidebar.clientHeight && selected) {
        sidebar.scrollTop = Math.max(0, selected.offsetTop + selected.offsetHeight + 12 - sidebar.clientHeight);
      }
    } else if (mobileNav.clientWidth) mobileNav.scrollLeft = current.offsetLeft - mobileNav.offsetLeft -
      (mobileNav.clientWidth - current.offsetWidth) / 2;
    const title = nav.find(([id]) => id === model.page)[1];
    const section = root.querySelector('.workspace .tabs [data-action="report-tab"].active, .workspace .item-crumbs h1, .workspace .translations h1, .workspace .acc-detail h1');
    const detail = model.translationView ? tr('إدارة ترجمات المدخلات') : section?.textContent.trim() || navigation.title;
    document.title = [detail, title, tr('بيّاض')].filter(Boolean).join(' | ');
    if (root.querySelector('.monthly-edition') && model.state.monthlyReports.some(r => r.pdfStatus === 'pending'))
      ui.monthly.watchMonthlyFiles(model.state, root.querySelector('.workspace'));
    // Submission and decisions update the subscription version. Reading a
    // notification or changing the UI language reuses the same history.
    if (model.page === 'subscription') {
      if (model.renewalLog?.version !== model.state.subscription.version) ui.history.loadRenewalLog(model.renewalLog?.number);
      else ui.history.updateRenewalControls();
    }
  }

  return { draw, navItems };
}
