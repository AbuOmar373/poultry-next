export function createLocaleSync(ui) {
  const { model, root } = ui;
  const { languages, loadMessages, rememberLanguage, tr } = ui.i18n;
  const { loadView, captureWorkspace, showView, viewChanged } = ui.workspace;
  const { initial, endSession } = ui.session;
  const { toast } = ui.widgets;
  const { owner } = ui.permissions;

  async function switchLanguage(select) {
    const target = select.value;
    if (model.loading || (target === model.language && !select.dataset.userLanguage) || !Object.hasOwn(languages, target)) {
      select.value = model.language;
      return;
    }
    const login = root.querySelector('.login-card form');
    model.loading = true;
    root.inert = true;
    try {
      await loadMessages(target);
      // Stage the translated view before saving. A failed save leaves the
      // current language, data and drafts intact.
      const view = model.user && model.state ? await loadView(target) : null;
      if (model.user) {
        const saved = await ui.preferences.setLanguage(target);
        model.user.language = saved.language;
        const ownRow = view?.accounts.find((account) => account.username === model.user.username);
        if (ownRow) ownRow.language = saved.language;
      }
      const restore = view && captureWorkspace();
      rememberLanguage(target);
      document.querySelector('.toast')?.remove();
      if (login) {
        // Preserve drafts only in memory while rebuilding the current step.
        const selectedPlan = document.querySelector('#expired-renewal-form input[name=plan]:checked')?.value;
        ui.login.loginScreen(login.dataset.step, '', Number(login.dataset.resendAt));
        const next = document.getElementById(login.id);
        for (const input of login.querySelectorAll('input')) {
          const field = next.elements.namedItem(input.name);
          if (input.type === 'checkbox') field.checked = input.checked;
          else field.value = input.value;
        }
        if (login.elements.accountType) ui.login.showAccountChoice(next, login.elements.accountType.value);
        if (login.expiredSubscription) ui.plans.expiredOffer(next, login.expiredSubscription, selectedPlan);
      } else if (view) {
        showView(view);
        restore();
      } else await initial();
    } catch (err) {
      select.value = select.dataset.userLanguage ? (model.user?.language ?? '') : model.language;
      toast(tr('تعذر تغيير اللغة. حاول مرة أخرى.'), true);
    } finally {
      model.loading = false;
      root.inert = false;
      document.getElementById('language')?.focus({ preventScroll: true });
    }
  }

  // Events contain no user data. Re-read the signed-in account and its
  // authorized view, including on reconnect, and never POST in response.
  function watchLanguage() {
    model.stopLanguageUpdates?.();
    if (ui.signal.aborted) return;
    if (!model.user) return;
    const account = model.user;
    const updates = new AbortController();
    const { signal } = updates;
    let source,
      timer,
      stopped = false,
      running = false,
      pending = false,
      requested = 0,
      applied = 0;
    function invalidateView() {
      requested++;
      schedule();
    }
    window.addEventListener('online', invalidateView);
    model.stopLanguageUpdates = () => {
      stopped = true;
      updates.abort();
      window.removeEventListener('online', invalidateView);
      clearTimeout(timer);
      source?.close();
    };
    function schedule(delay = 0) {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(sync, delay);
    }
    function connect() {
      if (!window.EventSource) return schedule(2000);
      source = new EventSource('/api/language-events?tenant=' + encodeURIComponent(account.tenant));
      // The initial message arrives after the database listener is ready.
      // Cover edits between the first view request and subscription, and any
      // edits missed while this tab was disconnected.
      let initial = true;
      source.onmessage = () => {
        if (initial) invalidateView();
        else schedule();
        initial = false;
      };
      if (owner()) source.addEventListener('subscription', invalidateView);
      source.addEventListener('shipping', () => {
        if (model.state?.mode === 'live' && (model.page === 'stock' || model.page === 'audit')) invalidateView();
      });
      source.addEventListener('translations', ({ data }) => {
        if (data === 'live' || data === 'global') invalidateView();
      });
      source.addEventListener('user-languages', () => {
        if (owner() && model.page === 'settings') schedule();
      });
      source.onerror = () => {
        const wasConnected = !initial;
        initial = true;
        schedule(wasConnected ? 0 : 2000);
      };
    }
    async function sync() {
      if (stopped || model.user !== account) return;
      if (running) {
        pending = true;
        return;
      }
      if (model.loading || model.refreshing || !model.state || ui.masters.editingChoice()) return schedule(100);
      running = true;
      let retry;
      try {
        const revision = requested;
        const offline = !source || source.readyState !== EventSource.OPEN;
        const shell = root.querySelector('.shell');
        const session = await ui.auth.session({ signal });
        if (stopped || model.user !== account) return;
        if (session.user?.tenant !== account.tenant || session.user?.username !== account.username) {
          endSession();
          toast(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'), true);
          return;
        }
        if (source && source.readyState === EventSource.CLOSED) connect();
        const target = Object.hasOwn(languages, session.user.language) ? session.user.language : model.language;
        let view, listing;
        if (target !== model.language || revision !== applied || offline) {
          await loadMessages(target);
          view = await loadView(target, signal);
        } else if (owner() && model.page === 'settings' && !model.translationView) {
          listing = await ui.preferences.users({ signal });
        } else return;
        if (stopped || model.user !== account) return;
        // Navigation, a submission or a newer notification takes priority.
        if (pending || revision !== requested || model.loading || model.refreshing || ui.masters.editingChoice() || !shell?.isConnected) {
          retry = 80;
          return;
        }
        if (listing) return ui.settings.syncUserLanguageRows(listing);
        if (target !== model.language || viewChanged(view)) {
          // A carrier update can arrive while a key, parcel list or payment
          // confirmation is being edited. Never rebuild those forms in place.
          const shipping = document.querySelector('dialog[open] form[id^="stock-shipping-"]');
          if (shipping && target === model.language) {
            shipping.closest('dialog').addEventListener('close', invalidateView, { once: true, signal });
            return;
          }
          const restore = captureWorkspace();
          if (target !== model.language) {
            account.language = target;
            rememberLanguage(target);
          }
          showView(view);
          restore();
        }
        applied = revision;
      } catch {
        retry = 2000;
      } finally {
        running = false;
        if (pending) retry = 0;
        pending = false;
        if (retry !== undefined) schedule(retry);
        else if (!source || source.readyState !== EventSource.OPEN) schedule(2000);
      }
    }
    connect();
  }

  return { watchLanguage, switchLanguage };
}
