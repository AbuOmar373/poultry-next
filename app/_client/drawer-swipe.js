const edgeWidth = 24;
const swipeDistance = 56;

export function installDrawerSwipe({ root, shell, signal }, mobile, onOpen) {
  let swipe;

  function finish(commit = false) {
    if (!swipe) return;
    const { drawer, opening, dragging } = swipe;
    swipe = null;
    root.removeEventListener('touchmove', move);
    if (!dragging) return;
    drawer.classList.remove('dragging');
    drawer.style.removeProperty('--drawer-progress');
    const keepOpen = commit ? opening : !opening;
    if (!keepOpen) drawer.close();
    else if (opening && drawer.open && drawer.isConnected) onOpen();
  }

  function start(event) {
    finish();
    if (!mobile.matches || event.touches.length !== 1 || window.visualViewport?.scale > 1) return;
    const drawer = root.querySelector('#mobile-navigation');
    if (!drawer) return;
    const { clientX: x, clientY: y } = event.touches[0];
    const right = document.documentElement.dir === 'rtl';
    if (!drawer.open && (right ? window.innerWidth - x : x) > edgeWidth) return;
    if (event.target.closest('input, textarea, select, [contenteditable], canvas') ||
        root.querySelector('dialog[open]:not(.mobile-drawer), .choice-popup')) return;

    // Positive distance always means moving toward the opposite drawer state.
    const inward = right ? -1 : 1;
    const direction = drawer.open ? -inward : inward;
    swipe = { drawer, x, y, direction, opening: !drawer.open };
    root.addEventListener('touchmove', move, { passive: false, signal });
  }

  function move(event) {
    const { drawer, opening, direction, x, y } = swipe;
    if (!drawer.isConnected || event.touches.length !== 1) return finish();
    const point = event.touches[0];
    const distance = (point.clientX - x) * direction;
    if (!swipe.dragging) {
      // Leave taps, vertical scrolling and swipes in the other direction to the browser.
      const vertical = Math.abs(point.clientY - y);
      if (Math.max(Math.abs(distance), vertical) < 8) return;
      if (distance <= vertical * 1.4) return finish();
      swipe.dragging = true;
      drawer.classList.add('dragging');
      if (opening) shell.openMobileMenu();
      swipe.width = drawer.offsetWidth;
    }
    // A swipe that stops momentum scrolling can still move the drawer.
    if (event.cancelable) event.preventDefault();
    const fraction = Math.max(0, Math.min(1, distance / swipe.width));
    drawer.style.setProperty('--drawer-progress', opening ? fraction : 1 - fraction);
  }

  function end(event) {
    if (!swipe?.dragging) return finish();
    if (event.cancelable) event.preventDefault();
    const point = event.changedTouches[0];
    const distance = (point.clientX - swipe.x) * swipe.direction;
    finish(distance >= swipeDistance && distance > Math.abs(point.clientY - swipe.y));
  }

  root.addEventListener('touchstart', start, { passive: true, signal });
  root.addEventListener('touchend', end, { passive: false, signal });
  root.addEventListener('touchcancel', () => finish(), { signal });
  mobile.addEventListener('change', () => finish(), { signal });
}
