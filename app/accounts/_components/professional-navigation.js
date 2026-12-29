import { accountingURL } from './workspace.js';
import { professionalSelection } from './professional-menu.js';

export function professionalNavigation(ui) {
  const { E, I } = ui.format;
  const { tr } = ui.i18n;
  const { navURL, withPeriod } = ui.routing;
  const { main, groups, group, current } = professionalSelection(ui.model.accountingPath, tr);
  const label = E(tr('الحسابات'));
  function link(item) {
    const filters = item.section ? { section: item.section } : {};
    const href = withPeriod(accountingURL(item.view, filters, true));
    const active = current === item ? ' class="active" aria-current="page"' : '';
    return `<a href="${E(href)}" data-action="acc-link" aria-label="${E(item.label)}"${active}>${item.icon ? I(item.icon) : ''}<span>${E(item.label)}</span></a>`;
  }
  const sections = groups.map(item => `<details class="acc-nav-group" data-group="${item.id}"${item === group ? ' open' : ''}>
    <summary aria-label="${E(item.label)}">${I(item.icon)}<span>${E(item.label)}</span>${I('arrow')}</summary>
    <div>${item.links.map(link).join('')}</div>
  </details>`).join('');
  const backLabel = E(tr('العودة للنظام العادي'));
  const back = `<a class="acc-nav-back" href="${E(navURL('dashboard'))}" data-action="nav" data-value="dashboard" aria-label="${backLabel}">
    ${I('back')}<span>${backLabel}</span></a>`;
  const menu = `<nav class="nav professional-nav" aria-label="${label}">${main.map(link).join('')}${sections}${back}</nav>`;
  return {
    html: `<div class="nav-label acc-nav-label">${label}</div>${menu}`,
    title: current?.label,
  };
}

// Scroll only the navigation pane, leaving the report underneath in place.
export function revealNavigationLink(focus) {
  const menu = focus?.closest('.sidebar, .mobile-drawer-body');
  if (!menu?.clientHeight || !focus.clientHeight) return;
  const bounds = menu.getBoundingClientRect();
  const row = focus.getBoundingClientRect();
  if (row.bottom > bounds.bottom || row.top < bounds.top) {
    menu.scrollTop += row.top - bounds.top - (menu.clientHeight - row.height) / 2;
  }
}
