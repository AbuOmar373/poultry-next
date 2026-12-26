import { accountingURL } from './workspace.js';
import { professionalSelection } from './professional-menu.js';

export function professionalNavigation(ui, jumpButton) {
  const { E, I } = ui.format;
  const { tr } = ui.i18n;
  const { navURL, withPeriod } = ui.routing;
  const { main, groups, group, current } = professionalSelection(ui.model.accountingPath, tr);
  const label = E(tr('الحسابات'));
  function link(item) {
    const filters = item.section ? { section: item.section } : {};
    const href = withPeriod(accountingURL(item.view, filters, true));
    const active = current === item ? ' class="active" aria-current="page"' : '';
    return `<a href="${E(href)}" data-action="acc-link"${active}>${item.icon ? I(item.icon) : ''}${E(item.label)}</a>`;
  }
  const sections = groups.map(item => `<details class="acc-nav-group" data-group="${item.id}"${item === group ? ' open' : ''}>
    <summary>${I(item.icon)}${E(item.label)}${I('arrow')}</summary>
    <div>${item.links.map(link).join('')}</div>
  </details>`).join('');
  const back = `<a class="acc-nav-back" href="${E(navURL('dashboard'))}" data-action="nav" data-value="dashboard">
    ${I('back')}${E(tr('العودة للنظام العادي'))}</a>`;
  const menu = `<nav class="nav professional-nav" aria-label="${label}">${main.map(link).join('')}${sections}${back}</nav>`;
  return {
    desktop: `<div class="nav-label acc-nav-label">${label}</div>${menu}`,
    mobile: `<div class="mobile-nav professional-mobile">${jumpButton}
      <details class="acc-nav-toggle">
        <summary>${I('menu')}<strong>${label}</strong><span>${E(current?.label)}</span>${I('arrow')}</summary>
        ${menu}
      </details></div>`,
    title: current?.label,
  };
}

// The mobile menu is collapsed after navigation. Once it has a layout, reveal
// the active entry without scrolling the report underneath the menu.
export function revealProfessionalLink({ target }) {
  if (!target.open || !target.matches('.acc-nav-toggle, .acc-nav-group')) return;
  const menu = target.closest('.sidebar') ?? target.closest('.professional-mobile')?.querySelector('.professional-nav');
  if (!menu?.clientHeight) return;
  const selected = target.querySelector('[aria-current="page"]');
  const focus = selected ?? target.querySelector('a');
  if (!focus) return;
  const bounds = menu.getBoundingClientRect();
  const row = focus.getBoundingClientRect();
  if (row.bottom > bounds.bottom || row.top < bounds.top) {
    menu.scrollTop += row.top - bounds.top - (menu.clientHeight - row.height) / 2;
  }
}
