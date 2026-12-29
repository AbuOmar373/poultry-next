import { installMobileSheets } from './mobile-sheets.js';

// A destination picked from a menu takes its place in history.
export function pushPage(url, state = null) {
  history[history.state?.farmOverlay ? 'replaceState' : 'pushState'](state, '', url);
}

// Track menus and multi-select lists, leaving ordinary expandable report sections alone.
const menus = 'details.userbox, .item-add details, details[data-dash-menu], details.gl-multi';
const popups = '#choice-popup, #record-preview';
const confirmations = '#cancel-form, #decline-form';

function dismiss(layer) {
  if (layer.matches('details')) {
    layer.open = false;
    layer.querySelector('summary').focus({ preventScroll: true });
  } else if (layer.matches(popups)) {
    layer.dispatchEvent(new Event('dismiss'));
  } else {
    // Respect the same cancellation guards as Escape, including imports in progress.
    if (layer.requestClose) layer.requestClose();
    else if (layer.dispatchEvent(new Event('cancel', { cancelable: true }))) layer.close();
  }
}

export function installMobileBack(root, signal, openDrawer) {
  const mobile = window.matchMedia('(max-width: 720px)');
  const hideKeyboard = installMobileSheets(mobile, signal, dismiss);
  let stack = [];
  let entryURL;
  let adminFrom;
  let returning = false;

  function top() {
    if (!mobile.matches) return;
    const layers = [...root.querySelectorAll(`dialog[open], :is(${menus})[open], ${popups}`)].filter(node => {
      if (node.closest('dialog:not([open]), details:not([open]), [hidden]')) return false;
      if (node.matches('.mobile-drawer.dragging') && !stack.includes(node)) return false;
      // Admin editors opened from the list have their own route. Their inner
      // confirmation screens still close independently of the editor.
      if (node.matches('#adm-dialog[data-route]') && history.state?.adminFrom)
        return node.querySelector(`:is(${confirmations}):not([hidden])`);
      return true;
    });
    const advanced = document.querySelector('#choice-advanced[open]');
    if (advanced) layers.push(advanced);
    const picker = document.querySelector('body > #choice-popup[open]');
    if (picker) layers.push(picker);
    // Linked editors can be inserted before their parent in the DOM.
    stack = stack.filter(layer => layers.includes(layer));
    for (const layer of layers) if (!stack.includes(layer)) stack.push(layer);
    return stack.at(-1);
  }

  // One same-URL entry protects the page. Re-arm it after Back if a parent
  // remains, without putting any form values in the browser's history.
  function sync() {
    if (signal.aborted || returning) return;
    adminFrom = history.state?.adminFrom;
    const layer = top();
    if (layer) {
      if (!history.state?.farmOverlay) {
        const farmOverlay = layer.matches('.mobile-drawer') ? 'drawer' : 'popup';
        history.pushState({ ...history.state, farmOverlay }, '');
      }
      entryURL = location.href;
    } else if (history.state?.farmOverlay) {
      entryURL = location.href;
      returning = true;
      history.back();
    } else {
      entryURL = undefined;
    }
  }

  function handlePopState() {
    const samePage = entryURL === location.href;
    const manual = returning;
    returning = false;
    entryURL = undefined;
    if (history.state?.farmOverlay) {
      if (history.state.farmOverlay === 'drawer' && mobile.matches && root.querySelector('#mobile-navigation'))
        openDrawer?.();
      sync();
      return true;
    }
    if (!samePage) {
      // A routed admin editor uses its own URL instead of a same-page
      // overlay. Restore that entry without rebuilding the unsaved form.
      if (adminFrom !== location.pathname + location.search) return false;
      const editor = root.querySelector('#adm-dialog[open][data-route]');
      if (!hideKeyboard(editor)) return false;
      history.pushState({ adminFrom }, '', editor.dataset.route);
      return true;
    }
    const layer = top();
    if (!manual && layer && !hideKeyboard(layer)) dismiss(layer);
    sync();
    return true;
  }

  // Some phones send a native dialog cancel before traversing history.
  // A picker above that dialog should consume the request first.
  document.addEventListener('cancel', event => {
    if (!event.target.matches('dialog')) return;
    const layer = top();
    if (event.cancelable && hideKeyboard(layer ?? event.target)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!layer || layer === event.target || !event.target.contains(layer)) return;
    event.preventDefault();
    event.stopPropagation();
    dismiss(layer);
  }, { signal, capture: true });

  const observer = new MutationObserver(changes => {
    if (stack.some(layer => !layer.isConnected) || changes.some(change => {
      if (change.type === 'attributes') return change.target.matches(`dialog, details, ${confirmations}`);
      return [...change.addedNodes].some(node => node.matches?.(popups));
    })) sync();
  });
  function watch() {
    // Advanced search lives outside the app root so that nested forms stay independent.
    if (mobile.matches) {
      observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open', 'hidden'] });
    } else {
      observer.disconnect();
      stack = [];
    }
    sync();
  }
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  mobile.addEventListener('change', watch, { signal });
  watch();
  // A confirmed action may navigate immediately. Let a manual close finish
  // consuming its temporary entry before the action writes a new URL.
  function settled() {
    if (returning) return new Promise(resolve => window.addEventListener('popstate', resolve, { once: true, signal }));
  }
  return { mobile, sync, handlePopState, settled };
}
