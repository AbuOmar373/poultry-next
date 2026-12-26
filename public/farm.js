import { monthlyReports } from './monthly-reports.js';
import { accountingPage, accountingSearch, accountingURL } from './accounting.js';
import { accountingDialog, accountingInput, accountingPayload, extraAccountingFields, invoiceAmount, settlementInput, suggestDueDate } from './accounting-forms.js';
import { openStatement } from './accounting-statement.js';
import { invoicePrint } from './accounting-invoice.js';
import { extensionTypes, extensionFor } from './accounting-extensions.js';
import { templateInput } from './accounting-setup.js';
import { createItemDesk } from './items.js';
import { createItemGroups, itemGroupCode } from './item-groups.js';
import { farmPage, farmRoute, pagePath, workspaceURL, syncWorkspaceLinks, loginStep } from './farm-routes.js';
import { adminReturnURL } from './admin-routes.js';
import { createStockUnits } from './stock-units.js';
import { formulaText } from './conversion-factors.js';
import { createUnitDesk, findUnit } from './units.js';
import { createCategoryDesk, unitsInCategoryURL } from './unit-categories.js';
import { createConversionDesk } from './unit-conversions.js';
import { createUnitCalculator } from './unit-calculator.js';
import { installChoiceSearch } from './choice-search.js';
import { installRecordLinks } from './record-links.js';
import { farmRecordPreview, recordTarget } from './record-target.js';
import { createLinkedMasters, linkedMasterKind } from './linked-masters.js';
import { jumpOptions, optionDetails, recordSearch } from './search-options.js';
import { matchesSearch } from './search-text.js';

(() => {
  'use strict';
  const root = document.getElementById('app');
  if (!root || root.dataset.started) return;
  root.dataset.started = 'yes';
  const languages = { ar: 'العربية', en: 'English', hi: 'हिन्दी' };
  let language = document.documentElement.lang;
  let messages;
  const tr = (key, params) => {
    const text = language === 'ar' ? key : (messages?.[key]?.[language === 'en' ? 0 : 1] ?? key);
    return params ? text.replace(/\{(\w+)\}/g, (_, name) => params[name]) : text;
  };
  const locale = () => ({ ar: 'ar-SA-u-ca-gregory-nu-latn', en: 'en-GB', hi: 'hi-IN' })[language];
  async function loadMessages(target) {
    if (target === 'ar' || messages) return;
    const version = new URL(import.meta.url).search;
    const files = await Promise.all(
      ['main', 'reports', 'forms', 'units', 'accounting'].map(async (name) => {
        const r = await fetch('/i18n/' + name + '.json' + (name === 'main' ? version : ''));
        if (!r.ok) throw Error('Dictionary unavailable');
        return r.json();
      }),
    );
    messages = Object.assign({}, ...files);
  }
  function languageOptions(selected) {
    return Object.entries(languages)
      .map(
        ([code, name]) =>
          `<option value="${code}" lang="${code}" dir="${code === 'ar' ? 'rtl' : 'ltr'}" ${code === selected ? 'selected' : ''}>${name}</option>`,
      )
      .join('');
  }
  function languagePicker() {
    return `<label class="language-picker">
 <svg viewBox="0 0 24 24" class="icon" aria-hidden="true"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>
 <select id="language" aria-label="${tr('اللغة')}" class="select-top">${languageOptions(language)}</select></label>`;
  }
  const entryLanguage = () => tr('لغة الإدخال') + ' · ' + languages[language];
  const translationHint = () =>
    tr('يُحدّث تعديل النص الأصلي الترجمات الآلية فقط. تحفظ التصحيحات اليدوية للغة المختارة.');
  function originLabel(origin) {
    if (origin === 'source') return tr('نص أصلي');
    if (origin === 'auto') return tr('ترجمة آلية قابلة للتعديل');
    if (origin === 'manual') return tr('نص محفوظ يدويًا');
    return '';
  }

  async function switchLanguage(select) {
    const target = select.value;
    if (loading || (target === language && !select.dataset.userLanguage) || !Object.hasOwn(languages, target)) {
      select.value = language;
      return;
    }
    const login = root.querySelector('.login-card form');
    loading = true;
    root.inert = true;
    try {
      await loadMessages(target);
      // Stage the translated view before saving. A failed save leaves the
      // current language, data and drafts intact.
      const view = user && state ? await loadView(target) : null;
      if (user) {
        const saved = await api('language', { method: 'POST', body: { language: target } });
        user.language = saved.language;
        const ownRow = view?.accounts.find((account) => account.username === user.username);
        if (ownRow) ownRow.language = saved.language;
      }
      const restore = view && captureWorkspace();
      rememberLanguage(target);
      document.querySelector('.toast')?.remove();
      if (login) {
        // Preserve drafts only in memory while rebuilding the current step.
        const selectedPlan = document.querySelector('#expired-renewal-form input[name=plan]:checked')?.value;
        loginScreen(login.dataset.step, '', Number(login.dataset.resendAt));
        const next = document.getElementById(login.id);
        for (const input of login.querySelectorAll('input')) {
          const field = next.elements.namedItem(input.name);
          if (input.type === 'checkbox') field.checked = input.checked;
          else field.value = input.value;
        }
        if (login.elements.accountType) showAccountChoice(next, login.elements.accountType.value);
        if (login.expiredSubscription) expiredOffer(next, login.expiredSubscription, selectedPlan);
      } else if (view) {
        showView(view);
        restore();
      } else await initial();
    } catch (err) {
      select.value = select.dataset.userLanguage ? (user?.language ?? '') : language;
      toast(tr('تعذر تغيير اللغة. حاول مرة أخرى.'), true);
    } finally {
      loading = false;
      root.inert = false;
      document.getElementById('language')?.focus({ preventScroll: true });
    }
  }

  // Events contain no user data. Re-read the signed-in account and its
  // authorized view, including on reconnect, and never POST in response.
  let stopLanguageUpdates;
  function watchLanguage() {
    stopLanguageUpdates?.();
    if (!user) return;
    const account = user;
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
    stopLanguageUpdates = () => {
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
      source.addEventListener('translations', ({ data }) => {
        if (data === mode || data === 'global') invalidateView();
      });
      source.addEventListener('user-languages', () => {
        if (owner() && page === 'settings') schedule();
      });
      source.onerror = () => {
        const wasConnected = !initial;
        initial = true;
        schedule(wasConnected ? 0 : 2000);
      };
    }
    async function sync() {
      if (stopped || user !== account) return;
      if (running) {
        pending = true;
        return;
      }
      if (loading || refreshing || !state || editingChoice()) return schedule(100);
      running = true;
      let retry;
      try {
        const revision = requested;
        const offline = !source || source.readyState !== EventSource.OPEN;
        const shell = root.querySelector('.shell');
        const session = await api('session', { signal });
        if (stopped || user !== account) return;
        if (session.user?.tenant !== account.tenant || session.user?.username !== account.username) {
          endSession();
          toast(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'), true);
          return;
        }
        if (source && source.readyState === EventSource.CLOSED) connect();
        const target = Object.hasOwn(languages, session.user.language) ? session.user.language : language;
        let view, listing;
        if (target !== language || revision !== applied || offline) {
          await loadMessages(target);
          view = await loadView(target, signal);
        } else if (owner() && page === 'settings' && !translationView) {
          listing = (await api('users', { signal })).users;
        } else return;
        if (stopped || user !== account) return;
        // Navigation, a submission or a newer notification takes priority.
        if (pending || revision !== requested || loading || refreshing || editingChoice() || !shell?.isConnected) {
          retry = 80;
          return;
        }
        if (listing) return syncUserLanguageRows(listing);
        if (target !== language || viewChanged(view)) {
          const restore = captureWorkspace();
          if (target !== language) {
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
  function endSession() {
    stopLanguageUpdates?.();
    stopLanguageUpdates = undefined;
    user = null;
    state = null;
    users = [];
    audit = [];
    renewalLog = null;
    renewalExport?.controller.abort();
    renewalExport = null;
    translationView = null;
    for (const desk of Object.values(masterDesks)) desk.reset();
    page = 'dashboard';
    mode = 'live';
    month = today().slice(0, 7);
    reportTab = 'cost';
    flockFilter = '';
    search = '';
    ledgerAccount = '';
    accountingPath = '/accounts';
    document.querySelector('.toast')?.remove();
    writeURL('/login');
    loginScreen();
  }

  // Capture at the last moment so typing during a fetch is included. Keep the
  // actual input nodes (including partially typed numbers) out of serialized HTML.
  function captureWorkspace() {
    const previousLanguage = language;
    const restoreItem = itemDesk.capture();
    const restoreGroup = groupDesk.capture();
    const restoreUnit = unitDesk.capture();
    const dirtyCategory = categoryDesk.dirty();
    const restoreConversion = conversionDesk.capture();
    const dialog = root.querySelector('dialog[open]');
    const calculator = dialog?.querySelector('#unit-calculator');
    const dialogScroll = dialog?.scrollTop;
    const editor = dialog?.querySelector('#translation-form');
    const editingAsset = dialog?.querySelector('#event-form[data-type="asset_edit"]');
    const restoreUnits = stockUnits.capture(dialog?.querySelector('#event-form'));
    const lineEditor = dialog?.querySelector('form[id^="acc-lines-"]');
    const restoreLines = lineEditor && extensionFor(lineEditor.id)?.capture?.(lineEditor);
    const previousPlan = dialog?.querySelector('#renewal-form input[name=plan]:checked');
    const active = document.activeElement;
    const selection =
      active?.selectionStart != null
        ? [active.selectionStart, active.selectionEnd, active.selectionDirection]
        : null;
    const controls = [
      ...root.querySelectorAll(':is(#settings-form, #item-form[data-dirty], #group-form[data-dirty], #unit-form[data-dirty], #category-form[data-dirty], dialog[open] form) :is(input,textarea,select)'),
    ].map((field) => ({
      field,
      formId: field.form.id,
      focused: active === field,
    }));
    const query = root.querySelector('#search, #translation-search');
    const confirmed = root.querySelector('#closeConfirm')?.checked;
    const y = window.scrollY;
    return () => {
      const latest = editor && translationView?.rows.find((row) => translationKey(row) === editor.dataset.record);
      if (latest && !latest.locked) {
        openDialog('edit-translation', editor.dataset.record, latest);
        // Untouched fields show the new values. A draft still belongs to the
        // original version and must pass the server's concurrency check.
        if (
          editor.dataset.version !== latest.version &&
          controls.some(({ field, formId }) => formId === 'translation-form' && field.value !== field.defaultValue)
        ) {
          const next = document.getElementById('translation-form');
          next.dataset.version = editor.dataset.version;
          next.querySelector('.form-error').textContent = tr(
            'عدّل مستخدم آخر هذا النص. انسخ مسودتك ثم أعد فتح المحرّر لمراجعة التعديل.',
          );
        }
      } else if (!calculator) dialog?.reopen();
      let focus = active?.id && !active.form ? document.getElementById(active.id) : null;
      const renewal = document.getElementById('renewal-form');
      if (renewal) {
        // Restore only the exact offer the owner reviewed. Never silently
        // switch a selection to a different price, duration or feature set.
        const choices = [...renewal.querySelectorAll('input[name=plan]')];
        const choice = choices.find(
          (input) => input.value === previousPlan?.value && input.dataset.version === previousPlan.dataset.version,
        );
        for (const input of choices) input.checked = input === choice;
        if (previousPlan === active && choice) focus = choice;
        if (!choice) {
          renewal.querySelector('.form-error').textContent = tr(
            'تغيّرت الباقات المتاحة. راجع التفاصيل واختر باقة من جديد.',
          );
          renewal.querySelector('button[type=submit]').disabled = true;
          focus = choices[0];
        }
      }
      for (const { field, formId, focused } of controls) {
        if (formId === 'renewal-form' || (formId === 'item-form' && ['factor', 'altUnit'].includes(field.name))) continue;
        const next = document.getElementById(formId)?.elements.namedItem(field.name);
        if (!next) continue;
        if (focused) focus = next;
        if (formId === 'input-text-form' ||
            (formId === 'item-form' && next.form.dataset.original && ['name','unit'].includes(field.name)) ||
            (field.name === 'name' && (formId === 'settings-form' || next.form.dataset.type === 'asset_edit'))) {
          // The loaded value belongs to a different language. Keep drafts only
          // for the lifetime of this editor, including when a session switches remotely.
          const drafts = field.languageDrafts ?? new Map();
          if (field.value !== field.defaultValue) drafts.set(previousLanguage, field.value);
          else drafts.delete(previousLanguage);
          next.languageDrafts = drafts;
          if (drafts.has(language)) next.value = drafts.get(language);
        } else if (field.type === 'checkbox') {
          next.checked = field.checked;
        } else if (field.tagName === 'SELECT') {
          next.value = field.value;
        } else if (field.value !== field.defaultValue || field.validity.badInput || field.name === 'ref') {
          field.setCustomValidity('');
          next.replaceWith(field);
          if (focused) focus = field;
        }
      }
      restoreItem();
      restoreGroup?.();
      restoreUnit?.();
      const category = document.getElementById('category-form');
      if (dirtyCategory && category) category.dataset.dirty = 'yes';
      restoreConversion?.();
      // Rebuild dependent choices only after the underlying draft is restored.
      if (calculator) {
        dialog.reopen();
        if (calculator.contains(active)) focus = document.getElementById(active.id);
      }
      if (query) {
        const input = document.getElementById(query.id);
        if (input) input.value = query.value;
      }
      if (focus) {
        focus.focus({ preventScroll: true });
        if (selection && focus.selectionStart != null) focus.setSelectionRange(...selection);
      }
      if (confirmed && root.querySelector('#closeConfirm')) root.querySelector('#closeConfirm').checked = true;
      if (dialog) {
        const form = document.getElementById('event-form');
        if (editingAsset && form && editingAsset.dataset.previousRef !== form.dataset.previousRef) {
          // Never attach a draft to an unseen revision after a live update.
          form.dataset.previousRef = editingAsset.dataset.previousRef;
          form.querySelector('button[type=submit]').disabled = true;
          form.querySelector('.form-error').textContent = tr('تغيّرت بيانات الأصل. انسخ مسودتك ثم أعد فتح الأصل لمراجعة التعديل.');
        }
        updateAssetForm(form);
        const first = root.querySelector('dialog[open] form[id^="acc-"] [name]');
        if (first) accountingInput(first, accountingContext());
        if (first?.form.id.startsWith('acc-collections-')) first.form.dispatchEvent(new Event('draft-restored'));
        restoreUnits?.(form);
        restoreLines?.();
        settlementInput(form, accountingContext());
        dailyPreview();
        document.getElementById('dialog').scrollTop = dialogScroll;
      }
      window.scrollTo(0, y);
    };
  }

  function rememberLanguage(target) {
    setLanguage(target);
    document.cookie = 'farmLanguage=' + language + '; Path=/; Max-Age=31536000; SameSite=Lax';
  }

  async function useAccount(account) {
    stopLanguageUpdates?.();
    user = account;
    if (!user?.language || user.language === language) return;
    try {
      await loadMessages(user.language);
      rememberLanguage(user.language);
    } catch {
      // A missing dictionary must never overwrite the stored preference.
      toast(tr('تعذر تغيير اللغة. حاول مرة أخرى.'), true);
    }
  }

  const E = (x) =>
    String(x ?? '').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    );
  const F = (v, d = 0) =>
    v == null ? '—' : Number(v).toLocaleString(locale(), { minimumFractionDigits: d, maximumFractionDigits: d });
  const N = (v, d = 0) => `<span class="num">${E(F(v, d))}</span>`;
  const M = (v) => (v == null ? '—' : N(v / 100, 2)),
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
    languages: 'M3 5h12M9 2v3M6 8c1 3 4 6 7 7M13 5c-1 5-5 10-10 12M13 21l4-11 4 11M14.5 17h5',
    mail: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 6l9 7 9-7',
    edit: 'm14 5 5 5M4 20l5-1L21 7l-4-4L5 15Z',
    sparkle: 'M10 4 12 10 18 12 12 14 10 20 8 14 2 12 8 10ZM19 2v5M16.5 4.5h5',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
    refresh: 'M20 10a8 8 0 0 0-14-3L3 10m0-6v6h6m-5 4a8 8 0 0 0 14 3l3-3m0 6v-6h-6',
    egg: 'M12 3c-4 0-8 7-8 12a8 8 0 1 0 16 0c0-5-4-12-8-12Z M8 15l3-3 3 2 3-4',
    dashboard: 'M3 3h8v8H3z M14 3h7v5h-7z M3 14h8v7H3z M14 11h7v10h-7z',
    barn: 'M3 10 12 3l9 7v11H3z M9 21v-8h6v8 M8 8h8',
    bird: 'M16 7h3l2 2-3 1c0 5-3 9-8 9H4l3-4-3-4 6 1 2-5c1-2 3-2 4 0Z M9 19l-1 2 M13 19l1 2',
    stock: 'M3 6 12 2l9 4v12l-9 4-9-4z M3 6l9 4 9-4 M12 10v12 M7 4l10 4',
    daily: 'M8 4H5v17h14V4h-3 M8 2h8v5H8z M8 11h8 M8 15h8 M8 18h5',
    sale: 'M4 3h16v18l-4-2-4 2-4-2-4 2z M8 8h8 M8 12h8 M8 16h4',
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

  let TYPE, COST, GROUP, ROLE, navigation;
  function setLanguage(next) {
    language = next;
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
    document.title = tr('بيّاض') + ' | ' + tr('إدارة وتكاليف المزرعة');
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute('content', tr('إدارة مزارع الدجاج البياض ومتابعة الإنتاج والتكاليف'));
    TYPE = {
      ...extensionTypes(tr),
      journal: tr('قيد يومية'),
      reverse_journal: tr('عكس قيد يومية'),
      clearance: tr('مطابقة بنكية'),
      return_item: tr('مرتجع صنف'),
      capital: tr('تمويل المالك'),
      draw: tr('مسحوبات المالك'),
      asset: tr('شراء أصل / إنشاء'),
      asset_edit: tr('تعديل أصل'),
      asset_add: tr('تكلفة إنشاء إضافية'),
      asset_ready: tr('اعتماد أصل جاهز'),
      flock: tr('استلام قطيع'),
      ready: tr('بدء الإنتاج'),
      mortality: tr('نفوق في التربية'),
      daily: tr('إنتاج يومي ونفوق'),
      purchase: tr('شراء مواد'),
      consume: tr('استهلاك فعلي'),
      transfer: tr('نقل مخزني'),
      waste: tr('تلف مواد'),
      adjust: tr('جرد مادة'),
      egg_waste: tr('تلف بيض مخزن'),
      expense: tr('استحقاق مصروف'),
      sale: tr('فاتورة بيع'),
      dispose: tr('استبعاد كامل القطيع'),
      pay: tr('سداد مستحق'),
      receive: tr('قبض فاتورة'),
      open_cash: tr('افتتاح النقدية'),
      open_stock: tr('افتتاح مادة'),
      open_flock: tr('افتتاح قطيع'),
      open_egg: tr('افتتاح بيض'),
      open_asset: tr('افتتاح أصل'),
      open_due: tr('افتتاح ذمة'),
    };
    COST = {
      feed: tr('الأعلاف'),
      medicine: tr('الأدوية'),
      packing: tr('التعبئة'),
      other: tr('مواد أخرى'),
      wages: tr('الأجور'),
      services: tr('الخدمات'),
      depreciation: tr('إهلاك الأصول'),
      flockLoad: tr('تحميل تهيئة القطيع'),
      chicks: tr('شراء الصيصان ونقلها'),
      opening: tr('رصيد تربية افتتاحي'),
    };
    GROUP = { feed: tr('أعلاف'), medicine: tr('أدوية'), packing: tr('تعبئة'), other: tr('مواد أخرى') };
    ROLE = {
      owner: tr('مالك / مدير'),
      accountant: tr('محاسب'),
      warehouse: tr('أمين مستودع'),
      worker: tr('عامل حظيرة'),
    };
    navigation = [
      ['dashboard', tr('لوحة التحكم'), 'dashboard'],
      ['assets', tr('الحظائر والأصول'), 'barn'],
      ['flocks', tr('القطعان'), 'bird'],
      ['inventory', tr('المشتريات والمخزون'), 'stock'],
      ['items', tr('الأصناف'), 'box'],
      ['item-groups', tr('مجموعات الأصناف'), 'tree'],
      ['units', tr('وحدات القياس'), 'ruler'],
      ['unit-categories', tr('فئات وحدات القياس'), 'categories'],
      ['unit-conversions', tr('معاملات التحويل'), 'convert'],
      ['daily', tr('الإنتاج اليومي'), 'daily'],
      ['sales', tr('المبيعات'), 'sale'],
      ['accounts', tr('المحاسبة'), 'wallet'],
      ['reports', tr('التقارير والإقفال'), 'chart'],
      ['audit', tr('السجل والتدقيق'), 'audit'],
      ['subscription', tr('اشتراك المزرعة'), 'calendar'],
      ['settings', tr('الإعدادات'), 'settings'],
    ];
  }
  let user = null,
    state = null,
    mode = 'live',
    month = today().slice(0, 7),
    page = 'dashboard',
    accountingPath = '/accounts',
    reportTab = 'cost',
    flockFilter = '',
    ledgerAccount = '',
    search = '',
    audit = [],
    users = [],
    renewalLog = null,
    renewalExport = null,
    translationView = null,
    toastTimer = null,
    refreshing = 0,
    loading = false;
  const finance = () => user && ['owner', 'accountant'].includes(user.role);
  const owner = () => user?.role === 'owner';
  const wh = () => finance() || user?.role === 'warehouse';
  const eventTypes = () =>
    finance()
      ? Object.keys(TYPE)
      : wh()
        ? ['daily', 'mortality', 'consume', 'egg_waste', 'purchase', 'transfer', 'waste', 'adjust']
        : ['daily', 'mortality', 'consume', 'egg_waste'];
  const btn = (label, action, value = '', kind = '', ico = '') => {
    const href = action === 'nav' ? navURL(value)
      : action === 'translations' ? withPeriod('/settings?view=translations')
      : action === 'back-settings' ? navURL('settings')
      : ['register', 'login', 'forgot-password'].includes(action) ? loginURL(action) : null;
    const tag = href ? 'a' : 'button';
    return `<${tag} ${href ? 'href="' + E(href) + '"' : 'type="button"'} class="btn ${E(kind)}" ${action === 'logout' ? 'aria-label="' + tr('تسجيل الخروج') + '"' : ''} data-action="${E(action)}" data-value="${E(value)}">${ico ? I(ico) : ''}${E(label)}</${tag}>`;
  };
  const eventBtn = (t, label = TYPE[t], kind = '', ico = 'plus') =>
    eventTypes().includes(t) ? btn(label, 'event', t, kind, ico) : '';
  const pill = (label, cls = 'neutral') => `<span class="pill ${cls}">${E(label)}</span>`;
  const panel = (title, sub, body, actions = '') =>
    `<section class="panel"><div class="panel-header"><div><h2>${E(title)}</h2>${sub ? `<p>${E(sub)}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</div>${body}</section>`;
  const header = (title, sub, actions = '') =>
    `<header class="page-head"><div><h1>${E(title)}</h1><p>${E(sub)}</p></div><div class="actions">${actions}</div></header>`;
  const empty = (msg = tr('لا توجد حركات في الفترة'), hint = tr('أضف حركة جديدة من الأزرار أعلاه.')) =>
    `<div class="empty">${I('box')}<strong>${E(msg)}</strong>${E(hint)}</div>`;
  const table = (heads, rows, options = {}) =>
    rows.length
      ? `<div class="table-wrap"><table class="${options.compact ? 'compact' : ''}"><thead><tr>${heads.map((h) => `<th scope="col">${E(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c ?? '—'}</td>`).join('')}</tr>`).join('')}${options.total ? `<tr class="total">${options.total.map((c) => `<td>${c}</td>`).join('')}</tr>` : ''}</tbody></table></div>`
      : empty(options.empty, options.hint);
  const list = (rows) =>
    `<div class="summary-list">${rows.map(([l, v]) => `<div><span>${E(l)}</span><strong>${v}</strong></div>`).join('')}</div>`;
  const periodRows = (a) => (a ?? []).filter((x) => x.date?.slice(0, 7) === month);
  const selectedRows = () => state.report.flocks.filter((r) => !flockFilter || r.flock === flockFilter);
  const selectedEvents = (types) => periodRows(state.events).filter((e) => types.includes(e.type));
  const itemName = (c) => state.items.find((x) => x.code === c)?.name ?? c;
  const stockUnits = createStockUnits({ tr, E, M, locale, farm: () => state });
  const barnName = (c) => state.barns.find((x) => x.code === c)?.name ?? c;
  const locName = (c) => state.locations.find((x) => x.code === c)?.name ?? c;
  const refText = (x) => `<span class="table-ref">${E(x)}</span>`;
  const resultClass = (x) => (x < 0 ? 'bad' : 'good');
  async function api(path, { method = 'GET', body, lang = language, signal } = {}) {
    // If another tab has signed in to a different farm, the shared session
    // cookie may have changed. The server checks this against its session.
    const account = user;
    const u = path.includes('?')
      ? path + '&mode=' + encodeURIComponent(mode)
      : path + '?mode=' + encodeURIComponent(mode);
    let r, j;
    try {
      r = await fetch('/api/' + u, {
        method,
        signal,
        credentials: 'same-origin',
        headers: {
          'X-Farm-Language': lang,
          ...(account ? { 'X-Farm-Tenant': account.tenant } : {}),
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
        },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        cache: 'no-store',
      });
      j = await r.json();
    } catch {
      throw new Error(tr('تعذر الاتصال'));
    }
    if (account !== user) throw new Error(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'));
    if (!r.ok) {
      if (r.status === 401 && account) endSession();
      throw Object.assign(new Error(j.error || tr('تعذر الاتصال')), {
        status: r.status,
        chooseAccount: path === 'login' && r.status === 409 && j.chooseAccount,
        expiredSubscription: path === 'login' && r.status === 403 ? j.expiredSubscription : undefined,
      });
    }
    if (r.headers.has('X-Farm-Translation')) j.translationStatus = r.headers.get('X-Farm-Translation');
    return j;
  }
  function toast(msg, error = false) {
    document.querySelector('.toast')?.remove();
    const x = document.createElement('div');
    x.className = 'toast' + (error ? ' error' : '');
    x.setAttribute('role', 'status');
    x.textContent = msg;
    document.body.append(x);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => x.remove(), 5500);
  }
  async function loadView(lang, signal) {
    const options = { lang, signal };
    const data = await api('state?month=' + encodeURIComponent(month), options);
    const accounts = page === 'settings' && owner() ? (await api('users', options)).users : [];
    const entries = page === 'audit' && finance() ? (await api('audit', options)).audit : [];
    const translations = translationView && finance() ? (await api('translations', options)).rows : null;
    return { data, accounts, entries, translations };
  }
  function viewChanged(view) {
    // A correction in another language often leaves this entire view intact.
    const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
    return (
      differs(state, view.data) ||
      (page === 'settings' && owner() && differs(users, view.accounts)) ||
      (page === 'audit' && differs(audit, view.entries)) ||
      (translationView && differs(translationView.rows, view.translations))
    );
  }
  function showView(view) {
    const previous = state?.subscription;
    state = view.data;
    if (state.userName) user.name = state.userName;
    users = view.accounts;
    audit = view.entries;
    if (translationView && view.translations) translationView.rows = view.translations;
    if (flockFilter && !state.report.flocks.some((f) => f.flock === flockFilter)) flockFilter = '';
    draw();
    const sub = state.subscription;
    if (previous && sub?.decisionUnread && (!previous.decisionUnread || previous.renewal?.id !== sub.renewal.id)) {
      // The owner may be working far below the notice at the top of the page.
      toast(renewalLabel(sub.renewal), sub.renewal.status === 'declined');
    }
  }
  async function refresh(keepDraft = false) {
    refreshing++;
    try {
      const view = await loadView(language);
      // Saving one record on the settings page must not discard an unfinished
      // farm name in another language, or a pending change to the start date.
      const restore = (keepDraft || page === 'settings' || masterDirty()) && state?.mode === mode ? captureWorkspace() : null;
      showView(view);
      restore?.();
    } finally {
      refreshing--;
    }
  }
  // These are only display preferences. A private browser can block storage
  // without affecting registration or session authentication.
  function farmPreference(key, value) {
    try {
      const storage = key === 'farmTenant' ? localStorage : sessionStorage;
      const name = key === 'farmTenant' ? key : key + ':' + user.tenant + ':' + user.username;
      if (value === undefined) return storage.getItem(name);
      storage.setItem(name, value);
    } catch {
      return null;
    }
  }
  function initialMonth() {
    return mode === 'demo' && user.legacyDemo ? '2026-06' : today().slice(0, 7);
  }
  const isLoginPath = () => ['/login', '/login/'].includes(window.location.pathname);
  const masterDirty = () => Object.values(masterDesks).some((desk) => desk.dirty());
  const canLeave = () => Object.values(masterDesks).every((desk) => desk.canLeave());
  const address = () => location.pathname + location.search + location.hash;
  const requestedURL = () => isLoginPath() ? new URLSearchParams(location.search).get('next') : address();
  function writeURL(url, push = false) {
    if (address() !== url) history[push ? 'pushState' : 'replaceState'](null, '', url);
  }
  function loginURL(step) {
    const params = new URLSearchParams();
    const target = requestedURL();
    const next = farmRoute(target)?.url || adminReturnURL(target);
    if (next && next !== '/') params.set('next', next);
    if (step === 'register') params.set('step', step);
    // A recovery code and its email address live only in the open form.
    if (step === 'forgot-password' || step === 'reset-password') params.set('step', 'forgot-password');
    return '/login' + (params.size ? '?' + params : '');
  }
  function withPeriod(href) {
    const params = new URLSearchParams();
    if (mode === 'demo') params.set('mode', mode);
    if (month !== initialMonth()) params.set('month', month);
    return workspaceURL(href, params);
  }
  function reportURL(tab = reportTab) {
    const params = new URLSearchParams();
    if (tab !== 'cost') params.set('tab', tab);
    if (flockFilter && tab !== 'close') params.set('flock', flockFilter);
    if (tab === 'journal' && ledgerAccount) params.set('account', ledgerAccount);
    return withPeriod('/reports' + (params.size ? '?' + params : ''));
  }
  function navURL(destination, code) {
    if (destination === 'reports') return reportURL();
    if (destination === 'accounts') return withPeriod(accountingURL(code));
    const query = code ? '?code=' + encodeURIComponent(code) : destination === 'items' ? '?disabled=0' : '';
    return withPeriod(pagePath(destination) + query);
  }
  function currentURL() {
    if (page === 'accounts') return withPeriod(accountingPath);
    if (masterDesks[page]) return withPeriod(masterDesks[page].currentURL());
    if (translationView) return withPeriod('/settings?view=translations');
    return navURL(page);
  }
  function translations(restore) {
    return { rows: [], query: '', kind: '', origin: '', index: 0, restore };
  }
  // Select the screen before fetching its data. Only some roles can load
  // users, translations, audit entries or subscription information.
  function selectRoute(route) {
    if (!route || !navItems().some(([id]) => id === route.page)) route = farmRoute('/');
    page = route.page;
    accountingPath = page === 'accounts' ? route.url : '/accounts';
    mode = route.params.get('mode') || 'live';
    month = route.params.get('month') || initialMonth();
    if (mode === 'live' && month > today().slice(0, 7)) month = initialMonth();
    if (state?.mode === mode && month < state.start.slice(0, 7)) month = state.start.slice(0, 7);
    reportTab = route.params.get('tab') || 'cost';
    flockFilter = route.params.get('flock') || '';
    ledgerAccount = route.params.get('account') || '';
    translationView = finance() && route.params.get('view') === 'translations' ? translations() : null;
    search = '';
    writeURL(withPeriod(route.url));
  }
  async function loadRoute() {
    try {
      return await loadView(language);
    } catch (error) {
      // A bookmark may predate the farm's first accounting period.
      if (![400, 422].includes(error.status) || month === initialMonth()) throw error;
      month = initialMonth();
      return loadView(language);
    }
  }
  async function enterFarm(account, resume = false) {
    await useAccount(account);
    if (user !== account) return;
    farmPreference('farmTenant', account.tenant);
    const requested = requestedURL();
    const preferred = resume && !requested && farmPreference('farmMode') === 'demo' ? '/?mode=demo' : '/';
    selectRoute(farmRoute(requested || preferred));
    try {
      const view = await loadRoute();
      if (user !== account) return;
      showView(view);
      farmPreference('farmMode', mode);
    } catch (error) {
      // Registration has already succeeded. Retrying must resume the saved
      // session without posting the owner and farm details a second time.
      if (user === account) initializationError(error);
      return;
    }
    watchLanguage();
  }
  function initializationError(e) {
    user = null;
    root.innerHTML = `<main class="loading"><div class="login-card"><div class="login-tools">${languagePicker()}</div><h2>${tr('تعذر تهيئة النظام')}</h2><p>${E(e.message)}</p><button class="btn primary" data-action="retry">${tr('إعادة المحاولة')}</button></div></main>`;
  }
  async function initial() {
    try {
      await loadMessages(language);
    } catch {
      language = 'ar';
    }
    setLanguage(language);
    try {
      const session = await api('session');
      if (session.user) return await enterFarm(session.user, true);
      // The platform cookie is deliberately scoped to /api/admin.
      const platform = await api('admin/session');
      if (platform.admin) return window.location.replace(adminReturnURL(requestedURL()) || '/admin');
      loginScreen(isLoginPath() ? loginStep(location.search) : 'login');
    } catch (e) {
      initializationError(e);
    }
  }
  const emailField = () => ({
    name: 'email',
    label: tr('البريد الإلكتروني'),
    type: 'email',
    autocomplete: 'email',
    full: true,
  });
  const emailPurpose = () => tr('استخدم بريدك لتسجيل الدخول واستعادة كلمة المرور.');

  function loginCredentials(form) {
    const raw = Object.fromEntries(new FormData(form));
    if (form.dataset.step === 'register') return { ...raw, tenant: raw.tenant.trim().toLowerCase() };
    const username = raw.username.trim();
    const credentials = { password: raw.password, rememberMe: form.elements.rememberMe.checked };
    if (username.includes('@')) return { email: username, ...credentials };
    credentials.username = username;
    if (raw.accountType) credentials.accountType = raw.accountType;
    return credentials;
  }
  function showAccountChoice(form, value = '') {
    const choice = field({
      name: 'accountType',
      label: tr('اختر الحساب الذي تريد الدخول إليه.'),
      options: [
        ['farm', tr('حساب المزرعة')],
        ['admin', tr('إدارة النظام')],
      ],
      value,
    });
    form.querySelector('.form-error').insertAdjacentHTML('beforebegin', choice);
  }
  function loginFields(register) {
    const username = field({
      name: 'username',
      label: register ? tr('اسم المستخدم (بالإنجليزية)') : tr('البريد الإلكتروني أو اسم المستخدم'),
      autocomplete: 'username',
      maxLength: register ? 40 : 254,
      inputMode: register ? 'text' : 'email',
    });
    const password = field({
      name: 'password',
      label: tr('كلمة المرور') + (register ? ' ' + tr('(10 أحرف على الأقل)') : ''),
      type: 'password',
      autocomplete: register ? 'new-password' : 'current-password',
    });
    if (!register) return username + password;
    return (
      field({ name: 'farmName', label: tr('اسم المزرعة'), autocomplete: 'organization' }) +
      field({
        name: 'tenant',
        label: tr('رمز المزرعة'),
        autocomplete: 'off',
        maxLength: 40,
        help: tr(
          'اختر رمزًا فريدًا للمزرعة من 3 إلى 40 حرفًا إنجليزيًا صغيرًا أو رقمًا. يمكنك استخدام الشرطة بين الكلمات.',
        ),
      }) +
      `<div class="login-owner">${field({ name: 'name', label: tr('اسم المالك'), autocomplete: 'name', maxLength: 80 })}${username}</div>` +
      field({ ...emailField(), help: emailPurpose() }) +
      password
    );
  }

  function recoveryFields(reset) {
    if (!reset) return field(emailField());
    return (
      field({ ...emailField(), readOnly: true }) +
      btn(tr('تعديل البريد الإلكتروني'), 'forgot-password', '', 'small ghost auth-link') +
      field({
        name: 'code',
        label: tr('رمز الاستعادة (8 أرقام)'),
        autocomplete: 'one-time-code',
        inputMode: 'numeric',
        maxLength: 8,
      }) +
      field({
        name: 'password',
        type: 'password',
        label: tr('كلمة المرور الجديدة (10 أحرف على الأقل)'),
        autocomplete: 'new-password',
      }) +
      field({
        name: 'confirm',
        type: 'password',
        label: tr('تأكيد كلمة المرور الجديدة'),
        autocomplete: 'new-password',
      })
    );
  }

  function resendCountdown(form, deadline) {
    form.dataset.resendAt = String(deadline);
    const button = form.querySelector('[data-action="resend-code"]');
    function tick() {
      if (!button.isConnected) return;
      const seconds = Math.ceil((deadline - Date.now()) / 1000);
      button.disabled = seconds > 0;
      button.textContent =
        seconds > 0 ? tr('إعادة الإرسال بعد {seconds} ث', { seconds }) : tr('إعادة إرسال الرمز');
      if (seconds > 0) setTimeout(tick, 1000);
    }
    tick();
  }

  function loginScreen(step = 'login', email = '', resendAt = 0, push = false) {
    writeURL(loginURL(step), push);
    const register = step === 'register';
    const reset = step === 'reset-password';
    const recovering = reset || step === 'forgot-password';
    const [title, description, submit] = {
      login: [tr('تسجيل الدخول'), '', tr('دخول إلى النظام')],
      register: [
        tr('إنشاء مزرعة جديدة'),
        tr('ثلاثة أشهر مجانًا دون الحاجة إلى وسيلة دفع.'),
        tr('إنشاء المزرعة والدخول'),
      ],
      'forgot-password': [
        tr('استعادة كلمة المرور'),
        tr('أدخل البريد الإلكتروني المرتبط بحسابك لطلب رمز الاستعادة.'),
        tr('إرسال رمز الاستعادة'),
      ],
      'reset-password': [
        tr('تعيين كلمة مرور جديدة'),
        tr('إذا كان البريد مرتبطًا بحسابك فسيصلك رمز صالح لمدة 10 دقائق.'),
        tr('حفظ كلمة المرور الجديدة'),
      ],
    }[step];
    document.title = title + ' | ' + tr('بيّاض');
    root.innerHTML = `<main class="login-screen">
      <section class="login-art">
        <div class="brandmark">${I('egg')}</div>
        <h1>${tr('بيّاض')}<span>${tr('إدارة وتكاليف المزرعة')}</span></h1>
        <p>${tr('سجّل الواقع مرة واحدة، واعرف تكلفة البيضة والطبق، من التربية إلى الإنتاج والمبيعات.')}</p>
      </section>
      <section class="login-form">
        <div class="login-card">
          <div class="login-heading"><h2>${title}</h2>${languagePicker()}</div>
          ${register ? `<div class="trial-offer callout"><strong>${description}</strong><p>${trialPolicy()}</p></div>` : description ? `<p>${description}</p>` : ''}
          <form id="${recovering ? step : 'login'}-form" data-step="${step}" data-register="${register ? 'yes' : 'no'}">
            ${recovering ? recoveryFields(reset) : loginFields(register)}
            ${step === 'login' ? `
              <div class="login-options">
                <label class="checkbox-row login-remember">
                  <input type="checkbox" name="rememberMe" autocomplete="off">
                  <span>${tr('الاحتفاظ بتسجيل الدخول')}</span>
                </label>
                ${btn(tr('نسيت كلمة المرور؟'), 'forgot-password', '', 'small ghost')}
              </div>
            ` : ''}
            <div class="form-error" role="alert"></div>
            <button type="submit" class="btn primary">${submit} ${I('arrow')}</button>
            ${reset ? btn(tr('إعادة إرسال الرمز'), 'resend-code', '', 'ghost') : ''}
          </form>
          <div class="foot">
            ${
              recovering
                ? btn(tr('العودة لتسجيل الدخول'), 'login', '', 'ghost')
                : register
                  ? tr('لديك حساب في مزرعة؟') + btn(tr('تسجيل الدخول'), 'login', '', 'ghost')
                  : tr('تريد إضافة مزرعتك؟') + btn(tr('إنشاء مزرعة جديدة'), 'register', '', 'ghost', 'plus')
            }
          </div>
        </div>
      </section>
    </main>`;
    const form = root.querySelector('.login-card form');
    if (recovering) form.elements.email.value = email;
    if (reset) resendCountdown(form, resendAt);
    if (step === 'login' && email) form.elements.username.value = email;
  }

  function initialLetter(name) {
    if (!Intl.Segmenter) return Array.from(name)[0];
    return new Intl.Segmenter(language).segment(name).containing(0)?.segment;
  }
  function navItems() {
    return navigation.filter(([id]) =>
      id === 'subscription'
        ? owner()
        : finance() || ['dashboard', 'flocks', 'inventory', 'daily', 'settings'].includes(id),
    );
  }
  // Native month inputs follow the browser's language instead of the app's.
  function periodPicker() {
    const year = Number(month.slice(0, 4));
    const first = state.start.slice(0, 7);
    const last = mode === 'live' ? today().slice(0, 7) : '2099-12';
    const names = new Intl.DateTimeFormat(locale(), { month: 'long', timeZone: 'UTC' });
    const months = Array.from({ length: 12 }, (_, i) => {
      const value = year + '-' + String(i + 1).padStart(2, '0');
      return `<option value="${value}" ${month === value ? 'selected' : ''} ${value < first || value > last ? 'disabled' : ''}>${names.format(Date.UTC(year, i, 1))}</option>`;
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
    if (!user || !state) return;
    const nav = navItems();
    if (!nav.some(([id]) => id === page)) page = 'dashboard';
    if (ledgerAccount && !Object.hasOwn(state.accounts ?? {}, ledgerAccount)) ledgerAccount = '';
    if (flockFilter && !state.report.flocks.some((row) => row.flock === flockFilter)) flockFilter = '';
    // The master editors already encode their record, list filters and tab.
    // Keep those details when the period changes or a live update redraws the screen.
    writeURL(masterDesks[page] && farmPage(location.pathname) === page ? withPeriod(address()) : currentURL());
    const jumpButton = `<button type="button" data-jump class="jump-search" aria-label="${tr('البحث السريع')}"
      aria-keyshortcuts="Control+k Meta+k">${I('search')}<span>${tr('البحث السريع')}</span><kbd dir="ltr">${/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd></button>`;
    const navButtons = nav
      .map(
        ([id, l, ic]) =>
          `<a href="${E(navURL(id))}" class="${page === id ? 'active' : ''}" data-action="nav" data-value="${id}" ${page === id ? 'aria-current="page"' : ''}>${I(ic)}${E(l)}</a>`,
      )
      .join('');
    if (page !== 'subscription') renewalLog = null;
    const decision = page !== 'subscription' && owner() ? latestRenewal(state.subscription, false) : '';
    const body =
      decision +
      {
        dashboard,
        assets,
        flocks,
        inventory,
        items: itemDesk.render,
        'item-groups': groupDesk.render,
        units: unitDesk.render,
        'unit-categories': categoryDesk.render,
        'unit-conversions': conversionDesk.render,
        daily,
        sales,
        accounts,
        reports,
        auditPage,
        subscription: subscriptionPage,
        settings,
      }[page === 'audit' ? 'auditPage' : page]();
    const farmControls =
      page === 'subscription'
        ? ''
        : `<label class="screen-reader-only" for="mode">${tr('وضع العمل')}</label><select id="mode" class="select-top"><option value="demo" ${mode === 'demo' ? 'selected' : ''}>${tr('وضع التدريب')}</option><option value="live" ${mode === 'live' ? 'selected' : ''}>${tr('مزرعتي الفعلية')}</option></select>${periodPicker()}`;
    root.innerHTML = `<div class="shell"><aside class="sidebar"><div class="brand"><div class="brandmark">${I('egg')}</div><div><b>${tr('بيّاض')}</b><small>${tr('إدارة وتكاليف المزرعة')}</small></div></div>${jumpButton}<div class="nav-label">${tr('مساحة العمل')}</div><nav class="nav">${navButtons}</nav><div class="side-bottom"><strong>${tr('رمز المزرعة')} <bdi id="tenant-code" dir="ltr">${E(user.tenant)}</bdi></strong><bdi>${E(user.name)}</bdi> · ${E(ROLE[user.role])}</div></aside><div class="content"><div class="app-controls"><div class="topbar"><div class="titleline"><div class="brandmark" style="display:none">${I('egg')}</div>${E(state.name)}</div><div class="top-actions">${languagePicker()}${farmControls}<bdi class="mobile-tenant" dir="ltr" title="${tr('رمز المزرعة')} · ${E(user.tenant)}">${E(user.tenant)}</bdi><div class="userbox"><div class="avatar">${E(initialLetter(user.name))}</div><span class="caption">${E(ROLE[user.role])}</span></div>${btn('', 'logout', '', 'icon-only ghost', 'logout')}</div></div><nav class="mobile-nav">${jumpButton}${navButtons}</nav></div><main class="workspace">${subscriptionAlert()}${body}<footer class="footer">${tr('بيّاض · التقارير إدارية وليست قوائم نظامية معتمدة.')}</footer></main></div></div><dialog id="dialog" class="dialog"></dialog>`;
    if (masterDesks[page]) {
      masterDesks[page].mounted?.();
      syncWorkspaceLinks(root.querySelector('.workspace'));
    }
    const mobileNav = root.querySelector('.mobile-nav');
    const current = mobileNav.querySelector('.active');
    if (mobileNav.clientWidth) mobileNav.scrollLeft = current.offsetLeft - mobileNav.offsetLeft -
      (mobileNav.clientWidth - current.offsetWidth) / 2;
    const title = nav.find(([id]) => id === page)[1];
    const section = root.querySelector('.workspace .tabs [data-action="report-tab"].active, .workspace .item-crumbs h1, .workspace .translations h1, .workspace .acc-detail h1');
    const detail = translationView ? tr('إدارة ترجمات المدخلات') : section?.textContent.trim();
    document.title = [detail, title, tr('بيّاض')].filter(Boolean).join(' | ');
    if (root.querySelector('.monthly-edition') && state.monthlyReports.some(r => r.pdfStatus === 'pending'))
      watchMonthlyFiles(state, root.querySelector('.workspace'));
    // Submission and decisions update the subscription version. Reading a
    // notification or changing the UI language reuses the same history.
    if (page === 'subscription') {
      if (renewalLog?.version !== state.subscription.version) loadRenewalLog(renewalLog?.number);
      else updateRenewalControls();
    }
  }
  function metrics(items) {
    return `<div class="metrics">${items.map(([label, value, unit, ic, cls = '']) => `<div class="metric"><div class="metric-head"><span>${E(label)}</span><span class="metric-icon">${I(ic)}</span></div><div class="value ${cls}">${E(value)}</div><div class="unit">${E(unit)}</div></div>`).join('')}</div>`;
  }
  function currentStatus() {
    return state.closedThrough && state.closedThrough >= endMonth(month)
      ? pill(tr('مقفل'), 'closed')
      : pill(tr('تكلفة مبدئية'), 'open');
  }
  function demoNote() {
    return mode === 'demo'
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
      ? `${pairs.map(([k, v], i) => `<div class="barline"><span>${E(COST[k] ?? k)}</span><div class="track"><span ${i === 0 ? 'class="accent"' : ''} style="width:${Math.max(1, (v / total) * 100)}%"></span></div><span class="num">${F(v / 100, 2)}</span></div>`).join('')}<div class="total-row"><span>${tr('إجمالي تكلفة الإنتاج')}</span><span>${SR(total)}</span></div>`
      : empty(tr('لا توجد تكاليف إنتاج'), tr('تظهر التكاليف بعد تسجيل الاستهلاك والمصروفات.'));
  }
  function trend() {
    const ds = periodRows(state.dailyRecords);
    if (!ds.length) return empty(tr('لا يوجد إنتاج مسجل'), tr('ابدأ بتسجيل يومية القطيع.'));
    const by = {};
    for (const r of ds) by[r.date] = (by[r.date] ?? 0) + r.good;
    const days = Number(endMonth(month).slice(8));
    const vals = Array.from({ length: days }, (_, i) => by[month + '-' + String(i + 1).padStart(2, '0')] ?? null);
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
  function alerts(onlyCurrent = true) {
    const ws = state.warnings.filter((w) =>
      onlyCurrent ? w.month === month : !state.closedThrough || endMonth(w.month) > state.closedThrough,
    );
    if (!ws.length)
      return `<div class="callout">${I('check')} ${tr('لا توجد تنبيهات آلية على اكتمال اليومية والعلف في {period}. يظل الجرد ومراجعة المستندات مطلوبين.', { period: onlyCurrent ? tr('الشهر المحدد') : tr('الفترات غير المقفلة') })}</div>`;
    return (
      ws
        .slice(0, 20)
        .map(
          (w) =>
            `<div class="callout warning"><strong>${E(w.flock)} · ${E(monthName(w.month))}</strong><p>${E(w.message)}${
              w.dates
                ? ` — ${E(
                    w.dates
                      .slice(0, 6)
                      .map((x) => x.slice(8))
                      .join(language === 'ar' ? '، ' : ', '),
                  )}${w.dates.length > 6 ? '…' : ''}`
                : ''
            }</p></div>`,
        )
        .join('') + (ws.length > 20 ? `<p class="caption">${ws.length - 20} ${tr('تنبيهات إضافية.')}</p>` : '')
    );
  }
  function gettingStarted() {
    const house = state.barns.find((item) => item.code === 'H01');
    const setup = `<div class="farm-start">
      <section>
        <span class="metric-icon">${I('settings')}</span>
        <h3>${tr('حدد تاريخ البداية')}</h3>
        <p>${refText(state.start)} · ${tr('إن كنت تبدأ من منتصف الدورة، اختر تاريخ الأرصدة الافتتاحية.')}</p>
        ${btn(tr('فتح الإعدادات'), 'nav', 'settings', 'small')}
      </section>
      <section>
        <span class="metric-icon">${I('barn')}</span>
        <h3>${tr('عرّف الحظائر والأصناف')}</h3>
        <p>${house ? tr('الحظيرة H01 جاهزة. يمكنك تغيير اسمها وإضافة حظائر أخرى.') : tr('رمز مستقل لكل حظيرة ولكل صنف.')}</p>
        ${house ? editTextButton('barn', house.code) : btn(tr('إضافة حظيرة'), 'master', 'barn', 'small', 'plus')}
      </section>
      <section>
        <span class="metric-icon">${I('bird')}</span>
        <h3>${tr('سجّل قطيعك الأول')}</h3>
        <p>${tr('الرمز F01 اقتراح قابل للتعديل. يظهر القطيع في السجلات بعد إدخال بياناته وحفظها.')}</p>
        <div class="actions">${
          state.barns.length
            ? eventBtn('flock', tr('استلام قطيع'), 'small primary') +
              eventBtn('open_flock', tr('قطيع افتتاحي'), 'small')
            : tr('أضف الحظيرة أولًا.')
        }</div>
      </section>
    </div>`;
    return panel(tr('ابدأ إعداد مزرعتك'), tr('لا توجد حركات فعلية بعد.'), setup);
  }
  function dashboard() {
    const r = state.report,
      rows = r.flocks;
    const unit = finance() && r.produced ? r.productionCost / r.produced / 100 : null;
    const k = [
      [tr('الطيور في نهاية الشهر'), F(r.birds), tr('طائر'), 'bird'],
      [tr('الإنتاج الصالح'), F(r.produced), tr('بيضة خلال الشهر'), 'egg'],
    ];
    if (finance())
      k.push(
        [tr('تكلفة البيضة'), F(unit, 4), tr('ريال / متوسط الإنتاج'), 'calculator'],
        [tr('تكلفة الطبق'), F(unit === null ? null : unit * 30, 2), tr('ريال / 30 بيضة'), 'box'],
        [tr('مبيعات بيض القطيع'), F(r.sales / 100, 2), tr('ريال · دون السماد'), 'sale'],
        ...(r.itemSales || r.itemCogs ? [
          [tr('مبيعات الأصناف'), F(r.itemSales / 100, 2), tr('ريال'), 'box'],
          [tr('مجمل ربح الأصناف'), F((r.itemSales - r.itemCogs) / 100, 2), tr('ريال'), 'chart'],
        ] : []),
        [tr('نتيجة التشغيل'), F(r.result / 100, 2), tr('ريال · على أساس التكلفة'), 'chart', resultClass(r.result)],
        [tr('مخزون بيض القطيع'), F(r.eggQty), tr('بيضة متبقية'), 'stock'],
        [tr('النقدية'), F(r.cash / 100, 2), tr('ريال · رصيد المزرعة'), 'wallet'],
      );
    else
      k.push(
        [tr('مخزون بيض القطيع'), F(r.eggQty), tr('بيضة متبقية'), 'stock'],
        [tr('أيام الإنتاج المسجلة'), F(rows.reduce((s, r) => s + r.daysRecorded, 0)), tr('سجلات يومية'), 'daily'],
      );
    const first = mode === 'live' && !state.events.length && finance();
    return (
      header(
        tr('لوحة متابعة المزرعة'),
        `${monthName(month)} ${tr('· مؤشرات الفترة المختارة')}`,
        first
          ? pill(tr('رمز المزرعة') + ' · ' + user.tenant)
          : currentStatus() + eventBtn('daily', tr('تسجيل اليوم'), 'primary', 'plus'),
      ) +
      (first ? gettingStarted() : demoNote()) +
      metrics(k) +
      `<div class="grid-wide">${panel(tr('اتجاه إنتاج البيض'), tr('الإنتاج الصالح بحسب اليوم'), trend(), btn(tr('سجل الإنتاج'), 'nav', 'daily', 'small', 'arrow'))}${finance() ? panel(tr('ممّ تتكون تكلفة البيض؟'), tr('تكاليف جميع القطعان خلال الشهر'), costBars(rows)) : panel(tr('مراجعة التسجيل'), tr('تنبيهات الفترة'), alerts())}</div>` +
      panel(
        tr('القطعان ومؤشرات الأداء'),
        tr('عدد نهاية الشهر وإنتاج الفترة لكل قطيع'),
        table(
          [
            tr('القطيع'),
            tr('الحظيرة'),
            tr('الطيور'),
            tr('صالح منتج'),
            tr('إنتاج مجمع %'),
            tr('علف جرام/طائر/يوم'),
            ...(finance() ? [tr('تكلفة الطبق'), tr('النتيجة')] : []),
          ],
          rows.map((x) => [
            refText(x.flock),
            E(barnName(x.barn)),
            N(x.birds),
            N(x.produced),
            x.layingRate == null ? '—' : N(x.layingRate, 2) + '%',
            N(x.feedPerBird, 2),
            ...(finance()
              ? [
                  x.unitCost == null ? '—' : M(x.unitCost * 3000),
                  `<span class="${resultClass(x.result)}">${M(x.result)}</span>`,
                ]
              : []),
          ]),
        ),
        btn(tr('كل القطعان'), 'nav', 'flocks', 'small', 'arrow'),
      ) +
      (finance()
        ? panel(
            tr('الأرصدة والتنبيهات'),
            tr('أرصدة المزرعة كاملة'),
            `<div class="grid2" style="margin:0"><div>${list([
              [tr('العملاء'), SR(r.receivables)],
              [tr('الموردون والأجور'), SR(r.payables)],
              [tr('مخزون المواد'), SR(r.stockValue)],
              [tr('قيمة البيض المتبقي'), SR(r.eggValue)],
            ])}</div><div>${alerts()}</div></div>`,
          )
        : '')
    );
  }
  const assetCategories = () => ({
    building: tr('حظيرة / مبنى'),
    land: tr('أرض'),
    equipment: tr('معدات'),
    vehicle: tr('سيارة'),
    other: tr('أصل ثابت آخر'),
  });
  const assetScopes = () => ({
    single: tr('حظيرة واحدة'),
    multiple: tr('عدة حظائر'),
    farm: tr('المزرعة بالكامل'),
  });
  // A house removed during the month keeps its share up to the effective date.
  const allAssetShares = (asset) => asset.allocations.concat(asset.priorAllocations ?? []);
  const assetPeriod = (asset) => allAssetShares(asset).reduce((sum, row) => sum + row.periodDepreciation, 0);
  const sharePercent = (weight, total) =>
    (weight / total).toLocaleString(locale(), { style: 'percent', maximumFractionDigits: 2 });
  function allocationLabel(asset) {
    if (asset.allocationScope === 'single') return barnName(asset.barn);
    return assetScopes()[asset.allocationScope] + ' · ' + F(asset.allocations.length);
  }
  function assets() {
    const rows = state.assets ?? [];
    const editable = finance() && !(state.closedThrough >= endMonth(month)) &&
      (mode === 'demo' || month <= today().slice(0, 7));
    const byHouse = new Map();
    for (const asset of rows) {
      for (const { barn, periodDepreciation } of allAssetShares(asset))
        byHouse.set(barn, (byHouse.get(barn) ?? 0) + periodDepreciation);
    }
    const houses = state.barns.map(({ code, name }) => `
      <article class="asset-house">
        <div class="asset-house-title">
          <span class="metric-icon">${I('barn')}</span>
          <div><bdi>${E(name)}</bdi><br>${refText(code)}</div>
          ${editTextButton('barn', code)}
        </div>
        <div class="asset-house-cost"><span>${tr('إهلاك الشهر')}</span><strong>${SR(byHouse.get(code) ?? 0)}</strong></div>
        ${btn(tr('تسجيل قيمة الحظيرة'), 'barn-asset', code, 'small ghost', 'plus')}
      </article>`).join('');
    return (
      header(
        tr('الحظائر والأصول'),
        tr('أضف الحظائر وسجّل المباني والأراضي والمعدات والسيارات والأصول الأخرى.'),
        btn(tr('إضافة حظيرة'), 'master', 'barn', '', 'plus') +
          eventBtn('asset', tr('أصل جديد'), 'primary'),
      ) +
      metrics([
        [tr('إجمالي تكلفة الأصول'), F(rows.reduce((s, a) => s + a.cost, 0) / 100, 2), tr('ريال'), 'barn'],
        [tr('مجمع الإهلاك'), F(rows.reduce((s, a) => s + a.accumulated, 0) / 100, 2), tr('ريال'), 'calculator'],
        [tr('صافي قيمة الأصول'), F(rows.reduce((s, a) => s + a.cost - a.accumulated, 0) / 100, 2), tr('ريال'), 'wallet'],
        [tr('إهلاك الشهر'), F(rows.reduce((s, a) => s + assetPeriod(a), 0) / 100, 2), monthName(month), 'calendar'],
      ]) +
      panel(
        tr('الحظائر') + ' · ' + F(state.barns.length),
        tr('تعريف الحظيرة يتيح ربط القطعان بها. سجّل قيمتها مرة واحدة ضمن الأصول عند الحاجة.'),
        `<div class="asset-houses">${houses || empty(tr('لا توجد تعريفات'), tr('أضف الحظيرة أولًا.'))}</div>`,
      ) +
      panel(
        tr('سجل الأصول'),
        tr('أصول تحت التنفيذ') + ' · ' + F(rows.filter((a) => !a.ready).length) + ' · ' + tr('الإهلاك بحسب تاريخ الجاهزية والأيام الفعلية للعمر'),
        `<div class="asset-register">${!editable && rows.length ? `<p class="callout">${tr('اختر شهرًا مفتوحًا لتعديل الأصول.')}</p>` : ''}${table(
          [
            tr('الأصل'),
            tr('التخصيص'),
            tr('التكلفة'),
            tr('إهلاك الشهر'),
            tr('مجمع الإهلاك'),
            tr('القيمة الصافية'),
            tr('الجاهزية'),
          ],
          rows.map((a) => [
            `<bdi>${E(a.name)}</bdi><br>${refText(a.code)} · ${E(assetCategories()[a.category])}
             <br><button type="button" class="btn small ghost" data-action="edit-asset" data-value="${E(a.code)}" ${editable ? '' : 'disabled'}>
               ${I('edit')}${tr('تعديل أصل')}<span class="screen-reader-only"> ${E(a.code)}</span>
             </button>`,
            `<div>${E(allocationLabel(a))}</div>${btn(tr('تفاصيل التوزيع'), 'asset-allocation', a.code, 'small ghost', 'chart')}`,
            M(a.cost),
            M(assetPeriod(a)),
            M(a.accumulated),
            M(a.cost - a.accumulated),
            a.ready ? refText(a.ready) : pill(tr('تحت التنفيذ'), 'open'),
          ]),
          { empty: tr('لا توجد أصول مسجّلة'), hint: tr('اختر «أصل جديد» للشراء أو الإنشاء، أو «أصل افتتاحي» لأصل تملكه عند بداية السجلات.') },
        )}</div>`,
        eventBtn('open_asset', tr('أصل افتتاحي')) +
          eventBtn('asset_add', tr('تكلفة إنشاء')) +
          eventBtn('asset_ready', tr('اعتماد الجاهزية')),
      )
    );
  }
  function assetAllocationDialog(code) {
    const asset = state.assets.find((row) => row.code === code);
    if (!asset || !finance()) return;
    const total = asset.allocations.reduce((sum, row) => sum + row.weight, 0);
    const edits = state.events.filter((e) => e.type === 'asset_edit' && e.asset === code).reverse();
    dialog(
      tr('تفاصيل التوزيع') + ' · ' + asset.name,
      [asset.code, assetCategories()[asset.category], assetScopes()[asset.allocationScope], monthName(month)].join(' · '),
      '<div class="allocation-details">' + table(
        [tr('الحظيرة'), tr('النسبة'), tr('إهلاك الشهر'), tr('منذ بدء التسجيل')],
        allAssetShares(asset).map((row) => [
          E(barnName(row.barn)) + '<br>' + refText(row.barn),
          row.weight ? E(sharePercent(row.weight, total)) : pill(tr('تخصيص سابق')),
          M(row.periodDepreciation),
          M(row.accumulated),
        ]),
        { compact: true, total: [tr('الإجمالي'), E(sharePercent(1, 1)), M(assetPeriod(asset)), M(asset.accumulated - asset.openingAccumulated)] },
      ) + '</div>' +
      list([
        [tr('العمر (شهر)'), N(asset.lifeMonths)],
        [tr('القيمة المتبقية'), SR(asset.residual)],
        [tr('مجمع الإهلاك حتى الافتتاح'), SR(asset.openingAccumulated)],
        [tr('مجمع الإهلاك'), SR(asset.accumulated)],
        [tr('القيمة الصافية'), SR(asset.cost - asset.accumulated)],
      ]) +
      `<p class="callout">${asset.category === 'land'
        ? tr('لا تخضع الأرض للإهلاك.')
        : tr('تُحمّل حصة كل حظيرة على قطيعها بحسب أيام التربية والإنتاج. تُسجّل حصة أيام الخلو ضمن الإهلاك غير الموزع.')}</p>` +
      (edits.length ? `<h3>${tr('سجل تعديلات الأصل')}</h3>` + table(
        [tr('تاريخ السريان'), tr('التخصيص'), tr('المرجع')],
        edits.map((edit) => [
          refText(edit.date),
          E(edit.barn ? barnName(edit.barn) : assetScopes()[edit.allocationScope] ?? '—'),
          btn(edit.ref, 'detail', edit.ref, 'small ghost'),
        ]),
        { compact: true },
      ) : ''),
    );
  }
  function flocks() {
    const rows = state.flocks;
    const tools = finance()
      ? eventBtn('flock', tr('استلام قطيع'), 'primary') +
        eventBtn('open_flock', tr('قطيع افتتاحي')) +
        eventBtn('ready', tr('بدء الإنتاج')) +
        eventBtn('mortality', tr('نفوق تربية')) +
        eventBtn('dispose', tr('استبعاد القطيع'))
      : eventBtn('mortality', tr('نفوق تربية'), 'primary');
    return (
      header(tr('إدارة القطعان'), tr('رقم مستقل لكل دورة؛ النفوق يُخصم بعد بداية اليوم'), tools) +
      panel(
        tr('القطعان حسب التاريخ'),
        tr('عند تشغيل دورة جديدة في الحظيرة يجب إنهاء السابقة'),
        table(
          [
            tr('القطيع'),
            tr('الحظيرة'),
            tr('تاريخ الاستقبال'),
            tr('العدد الأول'),
            tr('المتبقي'),
            tr('المرحلة'),
            ...(finance() ? [tr('التكلفة الصافية')] : []),
          ],
          rows.map((f) => [
            refText(f.code),
            E(barnName(f.barn)),
            refText(f.start),
            N(f.initialCount),
            N(f.count),
            f.disposed
              ? pill(tr('مستبعد'), 'neutral')
              : f.ready
                ? pill(tr('منتج'), 'closed')
                : pill(tr('تربية'), 'open'),
            ...(finance() ? [M(f.ready ? f.gross - f.loaded : f.rear)] : []),
          ]),
        ),
      ) +
      (finance()
        ? panel(
            tr('تكلفة تجهيز القطعان'),
            tr('تظهر مكونات التهيئة من الحركات والمصروفات والإهلاك'),
            rows.length
              ? rows
                  .map((f) => {
                    const r = state.report.flocks.find((x) => x.flock === f.code);
                    return `<div class="callout"><div class="rowline"><strong>${E(f.code)} · ${E(barnName(f.barn))}</strong>${pill(f.disposed ? tr('مستبعد') : f.ready ? tr('جاهز') : tr('تحت التربية'))}</div>${
                      r
                        ? list([
                            ...Object.entries(r.rearingParts ?? {})
                              .filter(([, v]) => v)
                              .map(([k, v]) => [COST[k] ?? k, M(v)]),
                            [tr('إجمالي التهيئة'), SR(r.rearingCost)],
                            [tr('عدد الجاهزية'), N(r.readyCount)],
                            [tr('تكلفة الطائر الجاهز'), r.readyCount ? M(r.rearingCost / r.readyCount) : '—'],
                          ])
                        : ''
                    }</div>`;
                  })
                  .join('')
              : empty(),
          )
        : '')
    );
  }
  function inventory() {
    const r = state.inventory;
    return (
      header(
        tr('المشتريات والمخزون'),
        tr('الشراء يزيد المخزون؛ الاستهلاك الفعلي وحده يدخل تكلفة القطيع'),
        eventBtn('purchase', tr('شراء مواد'), 'primary') +
          (finance() ? btn(tr('بيع صنف'), 'sell-stock', '', '', 'sale') : '') +
          eventBtn('consume', tr('استهلاك فعلي'), wh() ? '' : 'primary') +
          eventBtn('transfer', tr('نقل')) +
          eventBtn('adjust', tr('جرد')) +
          eventBtn('waste', tr('تلف')) +
          eventBtn('open_stock', tr('رصيد افتتاحي')),
      ) +
      panel(
        tr('أرصدة المواد'),
        tr('المتوسط المتحرك لكل صنف على مستوى المزرعة؛ الكمية بحسب الموقع'),
        table(
          [
            tr('الصنف'),
            tr('المجموعة'),
            tr('الوحدة'),
            tr('المتاح'),
            tr('ما يعادله بالوحدات الأخرى'),
            ...(finance() ? [tr('القيمة'), tr('متوسط الوحدة')] : []),
            tr('المواقع'),
          ],
          r.map((i) => [
            `${E(i.name)}<br>${refText(i.code)}`,
            E(groupDesk.get(itemGroupCode(i))?.name ?? GROUP[i.group]),
            E(i.unit),
            Q(i.qty),
            stockUnits.equivalents(i),
            ...(finance() ? [M(i.value), i.qty ? N((i.value * 10) / i.qty, 4) : '—'] : []),
            Object.entries(i.locations)
              .filter(([, q]) => q)
              .map(([k, q]) => `${E(locName(k))}: ${Q(q)}`)
              .join('<br>') || '—',
          ]),
        ),
        finance() ? btn(tr('الأصناف'), 'nav', 'items', 'small', 'box') +
          btn(tr('تصدير CSV'), 'export', 'inventory', 'small', 'download') : '',
      ) +
      panel(
        tr('حركات المواد في الشهر'),
        tr('تظهر الكمية كما سُجّلت، وأثرها في الرصيد بوحدة المخزون.'),
        table(
          [
            tr('التاريخ'),
            tr('المرجع'),
            tr('العملية'),
            tr('الصنف'),
            tr('الموقع'),
            tr('القطيع'),
            tr('الكمية المدخلة'),
            tr('حركة المخزون'),
            tr('الرصيد'),
            ...(finance() ? [tr('قيمة الحركة')] : []),
          ],
          periodRows(state.materialMoves)
            .slice()
            .reverse()
            .map((x) => [
              refText(x.date),
              refText(x.ref),
              E(TYPE[x.type]),
              E(itemName(x.item)),
              E(locName(x.location) + (x.to ? ' → ' + locName(x.to) : '')),
              E(x.flock || '—'),
              stockUnits.entered(x),
              stockUnits.amount(x.qty / 1000, stockUnits.stockLabel(x.item)),
              stockUnits.amount(x.balance / 1000, stockUnits.stockLabel(x.item)),
              ...(finance() ? [M(x.value)] : []),
            ]),
        ),
        finance() ? btn(tr('تصدير الحركات'), 'export', 'moves', 'small', 'download') : '',
      ) +
      `<div class="callout">${tr('نقل المواد من المستودع إلى صومعة الحظيرة لا ينشئ تكلفة. عند استهلاك العلف سجّل الكمية من الموقع الصحيح؛ تسجيل البيض لا يخصم العلف مرة أخرى.')}</div>`
    );
  }
  function dailyFeed() {
    const feeds = periodRows(state.materialMoves).filter(
      (x) => x.type === 'consume' && state.items.find((i) => i.code === x.item)?.group === 'feed',
    );
    const feedBy = {};
    for (const x of feeds) feedBy[x.date + '|' + x.flock] = (feedBy[x.date + '|' + x.flock] ?? 0) - x.qty;
    return feedBy;
  }
  function daily() {
    const rows = periodRows(state.dailyRecords);
    const entries = new Map(state.events.filter((e) => e.type === 'daily').map((e) => [e.ref, e]));
    const feedBy = dailyFeed();
    const r = state.report;
    return (
      header(
        tr('يومية الإنتاج'),
        tr('سجّل البيض كما جُمع، وسجّل العلف كما استُهلك. لا خصم تلقائي بينهما.'),
        eventBtn('daily', tr('إضافة يومية'), 'primary') +
          eventBtn('consume', tr('تسجيل استهلاك العلف')) +
          eventBtn('egg_waste', tr('تلف بيض مخزن')),
      ) +
      metrics([
        [tr('البيض المجمع'), F(r.flocks.reduce((s, x) => s + x.collected, 0)), tr('بيضة'), 'egg'],
        [tr('البيض المرفوض'), F(r.flocks.reduce((s, x) => s + x.rejected, 0)), tr('بيضة قبل المخزون'), 'alert'],
        [tr('البيض الصالح'), F(r.produced), tr('بيضة للمخزون'), 'stock'],
        [tr('العلف المستهلك'), F(r.flocks.reduce((s, x) => s + x.feedQty, 0) / 1000, 3), tr('كجم'), 'box'],
      ]) +
      panel(
        tr('السجل اليومي'),
        tr('سجل واحد لكل قطيع في اليوم. يُسجل النفوق خلال اليوم، ويظهر النقص في بداية اليوم التالي.'),
        table(
          [
            tr('التاريخ'),
            tr('القطيع'),
            tr('طيور البداية'),
            tr('البيض المجمع'),
            tr('المرفوض'),
            tr('الصالح'),
            tr('النفوق'),
            tr('علف (كجم)'),
            tr('التالف المخزن'),
            tr('طيور النهاية'),
          ],
          rows
            .slice()
            .reverse()
            .map((x) => [
              refText(x.date),
              refText(x.flock),
              N(x.birds),
              N(x.collected) + (entries.get(x.ref)?.eggUom ?
                `<br><small>${stockUnits.amount(entries.get(x.ref).collected, entries.get(x.ref).eggUom)}</small>` : ''),
              N(x.rejected),
              N(x.good),
              N(x.dead),
              feedBy[x.date + '|' + x.flock] === undefined
                ? pill(tr('غير مسجل'), 'open')
                : Q(feedBy[x.date + '|' + x.flock]),
              N(x.waste),
              N(x.endBirds),
            ]),
        ),
        btn(tr('تصدير اليومية'), 'export', 'daily', 'small', 'download'),
      ) +
      panel(
        tr('تنبيهات اكتمال التسجيل'),
        tr('عدم كفاية العلف لا يمنع حفظ البيض، لكنه يستدعي مراجعة حركة العلف قبل الإقفال.'),
        alerts(),
      )
    );
  }
  function sales() {
    const docs = selectedEvents(['sale', 'dispose']);
    return (
      header(
        tr('المبيعات والعملاء'),
        tr('اختر مصدر البيع من المخزون أو من إنتاج القطيع. سجّل القبض عند استلام المبلغ.'),
        eventBtn('sale', tr('فاتورة بيع'), 'primary') +
          eventBtn('receive', tr('قبض عميل')) +
          eventBtn('open_due', tr('ذمة افتتاحية')) +
          eventBtn('open_egg', tr('بيض افتتاحي')),
      ) +
      metrics([
        [tr('مبيعات بيض القطيع'), F(state.report.sales / 100, 2), tr('ريال'), 'sale'],
        [tr('مبيعات الأصناف'), F(state.report.itemSales / 100, 2), tr('ريال'), 'box'],
        [tr('عدد بيض القطيع المباع'), F(state.report.flocks.reduce((s, r) => s + r.sold, 0)), tr('بيضة'), 'egg'],
        [tr('ذمم العملاء'), F(state.report.receivables / 100, 2), tr('ريال'), 'wallet'],
        [tr('مخزون بيض القطيع'), F(state.report.eggQty), tr('بيضة'), 'stock'],
      ]) +
      panel(
        tr('فواتير الشهر'),
        tr('حجم العبوة محفوظ في كل فاتورة'),
        table(
          [
            tr('التاريخ'),
            tr('الفاتورة'),
            tr('العميل'),
            tr('القطيع أو المستودع'),
            tr('النوع'),
            tr('الكمية'),
            tr('سعر الوحدة'),
            tr('القيمة'),
            tr('الباقي'),
            '',
          ],
          docs
            .slice()
            .reverse()
            .map((e) => {
              const inv = state.invoices.find((x) => x.ref === e.ref);
              return [
                refText(e.date),
                refText(e.ref),
                E(e.party || '—'),
                inv?.lines ? '—' : e.item ? E(locName(e.location)) : refText(e.flock),
                inv?.lines ? btn(tr('بنود الفاتورة') + ' · ' + F(inv.lines.length),'detail',e.ref,'small ghost') :
                  E(e.item ? itemName(e.item) : e.type === 'dispose' ? tr('استبعاد قطيع') : e.product === 'eggs' ? tr('بيض') : tr('سماد')),
                e.item ? stockUnits.entered(e) + (e.uom ? `<br><small>${stockUnits.base(e)}</small>` : '')
                  : e.product === 'eggs' ? `${N(e.qty)} ${E(e.eggUom)} × ${N(e.pack)} ${tr('بيضة')}`
                  : e.product === 'manure' ? N(e.qty) : '—',
                e.price == null ? '—' : N(e.price, 4) + (inv?.foreign ? ' ' + E(inv.foreign.currency) : ''),
                M(inv?.total ?? 0),
                M(inv?.balance ?? 0),
                inv?.balance > 0 ? btn(tr('قبض'), 'settle', e.ref, 'small', 'wallet') : '—',
              ];
            }),
        ),
        btn(tr('تصدير CSV'), 'export', 'sales', 'small', 'download'),
      ) +
      panel(tr('كشف العملاء حتى نهاية الشهر'), tr('تُربط كل دفعة بالفاتورة المستحقة'), dues('ar'))
    );
  }
  function dues(side) {
    const rows = state.invoices.filter((x) => x.side === side && x.balance > 0);
    return table(
      [tr('الطرف'), tr('الفاتورة'), tr('التاريخ'), tr('الإجمالي'), tr('المسدد'), tr('الباقي'), ''],
      rows.map((x) => [
        E(x.party),
        refText(x.ref),
        refText(x.date),
        M(x.total),
        M(x.paid),
        M(x.balance),
        btn(side === 'ar' ? tr('قبض') : tr('سداد'), 'settle', x.ref, 'small', 'wallet'),
      ]),
      {
        total: rows.length
          ? [
              tr('الإجمالي'),
              '—',
              '—',
              M(rows.reduce((s, x) => s + x.total, 0)),
              M(rows.reduce((s, x) => s + x.paid, 0)),
              M(rows.reduce((s, x) => s + x.balance, 0)),
              '',
            ]
          : null,
      },
    );
  }
  function accountingContext() {
    const opened = state;
    return { state, month, tr, E, I, M, F, TYPE, btn, eventBtn, pill, panel, header, table, metrics, list,
      empty, refText, periodRows, csv, monthName, today, currentStatus, withPeriod, closeReport, stockUnits,
      field, dialog, formHTML, tf, nf, sf, df, defaultDate, newRef, noteField, download, api, isOwner:owner(),
      isCurrent:()=>state === opened && page==='accounts' && finance(),
      redraw: draw, tenant: user.tenant, sessionKey: user, openAccounting };
  }
  function accounts() {
    return accountingPage(accountingContext(), accountingPath);
  }
  function openAccounting(path, scroll = true) {
    const route = farmRoute(path);
    if (route?.page !== 'accounts') return;
    accountingPath = route.url;
    writeURL(currentURL(), true);
    draw();
    if (scroll) window.scrollTo(0, 0);
  }
  function showInvoice(ref) {
    const d = document.getElementById('dialog');
    d.reopen = () => showInvoice(ref);
    const taxDocument = state.taxDocuments?.rows.find(row => row.ref === ref && row.status !== 'rejected');
    const preview = taxDocument ? btn(tr('الفوترة الإلكترونية السعودية'), 'acc-tax-view', taxDocument.uuid) : '';
    dialog(tr('طباعة الفاتورة'), ref, invoicePrint(accountingContext(), ref) +
      '<div class="form-foot">' + preview + btn(tr('طباعة'), 'acc-print', '', 'primary') + '</div>');
  }
  function reports() {
    const tabs = [
      ['cost', tr('تكلفة القطيع والبيض')],
      ['profit', tr('نتيجة التشغيل')],
      ['stock', tr('المخزون')],
      ['trial', tr('ميزان المراجعة')],
      ['journal', tr('القيود والأستاذ')],
      ['balance', tr('المركز المالي')],
      ['close', tr('إقفال الشهر')],
    ];
    const tools = `<label class="caption" for="flockFilter">${tr('القطيع')}</label><select id="flockFilter" class="select-top"><option value="">${tr('جميع القطعان')}</option>${state.report.flocks.map((r) => `<option value="${E(r.flock)}" ${flockFilter === r.flock ? 'selected' : ''}>${E(r.flock)}</option>`).join('')}</select>${btn(tr('تصدير التقرير'), 'export', reportTab, '', 'download')}`;
    const body = {
      cost: costReport,
      profit: profitReport,
      stock: stockReport,
      trial: trialReport,
      journal: journalReport,
      balance: balanceReport,
      close: closeReport,
    }[reportTab]();
    return (
      header(
        tr('التقارير والتكلفة الشهرية'),
        tr('التقارير المالية للمزرعة كاملة؛ يمكن اختيار القطيع في تقارير التكلفة والبيض.'),
        currentStatus() + (reportTab === 'close' ? '' : tools),
      ) +
      `<nav class="tabs" aria-label="${tr('التقارير والإقفال')}">${tabs.map(([id, l]) => `<a href="${E(reportURL(id))}" class="${reportTab === id ? 'active' : ''}" data-action="report-tab" data-value="${id}" ${reportTab === id ? 'aria-current="page"' : ''}>${E(l)}</a>`).join('')}</nav>` +
      body
    );
  }
  function costReport() {
    const rows = selectedRows();
    return (
      panel(
        tr('تفصيل تكلفة الإنتاج'),
        tr('التكلفة الفعلية، وليست وصفة علف معيارية'),
        table(
          [tr('البند'), ...rows.map((r) => r.flock), tr('الإجمالي')],
          Object.entries(COST)
            .filter(([k]) => !['chicks', 'opening'].includes(k))
            .map(([k, l]) => [
              E(l),
              ...rows.map((r) => M(r.costs[k] ?? 0)),
              M(rows.reduce((s, r) => s + (r.costs[k] ?? 0), 0)),
            ]),
          {
            total: [
              tr('الإجمالي'),
              ...rows.map((r) => M(r.productionCost)),
              M(rows.reduce((s, r) => s + r.productionCost, 0)),
            ],
          },
        ),
      ) +
      panel(
        tr('تكلفة الوحدة لكل قطيع'),
        tr('لا تقرب تكلفة البيضة قبل حساب تكلفة الطبق؛ إذا لم يوجد إنتاج صالح تظهر التكلفة غير الموزعة'),
        table(
          [tr('القطيع'), tr('البيض الصالح'), tr('التكلفة'), tr('تكلفة البيضة'), tr('طبق 30 بيضة'), tr('غير موزع')],
          rows.map((r) => [
            refText(r.flock),
            N(r.produced),
            M(r.productionCost),
            N(r.unitCost, 8),
            r.unitCost == null ? '—' : N(r.unitCost * 30, 2),
            M(r.unallocated),
          ]),
        ),
      ) +
      panel(
        tr('تكلفة القطيع قبل الإنتاج'),
        tr('التكلفة المجمعة حتى الجاهزية أو نهاية الفترة'),
        table(
          [
            tr('القطيع'),
            tr('إجمالي التهيئة'),
            tr('عدد الجاهزية'),
            tr('تكلفة الطائر الجاهز'),
            tr('رصيد القطيع الصافي'),
          ],
          rows.map((r) => [
            refText(r.flock),
            M(r.rearingCost),
            N(r.readyCount),
            r.readyCount ? M(r.rearingCost / r.readyCount) : '—',
            M(r.flockNet),
          ]),
        ),
      ) +
      panel(
        tr('حركة تكلفة الإنتاج عبر الأشهر'),
        tr('التاريخ حتى الشهر المختار'),
        table(
          [tr('الشهر'), tr('الإنتاج الصالح'), tr('التكلفة'), tr('تكلفة البيضة'), tr('النتيجة')],
          state.history
            .filter((h) => h.flocks.some((r) => !flockFilter || r.flock === flockFilter))
            .map((h) => {
              const rr = h.flocks.filter((r) => !flockFilter || r.flock === flockFilter);
              const c = rr.reduce((s, r) => s + r.productionCost, 0),
                n = rr.reduce((s, r) => s + r.produced, 0);
              return [
                E(monthName(h.month)),
                N(n),
                M(c),
                n ? N(c / n / 100, 4) : '—',
                M(rr.reduce((s, r) => s + r.result, 0)),
              ];
            }),
        ),
      )
    );
  }
  function profitReport() {
    const r = state.report,
      rows = selectedRows(),
      sumKey = (k) => rows.reduce((s, x) => s + (x[k] ?? 0), 0),
      revenue = sumKey('sales'),
      cogs = sumKey('cogs'),
      gross = revenue - cogs,
      result = sumKey('result') + (flockFilter ? 0 : r.farmIncome - r.farmExpense);
    return (
      panel(
        flockFilter ? tr('نتيجة القطيع') + ' ' + flockFilter : tr('نتيجة التشغيل للمزرعة'),
        tr('قبل التمويل والضرائب — على أساس التكلفة الإدارية'),
        list([
          [tr('مبيعات بيض القطيع'), M(revenue)],
          [tr('ناقص: تكلفة المبيعات'), M(-cogs)],
          [tr('مجمل ربح البيض'), M(gross)],
          [tr('إيراد السماد'), M(sumKey('manure'))],
          [tr('ناقص: تلف البيض'), M(-sumKey('loss'))],
          [tr('ناقص: الإدارة والتوزيع'), M(-sumKey('admin'))],
          [tr('إيراد استبعاد القطيع'), M(sumKey('disposalSales'))],
          [tr('ناقص: رصيد القطيع المستبعد'), M(-sumKey('disposalCost'))],
          [tr('ناقص: إنتاج غير موزع'), M(-sumKey('unallocated'))],
          ...(!flockFilter
            ? [
                [tr('مبيعات الأصناف'), M(r.itemSales)],
                [tr('تكلفة مبيعات الأصناف'), M(-r.itemCogs)],
                [tr('مجمل ربح الأصناف'), M(r.itemSales - r.itemCogs)],
                [tr('إيرادات أخرى للمزرعة'), M(r.farmIncome - r.itemSales)],
                [tr('مصروفات أخرى للمزرعة'), M(r.itemCogs - r.farmExpense)],
              ]
            : []),
        ]) +
          `<div class="total-row"><span>${tr('نتيجة التشغيل')}</span><strong class="${resultClass(result)}" style="font-size:23px">${SR(result)}</strong></div>`,
      ) +
      `<div class="callout">${tr('نتيجة القطيع لا تتضمن المصاريف المشتركة غير الموزعة عليه. لا تساوي النتيجة رصيد البنك؛ القبض والسداد مستقلان عن الاستحقاق.')}</div>`
    );
  }
  function stockReport() {
    const rows = selectedRows();
    return (
      panel(
        tr('مطابقة مخزون بيض القطيع'),
        tr('متوسط دوري مرجح للبيض حسب القطيع، مع ترحيل كمية وقيمة أول المدة'),
        table(
          [
            tr('القطيع'),
            tr('أول المدة'),
            tr('الإنتاج'),
            tr('المباع'),
            tr('التالف'),
            tr('آخر المدة'),
            tr('تكلفة المباع'),
            tr('تكلفة التلف'),
            tr('قيمة الباقي'),
          ],
          rows.map((r) => [
            refText(r.flock),
            N(r.openingQty),
            N(r.produced),
            N(r.sold),
            N(r.waste),
            N(r.closingQty),
            M(r.cogs),
            M(r.loss),
            M(r.closingValue),
          ]),
        ),
      ) +
      panel(
        tr('مخزون المواد حتى نهاية الفترة'),
        tr('الأصناف لا تخلط عند حساب المتوسط المتحرك'),
        table(
          [tr('الصنف'), tr('الكمية'), tr('وحدة المخزون'), tr('ما يعادله بالوحدات الأخرى'), tr('القيمة')],
          state.inventory.map((i) => [E(i.name), Q(i.qty), E(i.unit), stockUnits.equivalents(i), M(i.value)]),
        ),
        btn(tr('تصدير CSV'), 'export', 'inventory', 'small', 'download'),
      )
    );
  }
  function trialReport() {
    const rows = state.trial.filter((x) => x.debit || x.credit);
    return (
      panel(
        tr('ميزان المراجعة (تراكمي)'),
        tr('بعد تسويات التكلفة، وقبل إقفال حسابات الإيرادات والمصروفات السنوية'),
        table(
          [tr('الحساب'), tr('الاسم'), tr('مدين'), tr('دائن')],
          rows.map((x) => [refText(x.account), E(x.name), M(x.debit), M(x.credit)]),
          { total: ['', tr('الإجمالي'), M(state.trialTotal), M(state.trialTotal)] },
        ),
      ) +
      `<div class="callout">${I('check')} ${tr('مجموع المدين يساوي مجموع الدائن. هذا اختبار اتزان، ويجب أيضًا مطابقة الجرد والذمم والمستندات.')}</div>`
    );
  }
  function journalReport() {
    const entries = state.journal;
    const filtered = ledgerAccount
      ? entries.filter((j) => j.lines.some((l) => l.account === ledgerAccount))
      : periodRows(entries);
    const lines = filtered.flatMap((j) =>
      j.lines
        .filter((l) => !ledgerAccount || l.account === ledgerAccount)
        .map((l, i) => [
          refText(j.date),
          refText(j.ref),
          E(j.desc),
          E(j.flock || '—'),
          refText(l.account),
          E(state.accounts[l.account][0]),
          M(l.debit),
          M(l.credit),
        ]),
    );
    const select = `<select id="ledgerAccount" class="select-top"><option value="">${tr('قيود الشهر')}</option>${Object.entries(
      state.accounts,
    )
      .map(([k, v]) => `<option value="${k}" ${ledgerAccount === k ? 'selected' : ''}>${k} · ${E(v[0])}</option>`)
      .join('')}</select>`;
    return (
      panel(
        ledgerAccount ? tr('دفتر الأستاذ:') + ' ' + state.accounts[ledgerAccount][0] : tr('دفتر اليومية'),
        tr('تتبع القيد إلى مرجعه؛ قيود تكلفة البيض والتالف والإهلاك تحسب في نهاية الشهر.'),
        table(
          [
            tr('التاريخ'),
            tr('المرجع'),
            tr('البيان'),
            tr('القطيع'),
            tr('الحساب'),
            tr('اسم الحساب'),
            tr('مدين'),
            tr('دائن'),
          ],
          lines,
        ),
        select,
      ) +
      (ledgerAccount
        ? panel(
            tr('رصيد الحساب التراكمي'),
            tr('حتى نهاية الشهر'),
            list([
              [tr('صافي الرصيد'), M(state.balances[ledgerAccount])],
              [
                tr('إجمالي المدين'),
                M(
                  filtered
                    .flatMap((j) => j.lines)
                    .filter((l) => l.account === ledgerAccount)
                    .reduce((s, l) => s + l.debit, 0),
                ),
              ],
              [
                tr('إجمالي الدائن'),
                M(
                  filtered
                    .flatMap((j) => j.lines)
                    .filter((l) => l.account === ledgerAccount)
                    .reduce((s, l) => s + l.credit, 0),
                ),
              ],
            ]),
          )
        : '')
    );
  }
  function balanceReport() {
    const assets = state.trial.filter((x) => x.group === 'asset' && (x.debit || x.credit));
    const others = state.trial.filter((x) => ['liability', 'equity'].includes(x.group) && (x.debit || x.credit));
    return `<div class="grid2">${panel(tr('الأصول الإدارية'), tr('صافي القيم الدفترية'), list(assets.map((x) => [x.name, M(x.debit - x.credit)])) + `<div class="total-row"><span>${tr('إجمالي الأصول')}</span><strong>${SR(state.netAssets)}</strong></div>`)}${panel(tr('الالتزامات وحقوق المالك'), tr('مع النتيجة التراكمية'), list([...others.map((x) => [x.name, M(x.credit - x.debit)]), [tr('النتائج التراكمية'), M(state.earnings)]]) + `<div class="total-row"><span>${tr('إجمالي الالتزامات والحقوق')}</span><strong>${SR(state.liabilities + state.equity)}</strong></div>`)}</div><div class="callout">${tr('هذا مركز مالي إداري ولا يشمل الزكاة أو الفوترة الإلكترونية أو إعداد الإقرارات الضريبية.')}</div>`;
  }
  function monthlyDesk() {
    return monthlyReports({ tr, E, I, btn, pill, panel, state, tenant: user.tenant, monthName, stamp: subscriptionDate });
  }
  // Earlier months of a range may still be printing. Update their cards
  // without resetting the confirmation checkbox or an open review dialog.
  function watchMonthlyFiles(view, workspace, attempts = 30) {
    setTimeout(async () => {
      if (view !== state || !workspace.isConnected) return;
      try {
        const { reports } = await api('monthly-reports?month=' + view.month);
        if (view !== state || !workspace.isConnected) return;
        for (const old of view.monthlyReports) {
          const saved = reports.find(r => r.version === old.version);
          if (old.pdfStatus !== 'pending' || !saved || saved.pdfStatus === 'pending') continue;
          old.pdfStatus = saved.pdfStatus;
          const card = workspace.querySelector(`.monthly-edition[data-version="${old.version}"]`);
          if (card) card.outerHTML = monthlyDesk().item(old);
        }
      } catch {
        // A disconnected client can still retry the same edition manually.
      }
      if (attempts > 1 && view.monthlyReports.some(r => r.pdfStatus === 'pending'))
        watchMonthlyFiles(view, workspace, attempts - 1);
    }, 3000);
  }
  function closeReport() {
    const closed = state.closedThrough;
    const open = !closed || closed < month + '-01';
    const review = open ? `
      ${alerts(false)}
      <div class="close-check"><label class="checkbox-row"><input id="closeConfirm" type="checkbox">
        ${tr('أؤكد اكتمال جرد المواد والبيض والطيور، ومراجعة الاستحقاقات والأصول والذمم والنقدية والمستندات لجميع الفترات المراد إقفالها.')}</label></div>` : '';
    return monthlyDesk().archive() + panel(
      tr('اعتماد تكلفة الشهر'),
      tr('يقفل النظام كل الفترات حتى نهاية الشهر المحدد؛ لا يمكن تعديل مستند في فترة مقفلة.'),
      `<div class="rowline"><span>${tr('آخر تاريخ مقفل')}</span>${closed ? pill(closed, 'closed') : pill(tr('لم يتم الإقفال'), 'open')}</div>
      ${review}
      <div class="actions">
        ${open ? btn(tr('اعتماد وإقفال حتى {month}', { month: monthName(month) }), 'close-period', '', 'primary', 'check') : ''}
        ${owner() && closed ? btn(tr('إعادة فتح آخر شهر'), 'reopen', '', '', 'clock') : ''}
        ${open && state.warnings.length ? btn(tr('تصدير التنبيهات'), 'export', 'close', 'small', 'download') : ''}
      </div>
      <p class="caption" style="margin-top:10px">${tr('الإقفال يثبت الفترة إجرائيًا، ولا يغلق حسابات الدخل سنويًا. يشترط انتهاء الشهر واكتمال اليومية واستهلاك العلف المسجل لكل يوم إنتاج.')}</p>`,
    );
  }
  async function showMonthlyReport(version) {
    const query = new URLSearchParams({ month });
    if (version) query.set('version', version);
    const { report, html } = await api('monthly-report?' + query);
    function open() {
      const d = document.getElementById('dialog');
      const { title, subtitle, body } = monthlyDesk().viewer(report);
      d.reopen = open;
      dialog(title, subtitle, body, d);
      d.querySelector('iframe').srcdoc = html;
    }
    open();
  }
  function documentResults() {
    const editable = new Set(
      state.events.filter((e) => e.date > state.closedThrough && eventTextFields(e).length).map((e) => e.ref),
    );
    const rows = state.records
      .slice()
      .reverse()
      .filter((x) => matchesSearch(search, x.ref, x.detail, x.note, TYPE[x.type], x.date));
    return table(
      [tr('التاريخ'), tr('المرجع'), tr('نوع الحركة'), tr('البيان'), tr('القيمة'), tr('الملاحظة'), ''],
      rows
        .slice(0, 300)
        .map((x) => [
          refText(x.date),
          refText(x.ref),
          E(TYPE[x.type]),
          E(x.detail || '—'),
          M(x.value),
          E(x.note || '—'),
          `<div class="actions">${btn(tr('عرض'), 'detail', x.ref, 'small')}${editable.has(x.ref) ? editTextButton('event', x.ref) : ''}${x.date > state.closedThrough ? btn(tr('إلغاء'), 'void', x.ref, 'small danger') : ''}</div>`,
        ]),
    );
  }
  function auditPage() {
    return (
      header(
        tr('سجل العمليات والتدقيق'),
        tr('كل مستند له مرجع؛ الإلغاء الموثق يعيد الحساب ولا يمحو الأصل من السجل'),
        btn(tr('تصدير الحركات'), 'export', 'records', '', 'download'),
      ) +
      panel(
        tr('الحركات المعتمدة حتى نهاية الشهر'),
        tr('ابحث برقم المستند أو وصفه، ثم اعرض تفاصيله أو ألغِ حركة غير مقفلة.'),
        `<div style="margin-bottom:10px"><input class="searchbox" id="search" type="search" dir="auto"
          aria-label="${tr('بحث في المستندات…')}" placeholder="${tr('بحث في المستندات…')}" value="${E(search)}"></div>
          <div id="document-results">${documentResults()}</div>`,
      ) +
      panel(
        tr('سجل المراجعة'),
        tr('آخر 500 نشاط؛ يشمل الإضافات والإلغاء والإقفال وإعادة الفتح'),
        table(
          [tr('الوقت'), tr('المستخدم'), tr('الإجراء'), tr('التفاصيل')],
          audit.map((x) => [
            refText(x.time.slice(0, 19).replace('T', ' ')),
            E(x.actor),
            E(
              {
                add: tr('إضافة'),
                budget: tr('الموازنة'),
                accountingSettings: tr('إعدادات المحاسبة'),
                eInvoice: tr('الفوترة الإلكترونية السعودية'),
                bankSync: tr('مزامنة الحركات البنكية'),
                bankSchedule: tr('جدولة المزامنة البنكية'),
                rateSchedule: tr('جدولة أسعار الصرف'),
                rateSync: tr('جلب أسعار الصرف'),
                void: tr('إلغاء'),
                close: tr('إقفال'),
                reopen: tr('إعادة فتح'),
                reconstruct: tr('إنشاء تقرير لفترة مقفلة سابقًا'),
                master: tr('تعريف'),
                translation: tr('تعديل النص'),
                seed: tr('تهيئة مثال'),
                settings: tr('إعدادات'),
                user: tr('مستخدم'),
              }[x.action] ?? x.action,
            ),
            E(x.detail),
          ]),
        ),
      )
    );
  }
  function syncUserLanguageRows(listing) {
    // Keep the table, focus and unsaved forms in place. Setting the select
    // value directly does not trigger the administrator's change handler.
    const saved = new Map(listing.map((row) => [row.username, row.language]));
    const controls = new Map(
      [...root.querySelectorAll('select[data-user-language]')].map((el) => [el.dataset.userLanguage, el]),
    );
    for (const account of users) {
      const next = saved.get(account.username);
      if (!next || next === account.language || !Object.hasOwn(languages, next)) continue;
      const select = controls.get(account.username);
      if (!select) continue;
      account.language = next;
      select.value = next;
      select.querySelector('option[value=""]')?.remove();
    }
  }
  function userLanguagePicker(account) {
    const label = tr('اللغة المفضلة للمستخدم {name}', { name: account.username });
    return `<select class="select-top" data-user-language="${E(account.username)}" aria-label="${E(label)}">
      ${account.language ? '' : `<option value="" selected disabled>${tr('عند أول دخول')}</option>`}
      ${languageOptions(account.language)}
    </select>`;
  }
  async function changeUserLanguage(select) {
    const account = users.find((row) => row.username === select.dataset.userLanguage);
    if (!account || !owner()) return;
    if (loading) {
      select.value = account.language ?? '';
      return;
    }
    if (account.username === user.username) return switchLanguage(select);
    select.disabled = true;
    refreshing++;
    try {
      const saved = await api('user-language', {
        method: 'POST',
        body: { username: account.username, language: select.value },
      });
      account.language = saved.language;
      select.querySelector('option[value=""]')?.remove();
      toast(tr('تم حفظ اللغة المفضلة للمستخدم {name}', { name: account.username }));
    } catch (err) {
      select.value = account.language ?? '';
      throw err;
    } finally {
      refreshing--;
      select.disabled = false;
    }
  }
  const translationIds = ['ar', 'en', 'hi'];
  const translationKey = (row) => JSON.stringify([row.kind, row.key, row.field]);
  function translationLabels() {
    const kinds = {
      ...(owner() ? { farm: tr('المزرعة'), user: tr('المستخدم') } : {}),
      barn: tr('الحظيرة'),
      item: tr('الصنف'),
      location: tr('المستودع / الصومعة'),
      event: tr('المستندات'),
    };
    const fields = {
      name: tr('الاسم'),
      unit: tr('وحدة القياس'),
      note: tr('ملاحظة'),
      party: tr('الطرف'),
      category: tr('بند المصروف'),
    };
    const origins = {
      auto: tr('ترجمة آلية'),
      manual: tr('تعديل يدوي'),
      missing: tr('ترجمة ناقصة'),
      source: tr('نص أصلي'),
      builtin: tr('ترجمة مدمجة'),
    };
    return { kinds, fields, origins };
  }
  function translationBadge(origin, labels) {
    const icon = { auto: 'sparkle', manual: 'edit', source: 'daily', builtin: 'box', missing: 'alert' }[origin];
    return `<span class="translation-badge" data-origin="${E(origin)}">${I(icon)}${E(labels.origins[origin])}</span>`;
  }
  function translationTitle(row, labels) {
    if (row.kind === 'farm') return tr('اسم المزرعة');
    const group = row.kind === 'event' ? TYPE[row.type] : labels.kinds[row.kind];
    return row.field === 'name' && row.kind !== 'event' ? group : group + ' · ' + labels.fields[row.field];
  }
  function translationsPage() {
    const { query, kind, origin } = translationView;
    const labels = translationLabels();
    const options = (items, selected) =>
      Object.entries(items)
        .map(
          ([value, label]) =>
            `<option value="${E(value)}" ${value === selected ? 'selected' : ''}>${E(label)}</option>`,
        )
        .join('');
    const actions = btn(tr('العودة للإعدادات'), 'back-settings', '', '', 'settings');
    return (
      header(
        tr('إدارة ترجمات المدخلات'),
        tr('راجع النصوص في جميع الفترات وعدّل أي لغة دون تغيير لغة الموقع.'),
        actions,
      ) +
      `<section class="panel translations">
      <div class="translation-tools">
        <label class="translation-search">${I('search')}
          <input id="translation-search" class="searchbox" type="search" dir="auto" value="${E(query)}"
              placeholder="${E(tr('بحث بالنص أو الرمز أو المرجع'))}" aria-label="${E(tr('بحث بالنص أو الرمز أو المرجع'))}">
        </label>
        <select class="select-top" id="translation-kind" aria-label="${tr('نوع السجل')}"><option value="">${tr('جميع السجلات')}</option>${options(labels.kinds, kind)}</select>
        <select class="select-top" id="translation-origin" aria-label="${tr('مصدر النص')}"><option value="">${tr('جميع المصادر')}</option>${options(labels.origins, origin)}</select>
        ${btn(tr('تحديث القائمة'), 'reload-translations', '', '', 'refresh')}
      </div>
      <div id="translation-results">${translationResults()}</div>
    </section>`
    );
  }
  function translationResults() {
    const view = translationView;
    const labels = translationLabels();
    const needle = view.query.trim();
    const rows = view.rows.filter((row) => {
      if (view.kind && row.kind !== view.kind) return false;
      const texts = Object.values(row.translations);
      if (view.origin && !texts.some((text) => text.origin === view.origin)) return false;
      return matchesSearch(needle, row.key, row.date, translationTitle(row, labels), ...texts.map((text) => text.value));
    });
    const size = 15;
    const last = Math.max(0, Math.ceil(rows.length / size) - 1);
    view.index = Math.max(0, Math.min(view.index, last));
    const start = size * view.index;
    const count = rows.length
      ? tr('عرض {first}–{last} من {total}', {
          first: '\u2066' + F(start + 1),
          last: F(Math.min(start + size, rows.length)) + '\u2069',
          total: F(rows.length),
        })
      : tr('لا توجد نتائج');
    const reset =
      view.kind || view.origin || needle
        ? btn(tr('مسح عوامل التصفية'), 'clear-translations', '', 'small ghost', 'close')
        : '';
    const bar = `<div class="translation-summary"><span role="status">${E(count)}</span>${reset}</div>`;
    if (!rows.length) return bar + empty(tr('لا توجد نصوص مطابقة'), tr('جرّب كلمة أخرى أو غيّر عوامل التصفية.'));
    const heads = translationIds.map((code) => `<th lang="${code}" scope="col">${languages[code]}</th>`).join('');
    const body = rows
      .slice(start, start + size)
      .map((row) => {
        const { kind, key, field, translations, locked } = row;
        const title = translationTitle(row, labels);
        const cells = translationIds
          .map((code) => {
            const { value, origin } = translations[code];
            return `<td class="translation-cell">
          <span class="translation-mobile-lang" lang="${code}">${languages[code]}</span>
          <div class="translation-value" lang="${code}" dir="auto">${E(value || '—')}</div>
          ${translationBadge(origin, labels)}
        </td>`;
          })
          .join('');
        return `<tr data-translation-row data-kind="${E(kind)}" data-key="${E(key)}" data-field="${E(field)}">
        <th scope="row">${E(title)}
          ${kind === 'farm' ? '' : `<div>${refText(key)}</div>`}
          ${row.date ? `<time dir="ltr" class="caption">${E(row.date)}</time>` : ''}
        </th>
        ${cells}
        <td class="translation-edit">${locked ? pill(tr('مقفل'), 'closed') : btn(tr('تعديل'), 'edit-translation', translationKey(row), 'small', 'edit')}</td>
      </tr>`;
      })
      .join('');
    const pages = last
      ? `<nav class="translation-pages" aria-label="${tr('صفحات الترجمات')}">
      <button type="button" class="btn small" data-action="translation-page" data-value="-1" ${view.index === 0 ? 'disabled' : ''}>${tr('السابق')}</button>
      <span class="caption">${E(tr('صفحة {current} من {total}', { current: F(view.index + 1), total: F(last + 1) }))}</span>
      <button type="button" class="btn small" data-action="translation-page" data-value="1" ${view.index === last ? 'disabled' : ''}>${tr('التالي')}</button>
    </nav>`
      : '';
    return `${bar}<table class="translation-table" tabindex="-1" aria-label="${tr('إدارة ترجمات المدخلات')}">
      <thead><tr><th scope="col">${tr('السجل والحقل')}</th>${heads}<th scope="col"><span class="screen-reader-only">${tr('تعديل')}</span></th></tr></thead>
      <tbody>${body}</tbody>
    </table>${pages}`;
  }
  function updateTranslationResults(index = 0) {
    translationView.index = index;
    document.getElementById('translation-results').innerHTML = translationResults();
  }
  function translationDialog(id, row) {
    if (!row || row.locked) return;
    const labels = translationLabels();
    const limit = row.kind === 'user' ? 80 : row.field === 'unit' ? 30 : row.field === 'note' ? 500 : 160;
    const controls = translationIds
      .map((code) => {
        const { origin, value } = row.translations[code];
        const attrs = `id="translation-${code}" name="${code}" lang="${code}" dir="${code === 'ar' ? 'rtl' : 'ltr'}" maxlength="${limit}" ${value ? 'required' : ''}`;
        const control =
          row.field === 'note'
            ? `<textarea ${attrs}>${E(value)}</textarea>`
            : `<input type="text" ${attrs} value="${E(value)}">`;
        return `<div class="field">
        <label for="translation-${code}"><span lang="${code}">${languages[code]}</span>${translationBadge(origin, labels)}</label>
        ${control}
      </div>`;
      })
      .join('');
    dialog(
      tr('تعديل الترجمات'),
      translationTitle(row, labels) + (row.kind === 'farm' ? '' : ' · ' + row.key),
      `<form id="translation-form" data-record="${E(id)}" data-version="${E(row.version)}">
        ${controls}
        <p class="callout">${E(tr('عدّل لغة واحدة أو أكثر. إذا غيّرت الأصل، تتجدد الترجمات الآلية وتبقى التصحيحات اليدوية محفوظة.'))}</p>
        <div class="form-error" role="alert"></div>
        <div class="form-foot">
          <button class="btn primary" type="submit">${I('check')}${tr('حفظ الترجمات')}</button>
          ${btn(tr('رجوع'), 'close-dialog')}
        </div>
      </form>`,
    );
  }
  function subscriptionDate(value, includeTime = false) {
    return new Intl.DateTimeFormat(locale(), {
      timeZone: 'Asia/Riyadh',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      ...(includeTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    }).format(new Date(value));
  }
  function planLanguage(offer) {
    return [language, 'ar', 'en', 'hi'].find((code) => offer.names[code]);
  }
  function planName({ plan, package: offer }) {
    if (offer) return offer.names[planLanguage(offer)];
    return (
      {
        unlimited: tr('بلا مدة محددة'),
        monthly: tr('خطة شهرية'),
        annual: tr('خطة سنوية'),
        trial: tr('فترة تجريبية'),
        custom: tr('مدة مخصصة'),
      }[plan] ?? tr('باقة اشتراك')
    );
  }
  const trialPolicy = () =>
    tr('بعد انتهاء التجربة يتوقف دخول فريق المزرعة حتى تفعيل باقة أو تجديد الاشتراك من الإدارة.');
  function planTerms(offer) {
    const price = offer.price == null ? tr('تواصل مع الإدارة لمعرفة السعر') : `${N(offer.price, 2)} ${tr('ر.س')}`;
    const duration = new Intl.NumberFormat(locale(), {
      style: 'unit',
      unit: offer.unit,
      unitDisplay: 'long',
    }).format(offer.duration);
    return `<span class="plan-terms"><span class="plan-price">${price}</span>
      <span class="plan-duration">${I('calendar')}${E(duration)}</span></span>`;
  }
  function planFeatures(offer) {
    const code = planLanguage(offer);
    const features = offer.features[code] || [];
    if (!features.length) return '';
    return `<span class="plan-features" role="list" lang="${code}">${features
      .map((feature) => `<span role="listitem">${I('check')}<bdi>${E(feature)}</bdi></span>`)
      .join('')}</span>`;
  }
  function planSnapshot(record, showName = true) {
    const offer = record.package;
    const name = showName ? `<bdi>${E(planName(record))}</bdi>` : '';
    if (!offer) return name;
    const features = planFeatures(offer);
    return `<div class="plan-snapshot">${name}${planTerms(offer)}
      ${features ? `<details><summary>${tr('مميزات الباقة')}</summary>${features}</details>` : ''}</div>`;
  }
  const availablePlans = (sub) => (sub.plans ?? []).filter((offer) => offer.active);
  const noPlans = () =>
    `<p class="callout">${tr('لا توجد باقات متاحة حاليًا. تواصل مع مدير النظام لتجديد الاشتراك.')}</p>`;
  function planField(sub, required, selection) {
    const offers = availablePlans(sub);
    const current = offers.find((offer) => offer.id === sub.plan);
    const selected = selection ?? current?.id ?? (required ? offers[0]?.id : '');
    const cards = offers
      .map(
        (offer) => `<label class="plan-card">
        <span class="plan-name"><input type="radio" name="plan" value="${E(offer.id)}"
          data-version="${E(offer.version)}" required ${selected === offer.id ? 'checked' : ''}>
          <bdi lang="${planLanguage(offer)}">${E(planName({ package: offer }))}</bdi></span>
        ${planTerms(offer)}${planFeatures(offer)}
      </label>`,
      )
      .join('');
    return `<fieldset class="plan-picker"><legend>${tr('الباقة المطلوبة')}</legend>
      <div class="plan-choices">${cards}</div>
      ${required ? '' : `<label class="plan-unspecified"><input type="radio" name="plan" value="" required ${!selected ? 'checked' : ''}>${tr('دون تفضيل')}</label>`}
    </fieldset>`;
  }
  function selectedPlan(form) {
    const choice = form.querySelector('input[name=plan]:checked');
    if (!choice) throw new Error(tr('تغيّرت الباقات المتاحة. راجع التفاصيل واختر باقة من جديد.'));
    return choice.value ? { plan: choice.value, planVersion: Number(choice.dataset.version) } : {};
  }
  function requestDetails(request) {
    const plan = request.plan
      ? `<div class="requested-plan">${tr('الباقة المطلوبة')} · ${planSnapshot(request)}</div>`
      : '';
    const refusal =
      request.status === 'declined' && request.reason
        ? `<div class="renewal-reason"><b>${tr('سبب الرفض')}</b><p dir="auto">${E(request.reason)}</p></div>`
        : '';
    return plan + refusal;
  }
  // Only validated owner credentials reveal the renewal option. The login
  // form holds the credentials until submission, never the renewal panel.
  function expiredOffer(login, sub, selection) {
    document.getElementById('expired-subscription')?.remove();
    login.expiredSubscription = sub;
    if (!sub) return;
    const request = sub.renewal;
    const pending = request?.status === 'pending';
    const offers = availablePlans(sub);
    if (pending || !offers.length) login.elements.password.value = '';
    const title = sub.plan === 'trial' ? tr('انتهت التجربة المجانية') : tr('انتهى اشتراك المزرعة');
    const details =
      request && request.status !== 'approved'
        ? `<div class="renewal-history" data-renewal="${E(request.status)}">
          <strong>${E(renewalLabel(request))}</strong>${requestDetails(request)}</div>`
        : '';
    const action = pending
      ? `<p>${tr('يمكنك تسجيل الدخول بعد موافقة مدير النظام على طلبك.')}</p>`
      : !offers.length
        ? noPlans()
        : `<form id="expired-renewal-form">
          <p>${tr('اختر باقة واطلب تفعيلها من مدير النظام لاستئناف الدخول.')}</p>
          ${planField(sub, true, selection)}
          <div class="form-error" role="alert"></div>
          <button type="submit" class="btn primary">${I('check')}${tr('إرسال الطلب')}</button>
        </form>`;
    login.insertAdjacentHTML(
      'afterend',
      `<section id="expired-subscription" aria-labelledby="expired-title" tabindex="-1">
      <h3 id="expired-title">${title}</h3>
      <p>${tr('رمز المزرعة')} · <bdi dir="ltr">${E(sub.tenant)}</bdi></p>
      <p>${tr('تاريخ الانتهاء')} · ${E(subscriptionDate(sub.end))}</p>
      ${details}${action}
    </section>`,
    );
    document.getElementById('expired-subscription').focus();
  }
  function subscriptionAlert() {
    const sub = state.subscription;
    if (owner() && page === 'dashboard' && sub?.plan === 'trial' && !sub.expiring)
      return `<aside class="trial-overview">
        ${I('calendar')}<div><strong>${tr('تجربتك المجانية سارية حتى نهاية يوم {date}', { date: E(subscriptionDate(sub.end)) })}</strong></div>
        ${btn(tr('عرض الاشتراك'), 'nav', 'subscription', 'small', 'calendar')}
      </aside>`;
    if (!owner() || !sub?.expiring) return '';
    const days = sub.daysRemaining;
    const message =
      days === 0
        ? tr('ينتهي اشتراك المزرعة اليوم')
        : days === 1
          ? tr('ينتهي اشتراك المزرعة غدًا')
          : days === 2
            ? tr('ينتهي اشتراك المزرعة بعد يومين')
            : tr('ينتهي اشتراك المزرعة بعد {days} أيام', { days });
    return `<aside id="subscription-alert" class="hero-note" role="status">
      ${I('alert')}<div><strong>${E(message)}</strong> <time datetime="${E(sub.end)}">${E(subscriptionDate(sub.end))}</time>
      ${page !== 'subscription' && sub.renewal?.status === 'pending' ? `<span>${tr('طلب التجديد قيد المراجعة')}</span>` : ''}</div>
      ${page === 'subscription' ? '' : btn(tr('عرض الاشتراك'), 'nav', 'subscription', 'small', 'calendar')}
    </aside>`;
  }
  function renewalLabel(request) {
    if (request.status === 'pending') return tr('طلب التجديد قيد المراجعة');
    return request.status === 'approved' ? tr('تمت الموافقة على طلب التجديد') : tr('رُفض طلب التجديد');
  }
  function latestRenewal(sub, details) {
    const request = sub?.renewal;
    if (!request || (!details && !sub.decisionUnread)) return '';
    const { status } = request;
    const unread = sub.decisionUnread && status !== 'pending';
    const issued = details
      ? `<div>${tr('تاريخ الطلب')} · ${E(subscriptionDate(request.requestedAt, true))} · <bdi>${E(request.requestedBy)}</bdi></div>`
      : '';
    const resolved = request.resolvedAt
      ? `<div>${tr('تاريخ القرار')} · ${E(subscriptionDate(request.resolvedAt, true))}</div>`
      : '';
    const duration =
      !details && status === 'approved'
        ? `<div>${sub.end ? tr('تاريخ الانتهاء') + ' · ' + E(subscriptionDate(sub.end)) : tr('بلا مدة محددة')}</div>`
        : '';
    return `<div class="renewal-history" data-renewal="${E(status)}"
        ${unread ? `id="renewal-notification" data-decision="${E(status)}"` : ''}>
      <div role="status" aria-atomic="true">
        <strong>${I(status === 'pending' ? 'clock' : status === 'approved' ? 'check' : 'close')}${E(renewalLabel(request))}</strong>
        ${requestDetails(request)}${issued}${resolved}${duration}
      </div>
      ${unread ? btn(tr('تم الاطلاع'), 'read-renewal', String(request.id), 'small', 'check') : ''}
    </div>`;
  }
  function renewalSection(sub) {
    const request = sub.renewal;
    const waiting = request?.status === 'pending';
    const canChoose = !waiting && sub.end && availablePlans(sub).length;
    const action = canChoose
      ? btn(
          sub.plan === 'trial' ? tr('اختيار باقة') : tr('طلب التجديد'),
          'request-renewal',
          String(sub.version),
          'primary',
          'refresh',
        )
      : '';
    let explanation;
    if (!sub.end) explanation = tr('خطة مزرعتك مستمرة ولا تحتاج إلى طلب تجديد.');
    else if (request?.status === 'approved')
      explanation = tr('تظهر مدة الاشتراك الحالية أعلاه. يمكنك طلب تمديدها مرة أخرى.');
    else if (request?.status === 'declined')
      explanation = tr('لم يتغيّر تاريخ الانتهاء بسبب الرفض. يمكنك إرسال طلب جديد.');
    else explanation = tr('يراجع مدير النظام الطلب. يبقى تاريخ الانتهاء الحالي ساريًا حتى اعتماد التجديد.');
    return `<section class="panel renewal-panel">
      <div class="renewal-controls"><div><h2>${sub.plan === 'trial' ? tr('باقات الاشتراك') : tr('تجديد الاشتراك')}</h2>
        ${!waiting && sub.end && !canChoose ? noPlans() : `<p>${E(explanation)}</p>`}</div>${action}</div>${latestRenewal(sub, true)}
    </section>`;
  }
  function renewalStatuses() {
    return { pending: tr('قيد المراجعة'), approved: tr('مقبول'), declined: tr('مرفوض') };
  }
  function renewalLogRows() {
    if (renewalLog?.invalid)
      return `<p class="history-empty renewal-invalid" role="alert">${renewalLog.invalid === 'order' ? tr('يجب ألا يسبق تاريخ النهاية تاريخ البداية.') : tr('اختر تاريخًا صالحًا بين عامي 2000 و2099.')}</p>`;
    if (renewalLog?.error)
      return `<div class="history-empty" role="alert">${tr('تعذّر تحميل سجل الطلبات.')} ${btn(tr('إعادة المحاولة'), 'history-retry', '', 'small', 'refresh')}</div>`;
    if (!renewalLog?.result) return `<p class="history-empty" role="status">${tr('جارٍ تحميل سجل الطلبات…')}</p>`;
    const { rows, total, page: current, pageSize } = renewalLog.result;
    if (!total)
      return `<p class="history-empty" role="status">${renewalLog.filters.size ? tr('لا توجد طلبات تجديد تطابق التصفية.') : tr('لا توجد طلبات تجديد حتى الآن.')}</p>`;
    const statuses = renewalStatuses();
    const columns = [tr('تاريخ الطلب'), tr('مقدّم الطلب'), tr('حالة الطلب'), tr('تاريخ القرار'), tr('سبب الرفض')];
    const stamp = (value) =>
      value ? `<time datetime="${E(value)}">${E(subscriptionDate(value, true))}</time>` : '—';
    const records = rows
      .map((row) => {
        const cells = [
          stamp(row.requestedAt) + (row.plan ? `<div class="caption">${planSnapshot(row)}</div>` : ''),
          `<bdi class="mono">${E(row.requestedBy)}</bdi>`,
          pill(
            statuses[row.status],
            row.status === 'pending' ? 'open' : row.status === 'approved' ? 'closed' : 'declined',
          ),
          stamp(row.resolvedAt),
          row.reason ? `<div class="history-reason" dir="auto">${E(row.reason)}</div>` : '—',
        ];
        return `<tr data-request-id="${row.id}" data-status="${E(row.status)}">
        ${cells.map((value, index) => `<td data-label="${E(columns[index])}"><div>${value}</div></td>`).join('')}
      </tr>`;
      })
      .join('');
    const pages = Math.ceil(total / pageSize);
    const first = (current - 1) * pageSize + 1;
    return `<div class="table-wrap"><table aria-labelledby="renewal-log-title">
      <thead><tr>${columns.map((label) => `<th scope="col">${E(label)}</th>`).join('')}</tr></thead>
      <tbody>${records}</tbody>
    </table></div>
    <div class="history-footer">
      <span role="status">${tr('عرض {first}–{last} من {total}', { first, last: first + rows.length - 1, total })}</span>
      ${
        pages > 1
          ? `<div class="actions">
        <button type="button" class="btn small" data-action="history-prev" ${current === 1 ? 'disabled' : ''}>${tr('السابق')}</button>
        <span>${tr('صفحة {current} من {total}', { current, total: pages })}</span>
        <button type="button" class="btn small" data-action="history-next" ${current === pages ? 'disabled' : ''}>${tr('التالي')}</button>
      </div>`
          : ''
      }
    </div>`;
  }
  function renewalLogPanel() {
    const filters = { '': tr('جميع الحالات'), ...renewalStatuses() };
    const selected = (key) => renewalLog?.filters.get(key) ?? '';
    const exportButton = (
      format,
      label,
    ) => `<button type="button" class="btn" data-action="renewal-${format}" disabled>
      ${I('download')}<span>${label}</span><span role="status">${tr('جارٍ التصدير…')}</span></button>`;
    const dateField = (key, label) => `<div class="field"><label for="renewal-${key}">${label}</label>
      <input id="renewal-${key}" type="date" min="2000-01-01" max="2099-12-31" value="${E(selected(key))}"></div>`;
    return `<section id="owner-renewal-history" class="panel" aria-labelledby="renewal-log-title">
      <div class="panel-header">
        <div><h2 id="renewal-log-title">${tr('سجل طلبات التجديد')}</h2>
          <p>${tr('الأحدث أولًا · بتوقيت الرياض')}</p></div>
        <div class="actions renewal-exports">
          ${exportButton('xlsx', tr('تصدير Excel'))}
          ${exportButton('pdf', tr('تصدير PDF'))}
        </div>
      </div>
      <div class="renewal-filters">
        <div class="field"><label for="renewal-status">${tr('حالة الطلب')}</label>
        <select id="renewal-status">
          ${Object.entries(filters)
            .map(
              ([key, label]) =>
                `<option value="${key}" ${selected('status') === key ? 'selected' : ''}>${E(label)}</option>`,
            )
            .join('')}
        </select></div>
        ${dateField('from', tr('تاريخ الطلب من'))}
        ${dateField('to', tr('تاريخ الطلب حتى'))}
        ${btn(tr('مسح عوامل التصفية'), 'history-clear', '', 'ghost small')}
      </div>
      <div id="renewal-rows" tabindex="-1">${renewalLogRows()}</div>
    </section>`;
  }
  function updateRenewalControls() {
    const panel = document.getElementById('owner-renewal-history');
    if (!panel) return;
    panel.querySelector('[data-action="history-clear"]').hidden =
      !renewalLog?.filters.size && !renewalLog?.invalid;
    for (const button of panel.querySelectorAll('.renewal-exports button')) {
      button.disabled = !!renewalExport || !renewalLog?.result?.total;
      button.setAttribute('aria-busy', String(button.dataset.action === renewalExport?.action));
    }
  }
  async function exportRenewalLog(action) {
    if (renewalExport || !renewalLog?.result?.total) return;
    const controller = new AbortController();
    renewalExport = { action, controller };
    const options = {
      admin: false,
      tenant: user.tenant,
      language,
      params: renewalLog.filters,
      format: action.slice('renewal-'.length),
      signal: controller.signal,
    };
    updateRenewalControls();
    try {
      const { downloadRenewals } = await import('/renewal-export.js');
      await downloadRenewals(options);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err.status === 401) endSession();
      toast(err instanceof TypeError ? tr('تعذر الاتصال') : err.message, true);
    } finally {
      if (!controller.signal.aborted) {
        renewalExport = null;
        updateRenewalControls();
      }
    }
  }
  async function loadRenewalLog(number = 1, turnPage = false) {
    if (!owner() || page !== 'subscription') return;
    const filters = new URLSearchParams();
    const view = { filters, number, version: state.subscription.version };
    for (const key of ['status', 'from', 'to']) {
      const input = document.getElementById('renewal-' + key);
      if (input.value) filters.set(key, input.value);
      if (!input.validity.valid) view.invalid = 'date';
    }
    if (!view.invalid && filters.has('from') && filters.has('to') && filters.get('from') > filters.get('to'))
      view.invalid = 'order';
    renewalLog = view;
    updateRenewalControls();
    const previous = document.getElementById('renewal-rows');
    previous.innerHTML = renewalLogRows();
    if (view.invalid) return;
    try {
      const params = new URLSearchParams(filters);
      params.set('page', String(number));
      view.result = await api('renewal-history?' + params);
      view.number = view.result.page;
    } catch {
      view.error = true;
    }
    // A newer filter, decision, or session invalidates this response.
    if (renewalLog !== view) return;
    const target = document.getElementById('renewal-rows');
    if (!target) return;
    target.innerHTML = renewalLogRows();
    updateRenewalControls();
    if (turnPage) {
      target.focus({ preventScroll: true });
      document.getElementById('owner-renewal-history').scrollIntoView({ block: 'start' });
    }
  }
  function subscriptionPage() {
    const sub = state.subscription;
    const dates = sub.end
      ? `<dl class="subscription-dates">
      <div><dt>${tr('تاريخ بداية الاشتراك')}</dt><dd>${E(subscriptionDate(sub.start))}</dd></div>
      <div><dt>${tr('تاريخ الانتهاء')}</dt><dd>${E(subscriptionDate(sub.end))}</dd></div>
      <div><dt>${tr('الأيام المتبقية')}</dt><dd class="${sub.expiring ? 'warn' : 'good'}">${sub.daysRemaining || tr('ينتهي اليوم')}</dd></div>
    </dl>
    <p class="caption">${tr('يشمل الاشتراك يوم الانتهاء كاملًا بتوقيت الرياض.')}</p>`
      : `<p class="subscription-unlimited">${tr('لا يوجد تاريخ انتهاء لهذا الاشتراك.')}</p>`;
    return `<div id="subscription-details">
      ${header(tr('اشتراك المزرعة'), tr('رمز المزرعة') + ' · ' + sub.tenant)}
      <section class="panel subscription-plan">
        <div class="subscription-title">
          <span class="metric-icon">${I('calendar')}</span>
          <div><p>${tr('الخطة الحالية')}</p><h2><bdi>${E(planName(sub))}</bdi></h2></div>
          ${pill(tr('اشتراك سارٍ'), 'closed')}
        </div>
        ${planSnapshot(sub, false)}
        ${dates}
        ${sub.plan === 'trial' ? `<p class="callout">${trialPolicy()}</p>` : ''}
      </section>
      ${renewalSection(sub)}
      ${renewalLogPanel()}
    </div>`;
  }
  function renewalDialog(version) {
    const sub = state.subscription;
    // A different owner or the administrator may have changed the term while
    // this dialog was open. Never apply a previous confirmation to a new term.
    if (
      !owner() ||
      !sub?.end ||
      sub.renewal?.status === 'pending' ||
      Number(version) !== sub.version ||
      !availablePlans(sub).length
    )
      return;
    dialog(
      sub.plan === 'trial' ? tr('اختيار باقة') : tr('طلب تجديد الاشتراك'),
      tr('رمز المزرعة') + ' · ' + sub.tenant,
      `<form id="renewal-form" data-version="${sub.version}">
        ${list([
          [tr('الخطة الحالية'), `<bdi>${E(planName(sub))}</bdi>`],
          [tr('تاريخ الانتهاء'), E(subscriptionDate(sub.end))],
        ])}
        <p class="callout">${tr('يراجع مدير النظام طلبك قبل تفعيل الاشتراك. يُرسل الطلب فعليًا حتى في وضع التدريب.')}</p>
        ${planField(sub, sub.plan === 'trial')}
        <div class="plan-actions">
          <div class="form-error" role="alert"></div>
          <div class="form-foot"><button type="submit" class="btn primary">${I('check')}${tr('إرسال الطلب')}</button>
          ${btn(tr('رجوع'), 'close-dialog')}</div>
        </div>
      </form>`,
    );
  }
  function settings() {
    if (translationView && finance()) return translationsPage();
    let body = header(
      tr('الإعدادات'),
      tr('تعريف المزرعة والحظائر والأصناف والمستخدمين والنسخ الاحتياطية'),
      (owner() ? btn(tr('اشتراك المزرعة'), 'nav', 'subscription', '', 'calendar') : '') +
        (finance() ? btn(tr('إدارة ترجمات المدخلات'), 'translations', '', 'primary', 'languages') : ''),
    );
    if (finance()) {
      body += panel(
        tr('بيانات المزرعة'),
        tr('حدد تاريخ بداية السجلات قبل إضافة أول حركة.'),
        owner()
          ? `<form id="settings-form" class="form-grid">${field({ name: 'name', label: tr('اسم المزرعة') + ' · ' + languages[language], value: state.name, help: [originLabel(state.nameOrigin), state.nameOrigin ? translationHint() : tr('تُترجم النصوص تلقائيًا إلى اللغتين الأخريين عند الحفظ.')].filter(Boolean).join(' · ') })}${field({ name: 'start', label: tr('تاريخ بداية التسجيل'), type: 'date', value: state.start })}<div class="field full"><div class="actions"><button type="submit" class="btn primary">${tr('حفظ الإعدادات')}</button></div><div class="form-error"></div></div></form>`
          : list([
              [tr('اسم المزرعة'), E(state.name)],
              [tr('بداية التسجيل'), refText(state.start)],
            ]),
      );
      const defs = [
        ['barn', tr('الحظائر'), state.barns],
        ['item', tr('الأصناف'), state.items],
        ['location', tr('المستودعات والصوامع'), state.locations],
      ];
      const cards = (kind, rows) =>
        rows.length
          ? rows
              .map(
                (x) => `<div class="step-card">
            <span class="step-no">${I(kind === 'barn' ? 'barn' : 'box')}</span>
            <div><b dir="auto">${E(x.name)}</b><span class="caption">${refText(x.code)}${x.unit ? ' · ' + E(x.unit) : ''}</span></div>
            ${editTextButton(kind, x.code)}
          </div>`,
              )
              .join('')
          : empty(tr('لا توجد تعريفات'), tr('أضف تعريفًا أولًا.'));
      body += `<div class="master-grid">${defs.map(([k, l, rs]) => panel(l, tr('رموز ثابتة'), cards(k, rs),
        k === 'item' ? btn(tr('الأصناف'), 'nav', 'items', 'small', 'box') +
          btn(tr('تعريف صنف'), 'master', 'item', 'small', 'plus') : btn(tr('إضافة'), 'master', k, 'small', 'plus')
      )).join('')}</div>`;
      body += panel(
        tr('البدء بمزرعة قائمة'),
        tr('أدخل الأرصدة في تاريخ البداية، دون تكرار تاريخها السابق.'),
        `<div class="actions">${['open_cash', 'open_stock', 'open_asset', 'open_flock', 'open_egg', 'open_due'].map((t) => eventBtn(t)).join('')}</div><div class="callout">${tr('يُقابل الرصيد الافتتاحي في حساب حقوق ملكية افتتاحية. للقطيع المنتج أدخل التكلفة الأصلية والمجمع والمتبقي ومدة الإنتاج الباقية. للأصول أدخل التكلفة والمجمع والعمر المتبقي.')}</div>`,
      );
    }
    if (owner())
      body += panel(
        tr('المستخدمون والصلاحيات'),
        tr('حساب مستقل لكل مسؤول؛ لا تظهر الأرقام المالية للعامل أو أمين المخزن.'),
        table(
          [tr('المستخدم'), tr('الاسم'), tr('الصلاحية'), tr('اللغة المفضلة'), tr('الحالة'), ''],
          users.map((u) => [
            refText(u.username),
            `<div class="actions"><bdi>${E(u.name)}</bdi>${editTextButton('user', u.username)}</div>`,
            E(ROLE[u.role]),
            userLanguagePicker(u),
            pill(u.active ? tr('نشط') : tr('معطل'), u.active ? 'closed' : 'neutral'),
            u.username !== user.username
              ? btn(
                  u.active ? tr('تعطيل') : tr('تفعيل'),
                  'user-status',
                  u.username + '|' + (u.active ? 'no' : 'yes'),
                  'small',
                )
              : '—',
          ]),
        ),
        btn(tr('إضافة مستخدم'), 'add-user', '', 'primary', 'plus'),
      );
    body += panel(
      tr('الحساب والنسخ الاحتياطي'),
      user.name + ' · ' + ROLE[user.role],
      `<div id="account-email">
        <div><strong>${tr('البريد الإلكتروني')}</strong>
          <p>${user.email ? `<bdi dir="ltr">${E(user.email)}</bdi>` : emailPurpose()}</p></div>
        ${btn(user.email ? tr('تعديل البريد الإلكتروني') : tr('إضافة بريد إلكتروني'), 'email', '', 'small', 'mail')}
      </div>
      <div class="actions">${btn(tr('تغيير كلمة المرور'), 'password', '', '', 'user')}${owner() ? btn(tr('تصدير بيانات هذه المزرعة JSON'), 'backup', '', '', 'download') : ''}${btn(tr('تسجيل الخروج'), 'logout', '', '', 'logout')}</div><div class="callout">${owner() ? tr('يشمل التصدير سجلات المزرعة في وضع العمل الحالي. احتفظ بالملف في مكان آمن.') : tr('تُطبق الصلاحيات عند الخادم، وليس فقط بإخفاء الشاشات.')}</div>`,
      `<span class="caption">${tr('رمز المزرعة')} · <bdi class="tenant-name" dir="ltr">${E(user.tenant)}</bdi></span>`,
    );
    return body;
  }
  function field(f) {
    const {
      name,
      label,
      type = 'text',
      value = '',
      options,
      required = true,
      help,
      full = false,
      autocomplete,
      step,
      min,
      readOnly = false,
    } = f;
    const id = f.id || 'f-' + name;
    const common = `id="${E(id)}" name="${E(name)}" ${required ? 'required' : ''} ${autocomplete ? `autocomplete="${E(autocomplete)}"` : ''} ${readOnly ? 'readonly' : ''}
      ${f.disabled ? 'disabled' : ''} ${f.list ? `list="${E(f.list)}"` : ''} ${f.max !== undefined ? `max="${E(f.max)}"` : ''}`;
    let input;
    if (options) {
      input = `<select ${common}><option value="">${E(f.emptyLabel ?? tr('— اختر —'))}</option>${options.map(([v, l]) => `<option value="${E(v)}" ${String(v) === String(value) ? 'selected' : ''}>${E(l)}</option>`).join('')}</select>`;
    } else if (type === 'textarea') {
      input = `<textarea ${common} dir="auto" maxlength="${f.maxLength || 500}">${E(value)}</textarea>`;
    } else {
      input = `<input ${common} type="${E(type)}" value="${E(value)}" ${step ? `step="${E(step)}"` : ''} ${min !== undefined ? `min="${E(min)}"` : ''} ${type === 'text' ? `dir="auto" maxlength="${f.maxLength || 160}"` : ''} ${type === 'email' ? 'dir="ltr" maxlength="254"' : ''} ${f.inputMode ? `inputmode="${E(f.inputMode)}"` : ''}>`;
    }
    if (f.list && !readOnly)
      input = `<span class="choice-entry">${input}<button type="button" data-choice-list
        aria-label="${tr('البحث في القائمة')}">${I('search')}</button></span>`;
    return `<div class="field ${full ? 'full' : ''}"><label for="${E(id)}">${E(label)}${required ? ' *' : ''}</label>${input}${help ? `<small>${E(help)}</small>` : ''}</div>`;
  }
  const tf = (name, label, value = '', required = true, help = '') => ({ name, label, value, required, help });
  const nf = (name, label, value = '', step = '0.01', min = 0, help = '') => ({
    name,
    label,
    type: 'number',
    value,
    step,
    min,
    help,
  });
  const sf = (name, label, options, value = '', required = true, help = '') => ({
    name,
    label,
    options,
    value,
    required,
    help,
  });
  const df = (name, label, value = '', required = true) => ({ name, label, type: 'date', value, required });
  const flag = (name, label, value = 'no') =>
    sf(
      name,
      label,
      [
        ['no', tr('لا')],
        ['yes', tr('نعم')],
      ],
      value,
    );
  const noteField = (required = false) => ({
    name: 'note',
    label: tr('ملاحظة / سبب الحركة'),
    type: 'textarea',
    required,
    full: true,
  });
  function defaultDate(t) {
    let d = month === today().slice(0, 7) ? today() : endMonth(month);
    if (t.startsWith('open_')) return state.start;
    if (
      t === 'daily' &&
      mode === 'demo' &&
      periodRows(state.dailyRecords).length >= Number(endMonth(month).slice(8)) &&
      state.flocks.length === 1
    )
      d = nextDay(endMonth(month));
    if (state.closedThrough && d <= state.closedThrough) d = nextDay(state.closedThrough);
    return d;
  }
  function newRef(t) {
    return (
      t.toUpperCase().slice(0, 7) +
      '-' +
      (globalThis.crypto?.randomUUID?.().slice(0, 8).toUpperCase() ?? String(Date.now()).slice(-8))
    );
  }
  function eventFields(t, preset = {}) {
    const barnOpts = state.barns.map((x) => [x.code, x.code + ' · ' + x.name]),
      locOpts = state.locations.map((x) => [x.code, x.name]),
      itemOpts = state.items.filter((x) => !x.disabled && x.isStockItem !== false && !x.isFixedAsset &&
        findUnit(state, x.unit, x.unitCode)?.enabled !== false &&
        !x.hasVariants && (t !== 'purchase' || x.isPurchaseItem !== false) &&
        (t !== 'sale' || x.isSalesItem !== false))
        .map((x) => [x.code, x.code + ' · ' + x.name + ' (' + x.unit + ')']),
      active = state.flocks.filter((f) => !f.disposed),
      fo = (fs) =>
        fs.map((f) => [f.code, f.code + ' · ' + barnName(f.barn) + (f.disposed ? ' ' + tr('(مستبعد)') : '')]),
      flockOpts = fo(state.flocks),
      activeOpts = fo(active),
      raising = fo(active.filter((f) => !f.ready)),
      producing = fo(active.filter((f) => f.ready)),
      pendingAssets = (state.assets ?? []).filter((a) => !a.ready).map((a) => [a.code, a.code + ' · ' + a.name]);
    const choose = (opts) => (opts.length === 1 ? opts[0][0] : '');
    const loc = () =>
      sf(
        'location',
        tr('المستودع / الصومعة'),
        locOpts,
        state.items.find(x => x.code === choose(itemOpts))?.defaultLocation ||
          (locOpts.find((x) => x[0] === 'MAIN') ? 'MAIN' : choose(locOpts)),
      );
    const item = () => sf('item', tr('الصنف'), itemOpts, choose(itemOpts));
    const fl = (opts = activeOpts, required = true) => sf('flock', tr('القطيع'), opts, choose(opts), required);
    // Suggest a code only in the editor. No flock, balances or transactions
    // are created until the user supplies the actual figures and saves.
    const firstFlock = (t === 'flock' || t === 'open_flock') && !state.flocks.length;
    const barn = () =>
      sf(
        'barn',
        tr('الحظيرة'),
        barnOpts,
        firstFlock && barnOpts.some(([code]) => code === 'H01') ? 'H01' : choose(barnOpts),
      );
    const flockCode = () => tf('code', tr('رمز القطيع'), firstFlock ? 'F01' : '');
    const amount = (label = tr('المبلغ (ريال)'), value = '') => nf('amount', label, value);
    const qty = (label = tr('الكمية'), value = '', step = '0.001') => nf('qty', label, value, step);
    const uom = () => sf('uom', tr('وحدة القياس'), []);
    const eggUnits = (initial = '1') => {
      const options = stockUnits.eggOptions();
      const size = options.some(([v]) => v === initial) ? initial : options.some(([v]) => v === '1') ? '1' : '';
      return [
        sf('eggUnit', tr('وحدة القياس'), options, size || 'custom'),
        nf(t === 'sale' ? 'pack' : 'eggPack', tr('عدد البيض في الوحدة'), size, '1', 1),
      ];
    };
    const price = (label = tr('سعر الوحدة (ريال)'), value = '') => nf('price', label, value, '0.0001');
    const party = (label = tr('اسم المورد / المستحق'), required = true) =>
      tf('party', label, '', required, tr('استخدم الاسم نفسه للطرف.'));
    const assetFields = () => [
      { ...tf('code', tr('رمز الأصل')), readOnly: t === 'asset_edit' },
      tf('name', tr('اسم الأصل')),
      sf('category', tr('نوع الأصل'), Object.entries(assetCategories()), 'building'),
      sf('allocationScope', tr('التخصيص'), Object.entries(assetScopes()), 'single'),
      { ...barn(), full: true },
    ];
    let fields = [
        df('date', tr('تاريخ الحركة'), defaultDate(t)),
        tf('ref', tr('رقم المستند'), newRef(t), true, tr('يمكن استبداله برقم الفاتورة الفعلي؛ لا تكرر المرجع.')),
      ],
      specific = [],
      help = tr('تُحفظ الحركة وتُنشأ آثارها المحاسبية آليًا. لا تسجّلها مرة ثانية.');
    switch (t) {
      case 'capital':
        specific = [amount()];
        help = tr('التمويل يزيد النقدية ورأس المال وليس الإيراد.');
        break;
      case 'draw':
        specific = [amount()];
        help = tr('المسحوبات تخفض حقوق المالك والنقدية، ولا تدخل تكلفة البيض.');
        break;
      case 'asset':
        specific = [
          ...assetFields(),
          party(),
          amount(tr('تكلفة الفاتورة (ريال)')),
          nf('residual', tr('القيمة المتبقية'), '0'),
          nf('lifeMonths', tr('العمر المتوقع بالشهور'), '', '1'),
          flag('readyNow', tr('هل الأصل جاهز الآن؟'), 'yes'),
        ];
        help = tr('للإنشاء المستمر اختر «لا»، ثم أضف المستخلصات واعتمد الجاهزية لاحقًا.');
        break;
      case 'asset_edit':
        fields = [
          df('date', tr('تاريخ السريان')),
          { ...tf('ref', tr('رقم المستند'), newRef(t)), readOnly: true },
        ];
        specific = [
          ...assetFields(),
          amount(tr('التكلفة الإجمالية (ريال)')),
          nf('residual', tr('القيمة المتبقية')),
          { ...nf('lifeMonths', tr('العمر الكلي من تاريخ الجاهزية بالشهور'), '', '1'), full: true },
        ];
        help = tr('يسري التعديل من التاريخ المحدد. تبقى حسابات الفترات المقفلة والإهلاك السابق كما هي.');
        break;
      case 'asset_add':
        specific = [
          sf('asset', tr('الأصل تحت التنفيذ'), pendingAssets, choose(pendingAssets)),
          party(),
          amount(tr('تكلفة المستخلص')),
        ];
        break;
      case 'asset_ready':
        specific = [sf('asset', tr('الأصل تحت التنفيذ'), pendingAssets, choose(pendingAssets))];
        help = tr('ينقل رصيد الإنشاء إلى الأصل ويبدأ الإهلاك من الجاهزية.');
        break;
      case 'open_asset':
        specific = [
          ...assetFields(),
          amount(tr('التكلفة الأصلية')),
          nf('accumulated', tr('مجمع الإهلاك حتى الافتتاح'), '0'),
          nf('residual', tr('القيمة المتبقية'), '0'),
          nf('lifeMonths', tr('العمر المتبقي بالشهور'), '', '1'),
        ];
        help = tr('أصل جاهز عند الافتتاح؛ يحسب الإهلاك المستقبلي من الصافي ناقص المتبقي.');
        break;
      case 'flock':
        specific = [
          flockCode(),
          barn(),
          nf('count', tr('عدد الصيصان'), '', '1', 1),
          price(tr('سعر الصوص')),
          nf('freight', tr('النقل المباشر'), '0'),
          party(),
        ];
        help = tr('الشراء والنقل بداية تكلفة التربية، والسداد حركة مستقلة.');
        break;
      case 'ready':
        specific = [
          fl(raising),
          df('lastDay', tr('آخر يوم إنتاج مقدر')),
          nf('residual', tr('قيمة بيع القطيع المقدرة'), '0'),
        ];
        help = tr('ينقل تكلفة التهيئة حتى اليوم السابق، ويبدأ تحميلها على الإنتاج.');
        break;
      case 'open_flock':
        specific = [
          flockCode(),
          barn(),
          nf('count', tr('عدد الطيور عند الافتتاح'), '', '1', 1),
          amount(tr('تكلفة القطيع الأصلية / المجمعة')),
          flag('producing', tr('هل القطيع منتج؟'), 'yes'),
          nf('accumulated', tr('مجمع التحميل حتى الافتتاح'), '0'),
          nf('residual', tr('قيمة الاستبعاد المقدرة'), '0'),
          df('lastDay', tr('آخر يوم إنتاج مقدر (للمنتج فقط)'), '', false),
        ];
        help = tr(
          'لقطيع التربية اترك المجمع والمتبقي صفرًا. للمنتج أدخل التكلفة والمجمع وموعد نهاية الإنتاج الباقي.',
        );
        break;
      case 'mortality':
        specific = [fl(raising), nf('count', tr('عدد النافق'), '', '1', 1)];
        help = tr('للنفوق المعتاد أثناء التربية. نفوق الإنتاج يُسجل في اليومية.');
        break;
      case 'dispose':
        specific = [fl(producing), party(tr('اسم مشتري القطيع (إن وجد)'), false), amount(tr('حصيلة البيع'), '0')];
        help = tr('استبعاد كامل القطيع بعد نهاية اليوم؛ يبقى البيض المخزن قابلًا للبيع.');
        break;
      case 'daily':
        specific = [
          fl(producing),
          nf('collected', tr('البيض المجمع'), '', '1'),
          ...eggUnits(),
          nf('rejected', tr('المرفوض عند الجمع'), '0', '1'),
          nf('dead', tr('النفوق المعتاد خلال اليوم'), '0', '1'),
          nf('waste', tr('تالف بعد دخول المخزون'), '0', '1'),
        ];
        help = tr(
          'الصالح = المجمع ناقص المرفوض. النفوق يظهر في بداية اليوم التالي. اليومية لا تخصم العلف؛ سجل الاستهلاك الفعلي مستقلًا.',
        );
        break;
      case 'purchase':
        specific = [item(), loc(), qty(), uom(), price(), nf('freight', tr('نقل مباشر للمواد'), '0'), party()];
        help = tr('يزيد المخزون ويحسب المتوسط المتحرك ويثبت المستحق على المورد.');
        break;
      case 'consume':
        specific = [fl(), item(), loc(), qty(tr('المستهلك فعليًا')), uom()];
        help = tr(
          'تدخل الكمية في تكلفة التربية أو الإنتاج حسب التاريخ. إذا كانت صفرًا، اكتب السبب. لا يتغير عدد البيض.',
        );
        break;
      case 'transfer':
        specific = [item(), loc(), sf('to', tr('الموقع المستلم'), locOpts), qty(), uom()];
        help = tr('النقل بين المواقع لا ينشئ مصروفًا.');
        break;
      case 'waste':
        specific = [item(), loc(), qty(tr('التالف')), uom()];
        help = tr('تلف المواد خسارة مستقلة، لا يُسجل أيضًا كاستهلاك.');
        break;
      case 'adjust':
        specific = [
          item(),
          loc(),
          qty(tr('الكمية الفعلية بعد الجرد')),
          uom(),
          price(tr('تكلفة الوحدة عند زيادة من رصيد صفر'), '0'),
        ];
        help = tr('يُسجل الفرق عن الرصيد الدفتري. عند الزيادة من رصيد صفر يلزم سعر موثق.');
        break;
      case 'open_stock':
        specific = [item(), loc(), qty(tr('كمية الافتتاح')), uom(), amount(tr('قيمة المخزون الافتتاحي'))];
        help = tr('لا يعد الرصيد الافتتاحي شراءً جديدًا.');
        break;
      case 'open_egg':
        specific = [fl(producing), qty(tr('عدد البيض الافتتاحي'), '', '1'), ...eggUnits(), amount(tr('قيمة البيض الافتتاحي'))];
        help = tr('مخزون موجود قبل بداية التسجيل، وليس إنتاجًا جديدًا.');
        break;
      case 'egg_waste':
        specific = [fl(flockOpts), qty(tr('عدد البيض التالف'), '', '1'), ...eggUnits()];
        help = tr('للتلف بعد التخزين، ولا تكرر التلف المسجل في اليومية.');
        break;
      case 'expense':
        specific = [
          tf('category', tr('بند المصروف')),
          party(),
          fl(flockOpts, false),
          flag('admin', tr('هل المصروف إداري / توزيع؟')),
          flag('wages', tr('هل المبلغ أجور مستحقة؟')),
          amount(),
        ];
        help = tr('حدد القطيع للتكاليف المباشرة. للإدارة المشتركة اختر نعم واترك القطيع فارغًا.');
        break;
      case 'sale':
        specific = [
          sf(
            'product',
            tr('المنتج'),
            [
              ['item', tr('صنف من المخزون')],
              ['eggs', tr('بيض من إنتاج القطيع')],
              ['manure', tr('سماد')],
            ],
            flockOpts.length ? 'eggs' : 'item',
          ),
          party(tr('اسم العميل')),
          fl(flockOpts),
          item(),
          loc(),
          ...eggUnits('30'),
          qty(tr('عدد الأطباق / العبوات / الدفعات'), '', '1'),
          uom(),
          price(tr('سعر البيع للوحدة')),
        ];
        help = tr('لبيع البيض المشترى اختر صنفًا من المخزون. لبيع إنتاج المزرعة اختر القطيع.');
        break;
      case 'receive':
      case 'pay': {
        const opts = (state.invoices ?? [])
          .filter((i) => i.side === (t === 'pay' ? 'ap' : 'ar') && i.balance > 0)
          .map((i) => [
            i.ref,
            i.ref + ' · ' + i.party + ' ' + tr('· باقي') + ' ' +
              (i.foreign ? invoiceAmount(i) + ' ' + i.foreign.currency : F(i.balance / 100, 2) + ' ' + tr('ريال')),
          ]);
        specific = [sf('invoice', tr('الفاتورة المستحقة'), opts, choose(opts)), amount()];
        help = tr('القبض أو السداد يخفض الذمة فقط، ويمكن أن يكون جزئيًا.');
        break;
      }
      case 'open_cash':
        specific = [amount(tr('إجمالي البنك والصندوق عند الافتتاح'))];
        help = tr('يقابل النقد الموجود حقوق ملكية افتتاحية.');
        break;
      case 'open_due':
        specific = [
          party(tr('العميل / المورد / المستحق')),
          sf(
            'direction',
            tr('نوع الذمة'),
            [
              ['ar', tr('عميل')],
              ['ap', tr('مورد')],
              ['wages', tr('أجور مستحقة')],
            ],
            'ar',
          ),
          amount(tr('الرصيد المتبقي الافتتاحي')),
        ];
        help = tr('اربط السداد أو القبض اللاحق بمرجع الفاتورة الافتتاحية.');
        break;
    }
    fields = [
      ...fields,
      ...specific,
      ...extraAccountingFields(t, accountingContext()),
      noteField(['mortality', 'dispose', 'waste', 'adjust', 'egg_waste'].includes(t)),
    ].map((f) => (Object.hasOwn(preset, f.name) ? { ...f, value: preset[f.name] } : f));
    return { fields, help };
  }
  const dialogRenderers = {
    'edit-translation': translationDialog,
    'request-renewal': renewalDialog,
    event: eventDialog,
    'edit-asset': assetEditDialog,
    'asset-allocation': assetAllocationDialog,
    'barn-asset': (code) => eventDialog('asset', { barn: code, category: 'building', name: barnName(code) }),
    master: masterDialog,
    'edit-text': editTextDialog,
    void: voidDialog,
    detail: detailDialog,
    email: () => {
      dialog(
        user.email ? tr('تعديل البريد الإلكتروني') : tr('إضافة بريد إلكتروني'),
        emailPurpose(),
        formHTML('email-form', [
          { ...emailField(), value: user.email ?? '' },
          {
            name: 'current',
            label: tr('كلمة المرور الحالية'),
            type: 'password',
            autocomplete: 'current-password',
            full: true,
          },
        ]),
      );
    },
    password: () => {
      dialog(
        tr('تغيير كلمة المرور'),
        tr('تُنهى الجلسات القديمة بعد التغيير.'),
        formHTML('password-form', [
          {
            name: 'current',
            label: tr('كلمة المرور الحالية'),
            type: 'password',
            autocomplete: 'current-password',
          },
          {
            name: 'password',
            label: tr('كلمة المرور الجديدة (10 أحرف على الأقل)'),
            type: 'password',
            autocomplete: 'new-password',
          },
        ]),
      );
    },
    'add-user': () => {
      dialog(
        tr('إضافة مستخدم'),
        entryLanguage() + ' · ' + tr('تطبق الصلاحيات على الخادم.'),
        formHTML('user-form', [
          { ...tf('name', tr('الاسم')), maxLength: 80 },
          tf('username', tr('اسم المستخدم (لاتيني)')),
          {
            name: 'password',
            label: tr('كلمة المرور (10 أحرف على الأقل)'),
            type: 'password',
            autocomplete: 'new-password',
          },
          sf('role', tr('الصلاحية'), Object.entries(ROLE), 'worker'),
          {
            ...sf('language', tr('اللغة المفضلة'), Object.entries(languages), '', false),
            emptyLabel: tr('يختارها المستخدم عند أول دخول'),
            full: true,
          },
        ]),
      );
    },
    reopen: (closedThrough, closedVersion) => {
      dialog(
        tr('إعادة فتح آخر شهر'),
        closedThrough + ' · ' + tr('هذا الإجراء للمالك فقط ويظهر في سجل التدقيق.'),
        formHTML('reopen-form', [
          { name: 'reason', label: tr('سبب إعادة فتح الفترة'), type: 'textarea', full: true },
        ], '', `data-through="${E(closedThrough)}" data-version="${closedVersion ?? ''}"`),
      );
    },
  };
  function openDialog(kind, value, preset) {
    const element = document.getElementById('dialog');
    element.reopen = () => openDialog(kind, value, preset);
    dialogRenderers[kind](value, preset);
  }
  function dialog(title, subtitle, form, d = document.getElementById('dialog')) {
    if (!d) return;
    d.innerHTML = `<div class="dialog-head"><div><h2>${E(title)}</h2>${subtitle ? `<p class="caption">${E(subtitle)}</p>` : ''}</div><button type="button" class="btn icon-only ghost" aria-label="${tr('إغلاق')}" data-action="close-dialog">${I('close')}</button></div><div class="dialog-body">${form}</div>`;
    d.showModal();
  }
  function formHTML(id, fields, extra = '', attrs = '') {
    const translate = ['master-form', 'event-form', 'user-form'].includes(id);
    const hint = translate
      ? `<p class="caption">${tr('تُترجم النصوص تلقائيًا إلى اللغتين الأخريين عند الحفظ.')}</p>`
      : '';
    return `<form id="${E(id)}" ${attrs}><div class="form-grid">${fields.map(field).join('')}</div>${extra}${hint}<div class="form-error" role="alert"></div><div class="form-foot"><button type="submit" class="btn primary">${I('check')} ${tr('حفظ واعتماد')}</button><button type="button" class="btn" data-action="close-dialog">${tr('رجوع')}</button></div></form>`;
  }
  function assetEditDialog(code, target) {
    const asset = state.assets.find((row) => row.code === code);
    if (!asset || !finance()) return;
    const first = [month + '-01', state.start, asset.versionDate].sort().at(-1);
    const last = mode === 'live' && endMonth(month) > today() ? today() : endMonth(month);
    if (first <= state.closedThrough || first > last) return toast(tr('اختر شهرًا مفتوحًا لتعديل الأصول.'), true);
    eventDialog('asset_edit', {
      date: first,
      code,
      name: asset.name,
      category: asset.category,
      amount: (asset.cost / 100).toFixed(2),
      residual: (asset.residual / 100).toFixed(2),
      lifeMonths: asset.lifeMonths,
      allocationScope: asset.allocationScope,
      barn: asset.barn ?? '',
    }, asset, target);
    const form = (target ?? document.getElementById('dialog')).querySelector('form');
    form.dataset.previousRef = asset.versionRef;
    form.elements.date.min = first;
    form.elements.date.max = last;
  }
  function eventDialog(t, preset = {}, asset, target) {
    if (!eventTypes().includes(t) || (t === 'asset_edit' && !asset)) return;
    const { fields, help } = eventFields(t, preset);
    const formId = target ? 'linked-asset-form' : 'event-form';
    if (target) for (const field of fields) field.id = 'linked-asset-' + field.name;
    dialog(
      TYPE[t],
      entryLanguage() +
        ' · ' +
        (mode === 'demo' ? tr('وضع التدريب — لا يؤثر على سجلات المزرعة الفعلية') : tr('بيانات المزرعة الفعلية')),
      formHTML(
        formId,
        fields,
        `<div class="callout">${E(help)}</div>${t === 'daily' ? '<div id="daily-preview" class="mini-grid"></div>' : ''}`,
        `data-type="${E(t)}"`,
      ),
      target,
    );
    const form = document.getElementById(formId);
    if (t === 'asset' || t === 'open_asset' || t === 'asset_edit') {
      form.elements.barn.closest('.field').insertAdjacentHTML('afterend', assetAllocationFields(asset));
      if (asset) {
        const opening = state.events.some((e) => e.type === 'open_asset' && e.code === asset.code);
        const message = opening
          ? tr('يُسجّل فرق التكلفة فقط في حقوق الملكية الافتتاحية بتاريخ السريان.')
          : tr('يُضاف فرق التكلفة إلى الرصيد غير المسدد لفاتورة الشراء الأصلية أو يُخصم منه بتاريخ السريان.');
        form.elements.amount.min = '0.01';
        // Any depreciation before this month rules out conversion to land.
        // The server also checks days earlier in the chosen month.
        if (!asset.ready || asset.accumulated > assetPeriod(asset))
          form.elements.category.querySelector('[value=land]').disabled = true;
        form.elements.residual.closest('.field').insertAdjacentHTML('afterend',
          `<p class="asset-cost-note callout warning" role="status" hidden>${E(message)}</p>`);
      }
      updateAssetForm(form);
    }
    stockUnits.mount(form);
    settlementInput(form, accountingContext());
    suggestDueDate(form, state.accountingSettings);
    if (t === 'daily') dailyPreview();
  }
  function shareRow({ code, name }, i, weights = new Map(), custom = false) {
    return `
      <div class="share-row">
        <label>
          <input type="checkbox" name="include-${E(code)}" data-barn-code="${E(code)}" ${weights.has(code) ? 'checked' : ''}>
          <span>${refText(code)} <bdi>${E(name)}</bdi></span>
        </label>
        <span class="equal-share"></span>
        <label class="custom-share">
          <span class="screen-reader-only">${E(tr('النسبة'))} · ${E(name)} ${E(code)}</span>
          <input type="number" id="share-${i}" name="percent-${E(code)}" min="0.01" max="99.99" step="0.01" inputmode="decimal" dir="ltr"
            value="${custom && weights.has(code) ? weights.get(code) / 100 : ''}">
          <span aria-hidden="true">%</span>
        </label>
      </div>`;
  }
  function assetAllocationFields(asset) {
    const weights = new Map(asset?.allocations.map((row) => [row.barn, row.weight]));
    const custom = asset?.allocationScope === 'multiple' && asset.allocations.some((row) => row.weight !== 1);
    const snapshot = asset?.allocationScope === 'farm';
    const refresh = snapshot && weights.size < state.barns.length;
    // Preserve the stored order for rounding when editing an existing split.
    const barns = asset?.allocationScope === 'multiple'
      ? [...weights.keys()].map((code) => ({ code, name: barnName(code) })).concat(state.barns.filter((b) => !weights.has(b.code)))
      : state.barns;
    const rows = barns.map((barn, i) => shareRow(barn, i, weights, custom)).join('');
    return `<div class="farm-distribution caption" hidden>
        ${snapshot
          ? tr('يشمل التخصيص الحالي {count} من الحظائر بالتساوي.', { count: F(weights.size) })
          : tr('يتوزع الإهلاك بالتساوي على الحظائر المسجلة وقت الحفظ وعددها {count}.', { count: F(state.barns.length) })}
        ${refresh ? `<label class="checkbox-row"><input type="checkbox" name="refreshFarm">
          ${tr('تضمين الحظائر الجديدة وتوزيع النسب بالتساوي على جميع الحظائر ({count})', { count: F(state.barns.length) })}</label>` : ''}
      </div>
      <fieldset class="asset-distribution" hidden>
        <legend></legend>
        ${field(sf('distributionMethod', tr('طريقة التوزيع'), [
          ['equal', tr('بالتساوي')], ['custom', tr('نسب مخصصة')],
        ], custom ? 'custom' : 'equal'))}
        <div class="share-rows">${rows}</div>
        <p class="share-total" role="status"></p>
      </fieldset>
      <p class="land-note caption" hidden>${tr('لا تخضع الأرض للإهلاك.')}</p>`;
  }
  function updateAssetForm(form) {
    if (!form?.elements.allocationScope) return;
    const fields = form.elements;
    const scope = fields.allocationScope.value;
    const land = fields.category.value === 'land';
    const showField = (input, show) => {
      if (!input) return;
      input.disabled = !show;
      input.closest('.field').hidden = !show;
    };
    for (const key of ['residual', 'lifeMonths', 'accumulated', 'readyNow']) showField(fields[key], !land);
    form.querySelector('.land-note').hidden = !land;
    const costNote = form.querySelector('.asset-cost-note');
    if (costNote) {
      costNote.hidden = !fields.amount.value || Number(fields.amount.value) === Number(fields.amount.defaultValue);
    } else {
      form.querySelector('.callout').hidden = land;
    }
    showField(fields.barn, scope === 'single');
    form.querySelector('.farm-distribution').hidden = scope !== 'farm' || (land && !fields.refreshFarm);
    if (fields.refreshFarm) fields.refreshFarm.disabled = scope !== 'farm';
    const box = form.querySelector('.asset-distribution');
    box.hidden = box.disabled = scope !== 'multiple';
    if (box.hidden) return;
    box.querySelector('legend').textContent = land ? tr('التخصيص') : tr('توزيع الإهلاك');
    const selected = box.querySelectorAll('[data-barn-code]:checked').length;
    const custom = fields.distributionMethod.value === 'custom';
    let total = 0;
    for (const row of box.querySelectorAll('.share-row')) {
      const checked = row.querySelector('[data-barn-code]').checked;
      const input = row.querySelector('input[type=number]');
      input.disabled = !custom || !checked;
      input.required = !input.disabled;
      if (!input.disabled) total += Math.round(Number(input.value) * 100);
      row.querySelector('.custom-share').hidden = !custom;
      row.querySelector('.equal-share').textContent = checked && !custom ? sharePercent(1, selected) : '';
    }
    const status = box.querySelector('.share-total');
    status.classList.toggle('bad', custom && selected >= 2 && total !== 10000);
    status.textContent = selected < 2
      ? tr('اختر حظيرتين على الأقل.')
      : custom
        ? tr('مجموع النسب {total} من 100٪', { total: sharePercent(total, 10000) })
        : tr('عدد الحظائر المختارة {count}', { count: F(selected) });
  }
  function collectAssetAllocation(form, raw) {
    const custom = raw.distributionMethod === 'custom';
    delete raw.distributionMethod;
    if (raw.category === 'land') {
      raw.lifeMonths = '0';
      raw.residual = raw.amount;
      if (form.dataset.type === 'open_asset') raw.accumulated = '0';
      if (form.dataset.type === 'asset') raw.readyNow = 'yes';
    }
    if (form.dataset.type === 'asset_edit') {
      raw.asset = raw.code;
      delete raw.code;
      raw.previousRef = form.dataset.previousRef;
      if (raw.refreshFarm) raw.refreshFarm = true;
      if (raw.name.trim() === form.elements.namedItem('name').defaultValue.trim()) delete raw.name;
      if (Number(raw.amount) === Number(form.elements.amount.defaultValue)) delete raw.amount;
    }
    if (raw.allocationScope !== 'multiple') return;
    const allocations = [];
    for (const input of form.querySelectorAll('[data-barn-code]')) {
      const barn = input.dataset.barnCode;
      const percent = raw['percent-' + barn];
      delete raw[input.name];
      delete raw['percent-' + barn];
      if (input.checked) allocations.push({ barn, weight: custom ? Math.round(Number(percent) * 100) : 1 });
    }
    if (allocations.length < 2) throw new Error(tr('اختر حظيرتين على الأقل.'));
    if (custom && allocations.reduce((sum, row) => sum + row.weight, 0) !== 10000)
      throw new Error(tr('يجب أن يكون مجموع النسب 100٪.'));
    raw.allocations = allocations;
  }
  function dailyPreview() {
    const f = document.getElementById('event-form'),
      x = document.getElementById('daily-preview');
    if (!f || !x) return;
    const v = Object.fromEntries(new FormData(f)),
      c = v.eggPack ? Number(v.collected) * Number(v.eggPack) : NaN,
      r = Number(v.rejected);
    x.innerHTML = `<div class="mini"><span class="caption">${tr('البيض الصالح')}</span><strong>${v.collected !== '' && c >= r ? N(c - r) : '—'}</strong><span class="caption">${tr('بيضة للمخزون')}</span></div>`;
  }
  function masterDialog(k) {
    if (k === 'item') return itemDesk.quick();
    const titles = { barn: tr('تعريف حظيرة'), location: tr('تعريف مستودع / صومعة') };
    const suggestedCode = k === 'barn' && !state.barns.length ? 'H01' : '';
    const fs = [tf('code', tr('الرمز'), suggestedCode), tf('name', tr('الاسم'))];
    dialog(
      titles[k],
      entryLanguage() + ' · ' + tr('استخدم رمزًا ثابتًا لا يعاد استخدامه.'),
      formHTML('master-form', fs, '', `data-kind="${E(k)}"`),
    );
  }
  const editTextButton = (kind, key) => btn(tr('تعديل النص'), 'edit-text', JSON.stringify([kind, key]), 'small');
  function eventTextFields(event) {
    const fields = ['name', 'party'];
    if (event.type === 'expense') fields.push('category');
    fields.push('note');
    return fields.filter((field) => event[field]);
  }
  function editTextDialog(value, target) {
    const [kind, key] = JSON.parse(value);
    const collections = {
      barn: state.barns,
      item: state.items,
      location: state.locations,
      user: users,
      event: state.events,
    };
    const keyField = kind === 'user' ? 'username' : kind === 'event' ? 'ref' : 'code';
    const record = collections[kind].find((row) => row[keyField] === key);
    if (!record || (kind === 'event' && record.date <= state.closedThrough)) return;
    const names = kind === 'event' ? eventTextFields(record) : ['name'];
    if (kind === 'item' && record.unit !== tr('كجم')) names.push('unit');
    if (!names.length) return;
    const labels = {
      name: tr('الاسم'),
      unit: tr('وحدة القياس'),
      party: tr('الطرف'),
      category: tr('بند المصروف'),
      note: tr('ملاحظة'),
    };
    const fields = names.map((name) => ({
      ...tf(name, labels[name], record[name]),
      id: 'text-' + name,
      type: name === 'note' ? 'textarea' : 'text',
      help: originLabel(kind === 'user' ? record.nameOrigin : record.textOrigins?.[name]),
      maxLength: kind === 'user' ? 80 : name === 'unit' ? 30 : 160,
      full: names.length === 1 || name === 'note',
    }));
    dialog(
      tr('تعديل النص') + ' · ' + key,
      entryLanguage(),
      formHTML(
        'input-text-form',
        fields,
        `<div class="callout">${E(translationHint())}</div>`,
        `data-kind="${E(kind)}" data-key="${E(key)}"`,
      ),
      target,
    );
  }
  function voidDialog(ref) {
    dialog(
      tr('إلغاء مستند') + ' ' + ref,
      tr('يُحتفظ بالمستند الملغى في قاعدة البيانات.'),
      formHTML(
        'void-form',
        [
          { name: 'ref', label: tr('المرجع'), value: ref, readOnly: true },
          { name: 'reason', label: tr('سبب الإلغاء'), type: 'textarea', full: true },
        ],
        `<div class="callout warning">${tr('سيعاد الحساب. يُمنع الإلغاء إن أدى إلى رصيد غير صحيح أو كسر ارتباط بمستند آخر.')}</div>`,
      ),
    );
  }
  function detailValue(event, key, value) {
    if (key === 'type') return TYPE[value];
    if (key === 'item') return itemName(value) + ' · ' + value;
    if (key === 'stockQty') return value + ' ' + stockUnits.stockLabel(event.item);
    if (key === 'formula') return formulaText(value);
    if (key === 'qty' && event.item) return value + ' ' + (event.uom || stockUnits.stockLabel(event.item));
    if (key === 'qty' && (event.product === 'eggs' || event.eggPack) || key === 'collected' && event.eggPack)
      return value + ' × ' + (event.pack || event.eggPack) + ' = ' + (Number(value) * Number(event.pack || event.eggPack)) + ' ' + tr('بيضة');
    if (['admin', 'wages', 'readyNow', 'producing'].includes(key)) return value === 'yes' ? tr('نعم') : tr('لا');
    if (key === 'product') return value === 'item' ? tr('صنف من المخزون') : value === 'eggs' ? tr('بيض') : tr('سماد');
    if (key === 'direction') return { ar: tr('عميل'), ap: tr('مورد'), wages: tr('أجور مستحقة') }[value];
    if (key === 'category' && event.type !== 'expense') return assetCategories()[value] ?? value;
    if (key === 'allocationScope') return assetScopes()[value] ?? '—';
    if (key === 'allocations') {
      const total = value.reduce((sum, row) => sum + row.weight, 0);
      return value.map((row) => barnName(row.barn) + ' · ' + sharePercent(row.weight, total)).join(' / ');
    }
    return value;
  }
  function detailDialog(ref, target) {
    const e = state.events.find((e) => e.ref === ref),
      r = state.records.find((r) => r.ref === ref);
    if (!e || !r) return;
    const labels = {
      type: tr('نوع الحركة'),
      date: tr('التاريخ'),
      ref: tr('المرجع'),
      journalRef: tr('القيد الأصلي'),
      transactionRef: tr('مرجع الحركة'),
      cashAccount: tr('حساب نقدي'),
      dueDate: tr('تاريخ الاستحقاق'),
      taxRate: tr('ضريبة القيمة المضافة (%)'),
      refundAmount: tr('المبلغ المسترد'), withholdingRate: tr('نسبة الاستقطاع'),
      currency: tr('رمز العملة'), fxAccount: tr('حساب العملة'), fxName: tr('اسم الحساب'),
      fxRate: tr('سعر الصرف'), rateRef: tr('مرجع سعر الصرف'), units: tr('المبلغ بالعملة الأجنبية'),
      invoiceRateRef: tr('مرجع سعر الصرف'), settlementRateRef: tr('مرجع سعر الصرف'),
      provider: tr('المصدر'), sourceDate: tr('تاريخ النشر'),
      paymentRateRef: tr('مرجع سعر الصرف'),
      paymentCurrency: tr('عملة السداد'), paymentGross: tr('إجمالي السداد'),
      paymentTax: tr('الاستقطاع بعملة السداد'), paymentNet: tr('صافي السداد'),
      transferRate: tr('سعر صرف حساب السداد'), transferValue: tr('المقابل بالريال'),
      advanceGain: tr('فرق صرف الدفعة'), applied: tr('القيمة المسوّاة بالريال'),
      invoiceGain: tr('فرق صرف الفاتورة'), walletGain: tr('فرق صرف الحساب'),
      withholdingGain: tr('فرق صرف الاستقطاع'),
      shareType: tr('نوع السهم'), fromHolder: tr('المساهم المحوّل'), toHolder: tr('المساهم المستلم'),
      firstShare: tr('رقم أول سهم'), serviceStart: tr('بداية الخدمة'), serviceEnd: tr('نهاية الخدمة'),
      planRef: tr('مرجع الخطة'), subscriptionRef: tr('مرجع الاشتراك'), cycle: tr('رقم الدورة'),
      cycles: tr('عدد الدورات'), interval: tr('الفاصل بالأشهر'), bank: tr('البنك'),
      fee: tr('رسوم التمويل'), cover: tr('غطاء الضمان'), externalRef: tr('المرجع الإلكتروني'),
      center:tr('مركز تكلفة'), book:tr('دفتر مالي'), paymentMode:tr('طريقة دفع'),
      termRef:tr('شرط سداد'), taxTemplate:tr('قالب ضريبة'), noticeType:tr('نوع مطالبة'),
      journalTemplate:tr('قالب قيد'), paymentRef:tr('مرجع سند الصرف'), chequeNo:tr('رقم الشيك'),
      chequeDate:tr('تاريخ الشيك'), payee:tr('المستفيد من الشيك'),
      note: tr('ملاحظة'),
      code: tr('الرمز'),
      asset: tr('رمز الأصل'),
      previousRef: tr('مرجع المستند السابق'),
      name: tr('الاسم'),
      barn: tr('الحظيرة'),
      amount: e.type === 'asset_edit' ? tr('التكلفة الإجمالية (ريال)') : tr('المبلغ'),
      price: tr('سعر الوحدة'),
      qty: tr('الكمية'),
      uom: tr('وحدة القياس'),
      stockQty: tr('كمية المخزون'),
      factor: tr('معامل التحويل'),
      ratio: tr('النسبة الدقيقة'),
      formula: tr('معادلة تحويل الكمية'),
      eggPack: tr('عدد البيض في الوحدة'),
      eggUom: tr('وحدة القياس'),
      freight: tr('النقل'),
      item: tr('الصنف'),
      location: tr('الموقع'),
      flock: tr('القطيع'),
      party: tr('الطرف'),
      invoice: tr('الفاتورة'), lineNo: tr('رقم البند'),
      pack: tr('حجم العبوة'),
      count: tr('العدد'),
      created: tr('وقت الحفظ'),
      author: tr('المستخدم'),
      residual: tr('المتبقي'),
      lifeMonths: tr('العمر بالشهور'),
      lastDay: tr('آخر يوم إنتاج'),
      collected: tr('البيض المجمع'),
      rejected: tr('المرفوض'),
      waste: tr('التالف'),
      dead: tr('النفوق'),
      category: tr('الفئة'),
      allocationScope: tr('التخصيص'),
      allocations: tr('توزيع الإهلاك'),
      admin: tr('إداري'),
      wages: tr('أجور'),
      readyNow: tr('جاهز'),
      product: tr('المنتج'),
      to: tr('الموقع المستلم'),
      accumulated: tr('المجمع'),
      producing: tr('منتج'),
      direction: tr('نوع الذمة'),
    };
    const lines = state.journal
      .filter((j) => j.ref === ref)
      .flatMap((j) => j.lines.map((l) => [E(state.accounts[l.account][0]), M(l.debit), M(l.credit)]));
    const bill = state.invoices?.find(row => row.ref === ref);
    const itemRows = bill?.lines ? table([tr('رقم البند'),tr('المنتج'),tr('الكمية'),tr('سعر الوحدة'),tr('الإجمالي')],
      bill.lines.map(line => [E(line.lineNo),E(line.item ? itemName(line.item) : line.product === 'eggs' ? tr('بيض') : tr('سماد')),
        E(line.qty),E(line.price + ' ' + (bill.foreign?.currency ?? 'SAR')),M(line.total)])) : '';
    const foreign = state.fx?.settlements.find(row => row.ref === e.ref) ??
      state.invoices?.find(row => row.ref === (e.invoice ?? e.ref))?.foreign;
    const details = e.type === 'asset_edit' && !e.barn && !e.allocationScope ? { ...e, allocationScope: null } :
      foreign ? { ...e, currency:foreign.currency, fxRate:foreign.fxRate } : { ...e };
    const remittance = e.type === 'remit_tax' && state.collections?.remittances?.find(row => row.ref === ref);
    const transfer = remittance || foreign;
    const sarValue = n => F(n / 100, 2) + ' SAR';
    const adjustment = state.collections?.allocations?.find(row=>row.ref===ref) ??
      state.collections?.unlinks?.find(row=>row.ref===ref);
    const advance = state.collections?.advances?.find(row=>row.ref===ref);
    if (adjustment?.foreign || advance?.foreign) {
      const original = adjustment?.foreign ?? advance.foreign;
      details.currency = original.currency;
      details.amount = F((original.amount ?? original.total) / 10 ** original.precision,original.precision) + ' ' + original.currency;
      if (adjustment) Object.assign(details,{applied:sarValue(adjustment.applied),advanceGain:sarValue(adjustment.realized)});
      if (e.fxAccount) {
        const movement = state.fx.movements.find(row=>row.ref===ref);
        Object.assign(details,{fxRate:adjustment?.paymentFxRate ?? advance?.foreign.fxRate,
          transferValue:sarValue(movement.equivalent),walletGain:sarValue(movement.realized)});
      }
    } else if (transfer?.fxAccount) {
      const denom = minor => F(minor / 10 ** transfer.paymentPrecision, transfer.paymentPrecision) + ' ' + transfer.paymentCurrency;
      const movement = state.fx.movements.find(row => row.ref === ref);
      Object.assign(details, {
        paymentCurrency:transfer.paymentCurrency, transferRate:transfer.paymentFxRate + ' SAR',
        ...(remittance ? { withholdingGain:sarValue(transfer.realized) } : {
          paymentGross:denom(transfer.paymentAmount), paymentTax:denom(transfer.paymentTax),
          paymentNet:denom(transfer.paymentNet), invoiceGain:sarValue(transfer.realized),
        }),
        transferValue:sarValue(transfer.value - (transfer.tax ?? 0)), walletGain:sarValue(movement.realized),
      });
    }
    dialog(
      tr('تفاصيل المستند'),
      tr('المعلومات الأصلية والقيود المباشرة.'),
      `${itemRows}<div class="detail-list">${Object.entries(details)
        .filter(([k]) => labels[k])
        .map(([k, v]) => `<div><span>${E(labels[k])}</span><strong${k === 'formula' ? ' dir="ltr"' : ''}>${E(detailValue(e, k, v))}</strong></div>`)
        .join(
          '',
        )}<div><span>${tr('القيمة المحاسبية للحركة')}</span><strong>${SR(r.value)}</strong></div></div>${lines.length ? `<div style="margin-top:15px">${table([tr('الحساب'), tr('مدين'), tr('دائن')], lines, { compact: true })}</div>` : `<p class="callout">${tr('حركة كمية أو إجراء؛ قد تظهر قيمتها في قيود الإقفال.')}</p>`}`,
      target,
    );
    if (target && e.date > state.closedThrough && eventTextFields(e).length)
      target.querySelector('.dialog-body').insertAdjacentHTML('beforeend',
        `<div class="form-foot">${btn(tr('تعديل النص'), 'record-text', ref, '', 'edit')}</div>`);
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
      'bayyad-' + user.tenant + '-' + mode + '-' + month + '-' + name + '.csv',
      '\ufeff' + [heads, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n'),
      'text/csv;charset=utf-8',
    );
  }
  function exportData(which) {
    const r = state.report,
      rows = selectedRows();
    switch (which) {
      case 'daily': {
        const feed = dailyFeed();
        const entries = new Map(state.events.filter((e) => e.type === 'daily').map((e) => [e.ref, e]));
        return csv(
          which,
          [
            tr('التاريخ'),
            tr('القطيع'),
            tr('بداية الطيور'),
            tr('البيض المجمع'),
            tr('المرفوض'),
            tr('الصالح'),
            tr('النفوق'),
            tr('تالف المخزون'),
            tr('نهاية الطيور'),
            tr('علف (كجم)'),
            tr('الكمية المدخلة'), tr('وحدة القياس'), tr('عدد البيض في الوحدة'),
          ],
          periodRows(state.dailyRecords).map((x) => [
            x.date,
            x.flock,
            x.birds,
            x.collected,
            x.rejected,
            x.good,
            x.dead,
            x.waste,
            x.endBirds,
            feed[x.date + '|' + x.flock] === undefined ? '' : feed[x.date + '|' + x.flock] / 1000,
            entries.get(x.ref)?.collected ?? x.collected,
            entries.get(x.ref)?.eggUom || stockUnits.packName(entries.get(x.ref)?.eggPack || '1'),
            entries.get(x.ref)?.eggPack || '1',
          ]),
        );
      }
      case 'moves':
        return csv(
          which,
          [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('الرمز'), tr('الصنف'), tr('الموقع'), tr('الموقع المستلم'),
            tr('الكمية المدخلة'), tr('وحدة القياس'), tr('المعامل أو المعادلة'), tr('كمية المخزون'), tr('وحدة المخزون'),
            tr('حركة المخزون'), tr('الرصيد'), tr('قيمة الحركة'), tr('النسبة الدقيقة')],
          periodRows(state.materialMoves).map((x) => [
            x.date, x.ref, TYPE[x.type], x.item, itemName(x.item), locName(x.location), x.to ? locName(x.to) : '',
            x.enteredQty, x.uom || stockUnits.stockLabel(x.item), x.formula ? formulaText(x.formula) : x.factor,
            x.stockQty, stockUnits.stockLabel(x.item),
            x.qty / 1000, x.balance / 1000, x.value / 100, x.ratio,
          ]),
        );
      case 'sales': {
        const invoices = new Map(state.invoices.map((x) => [x.ref, x]));
        return csv(
          which,
          [tr('التاريخ'), tr('الفاتورة'), tr('العميل'), tr('المنتج'), tr('القطيع أو المستودع'), tr('الكمية المدخلة'),
            tr('وحدة القياس'), tr('المعامل أو المعادلة'), tr('كمية المخزون'), tr('وحدة المخزون'), tr('سعر الوحدة'), tr('القيمة'), tr('الباقي'),
            tr('النسبة الدقيقة'),tr('رمز العملة'),tr('سعر الصرف')],
          selectedEvents(['sale', 'dispose']).flatMap(e => e.lines ?
            e.lines.map(line => ({...e,...line})) : [e]).map((e) => {
            const invoice = invoices.get(e.ref);
            const eggs = e.product === 'eggs';
            const stock = e.item && stockUnits.stockLabel(e.item);
            return [
              e.date, e.ref, e.party, e.item ? itemName(e.item) : e.type === 'dispose' ? tr('استبعاد قطيع') : eggs ? tr('بيض') : tr('سماد'),
              e.item ? locName(e.location) : e.flock, e.qty,
              eggs ? e.eggUom || stockUnits.packName(e.pack) : e.uom || stock,
              eggs ? e.pack : e.formula ? formulaText(e.formula) : e.factor,
              eggs ? e.qty * e.pack : e.stockQty, eggs ? tr('بيضة') : stock,
              e.price, (invoice?.lines?.[e.lineNo-1]?.total ?? invoice?.total ?? 0) / 100,
              e.lineNo > 1 ? '' : (invoice?.balance ?? 0) / 100, e.ratio,
              invoice?.foreign?.currency ?? 'SAR', invoice?.foreign?.fxRate ?? 1,
            ];
          }),
        );
      }
      case 'inventory':
        return csv(
          which,
          [tr('الرمز'), tr('الصنف'), tr('الوحدة'), tr('الكمية'), tr('القيمة')],
          state.inventory.map((i) => [i.code, i.name, i.unit, i.qty / 1000, i.value / 100]),
        );
      case 'cost':
        return csv(
          which,
          [
            tr('القطيع'),
            tr('العلف'),
            tr('الأدوية'),
            tr('التعبئة'),
            tr('مواد أخرى'),
            tr('الأجور'),
            tr('الخدمات'),
            tr('الإهلاك'),
            tr('تحميل التهيئة'),
            tr('إجمالي التكلفة'),
            tr('الإنتاج الصالح'),
            tr('تكلفة البيضة'),
            tr('تكلفة الطبق 30'),
            tr('غير موزع'),
          ],
          rows.map((x) => [
            x.flock,
            ...['feed', 'medicine', 'packing', 'other', 'wages', 'services', 'depreciation', 'flockLoad'].map(
              (k) => x.costs[k] / 100,
            ),
            x.productionCost / 100,
            x.produced,
            x.unitCost,
            x.unitCost === null ? null : x.unitCost * 30,
            x.unallocated / 100,
          ]),
        );
      case 'profit':
        return csv(
          which,
          [
            tr('القطيع'),
            tr('مبيعات بيض القطيع'),
            tr('تكلفة المبيعات'),
            tr('السماد'),
            tr('التلف'),
            tr('الإدارة'),
            tr('بيع القطيع'),
            tr('تكلفة الاستبعاد'),
            tr('غير موزع'),
            tr('مبيعات الأصناف'),
            tr('تكلفة مبيعات الأصناف'),
            tr('النتيجة'),
          ],
          [
            ...rows.map((x) => [
              x.flock,
              x.sales / 100,
              x.cogs / 100,
              x.manure / 100,
              x.loss / 100,
              x.admin / 100,
              x.disposalSales / 100,
              x.disposalCost / 100,
              x.unallocated / 100,
              '',
              '',
              x.result / 100,
            ]),
            ...(!flockFilter
              ? [
                  [
                    tr('إيرادات وخسائر مشتركة'),
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    r.itemSales / 100,
                    r.itemCogs / 100,
                    (r.farmIncome - r.farmExpense) / 100,
                  ],
                  [tr('المزرعة كاملة'), '', '', '', '', '', '', '', '', '', '', r.result / 100],
                ]
              : []),
          ],
        );
      case 'stock':
        return csv(
          which,
          [
            tr('القطيع'),
            tr('أول المدة'),
            tr('إنتاج صالح'),
            tr('مباع'),
            tr('تالف'),
            tr('آخر المدة'),
            tr('قيمة أول المدة'),
            tr('تكلفة المباع'),
            tr('قيمة التلف'),
            tr('قيمة آخر المدة'),
          ],
          rows.map((x) => [
            x.flock,
            x.openingQty,
            x.produced,
            x.sold,
            x.waste,
            x.closingQty,
            x.openingValue / 100,
            x.cogs / 100,
            x.loss / 100,
            x.closingValue / 100,
          ]),
        );
      case 'trial':
        return csv(
          which,
          [tr('الحساب'), tr('الاسم'), tr('مدين'), tr('دائن')],
          [
            ...state.trial
              .filter((x) => x.debit || x.credit)
              .map((x) => [x.account, x.name, x.debit / 100, x.credit / 100]),
            ['', tr('الإجمالي'), state.trialTotal / 100, state.trialTotal / 100],
          ],
        );
      case 'journal':
        return csv(
          which,
          [
            tr('التاريخ'),
            tr('المرجع'),
            tr('البيان'),
            tr('القطيع'),
            tr('الحساب'),
            tr('الاسم'),
            tr('مدين'),
            tr('دائن'),
          ],
          (ledgerAccount ? state.journal : periodRows(state.journal)).flatMap((j) =>
            j.lines
              .filter((l) => !ledgerAccount || l.account === ledgerAccount)
              .map((l) => [
                j.date,
                j.ref,
                j.desc,
                j.flock,
                l.account,
                state.accounts[l.account][0],
                l.debit / 100,
                l.credit / 100,
              ]),
          ),
        );
      case 'balance':
        return csv(
          which,
          [tr('الحساب'), tr('القيمة')],
          [
            ...state.trial
              .filter((x) => ['asset', 'liability', 'equity'].includes(x.group) && (x.debit || x.credit))
              .map((x) => [x.name, (x.group === 'asset' ? x.debit - x.credit : x.credit - x.debit) / 100]),
            [tr('النتيجة المتراكمة'), state.earnings / 100],
            [tr('الأصول'), state.netAssets / 100],
            [tr('الالتزامات والحقوق'), (state.liabilities + state.equity) / 100],
          ],
        );
      case 'records': {
        const events = new Map(state.events.map((e) => [e.ref, e]));
        return csv(
          which,
          [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('البيان'), tr('القيمة'), tr('ملاحظة'),
            tr('الكمية المدخلة'), tr('وحدة القياس'), tr('المعامل أو المعادلة'), tr('كمية المخزون'), tr('وحدة المخزون'),
            tr('النسبة الدقيقة')],
          state.records.map((x) => {
            const e = events.get(x.ref);
            const stock = e?.item && stockUnits.stockLabel(e.item);
            const eggs = e?.product === 'eggs' || ['daily','egg_waste','open_egg'].includes(x.type);
            const qty = e?.qty ?? e?.collected;
            const factor = eggs ? e.pack ?? e.eggPack ?? '1' : e?.formula ? formulaText(e.formula) : e?.factor ?? (stock && '1');
            return [x.date, x.ref, TYPE[x.type], x.detail, x.value / 100, x.note,
              qty, eggs ? e.eggUom || stockUnits.packName(factor) : e?.uom || stock, factor,
              eggs ? qty * factor : stock && (e.stockQty ?? qty), eggs ? tr('بيضة') : stock, e?.ratio];
          }),
        );
      }
      case 'close':
        return csv(
          which,
          [tr('الشهر'), tr('القطيع'), tr('التنبيه'), tr('التواريخ')],
          state.warnings.map((w) => [
            w.month,
            w.flock,
            w.message,
            (w.dates ?? []).join(language === 'ar' ? '، ' : ', '),
          ]),
        );
    }
  }
  const itemDialogBusy = () => root.querySelector('dialog[open] :is(#item-import, #unit-import), #group-overlay[open], #group-parent-overlay[open], #unit-overlay[open], #category-overlay[open], #linked-master-overlay[open], .record-overlay[open]');
  // Defer background redraws until an in-progress search or add menu closes.
  const editingChoice = () => itemDialogBusy() || root.querySelector('#choice-popup, .item-add details[open]');
  async function importItem() {
    const account = user, dataset = mode;
    const { openItemImport } = await import('/item-import.js');
    if (user !== account || mode !== dataset || page !== 'items') return;
    openItemImport({
      dialog, tr, E, btn, groups: Object.fromEntries(groupDesk.options()), data: state, csv, toast,
      save(value) {
        if (user !== account || mode !== dataset) throw Error(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'));
        return api('master', { method: 'POST', body: { kind: 'item', value } });
      },
      refresh() {
        itemDesk.reset();
        history.replaceState(null, '', '/items?disabled=0');
        return refresh();
      },
    });
  }
  function showItems() {
    page = 'items';
    translationView = null;
    draw();
  }
  const groupDesk = createItemGroups({
    tr, E, I, btn, field, dialog, draw, refresh, farm: () => state, categories: () => GROUP,
    showItems(code) {
      itemDesk.reset();
      history.pushState(null, '', '/items?disabled=0&group=' + encodeURIComponent(code));
      showItems();
      window.scrollTo(0, 0);
    },
  });
  const itemDesk = createItemDesk({
    tr, E, I, btn, field, today, csv, dialog, assetCategories, refresh, toast, importItem,
    farm: () => state,
    groups: groupDesk, showItems,
  });
  const unitDesk = createUnitDesk({
    tr, E, I, btn, field, csv, dialog, draw, refresh, toast, farm: () => state,
    showItems(code) {
      itemDesk.reset();
      history.pushState(null, '', '/items?disabled=all&unit=' + encodeURIComponent(code));
      showItems();
      window.scrollTo(0, 0);
    },
    async importUnits() {
      const account = user, dataset = mode;
      const { openUnitImport } = await import('/unit-import.js');
      if (user !== account || mode !== dataset || page !== 'units') return;
      openUnitImport({
        dialog, tr, E, btn, csv, toast,
        save(value) {
          if (user !== account || mode !== dataset) throw Error(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'));
          return api('master', { method: 'POST', body: { kind: 'unit', value } });
        },
        done(count) {
          if (!count || user !== account || mode !== dataset) return;
          unitDesk.reset(count);
          history.replaceState(null, '', '/units');
          return refresh();
        },
      });
    },
  });
  const categoryDesk = createCategoryDesk({
    tr, E, I, btn, field, csv, dialog, draw, refresh, farm: () => state,
    showUnits(code, create = false) {
      unitDesk.reset();
      page = 'units';
      translationView = null;
      history.pushState(null, '', unitsInCategoryURL(code) + (create ? '&new=1' : ''));
      draw();
      window.scrollTo(0, 0);
    },
    showItems(code) {
      itemDesk.reset();
      history.pushState(null, '', '/items?disabled=all&unitCategory=' + encodeURIComponent(code));
      showItems();
      window.scrollTo(0, 0);
    },
  });
  const conversionDesk = createConversionDesk({
    tr, E, I, btn, field, csv, dialog, draw, refresh, farm: () => state,
  });
  const masterDesks = {
    items: itemDesk, 'item-groups': groupDesk, units: unitDesk,
    'unit-categories': categoryDesk, 'unit-conversions': conversionDesk,
  };
  const openCalculator = createUnitCalculator({
    tr, E, I, field, dialog, farm: () => state, canCreate: finance, preset: () => masterDesks[page].calculatorPreset(),
  });
  const linkedMasters = createLinkedMasters({
    tr, E, dialog, formHTML, tf, itemDesk, farm: () => state,
    onBarnAdded(form, barn) {
      const rows = form.querySelector('.share-rows');
      if (!rows) return;
      rows.insertAdjacentHTML('beforeend', shareRow(barn, rows.children.length));
      updateAssetForm(form);
    },
  });
  function openLinkedRecord({ kind, code }) {
    if (!finance() || loading) return;
    const overlay = document.createElement('dialog');
    overlay.className = 'dialog record-overlay';
    overlay.addEventListener('close', () => overlay.remove(), { once: true });
    root.append(overlay);
    if (kind === 'location' || kind === 'barn') {
      editTextDialog(JSON.stringify([kind, code]), overlay);
    } else if (kind === 'asset') {
      const asset = state.assets.find((row) => row.code === code);
      if (asset) {
        if (state.closedThrough < month + '-01') assetEditDialog(code, overlay);
        if (!overlay.open) detailDialog(asset.versionRef, overlay);
      }
    } else {
      // Flocks are created by an opening balance or a receipt. Invoices
      // already carry the reference of the original accounting document.
      const ref = kind === 'invoice' ? code : state.events.find((row) =>
        ['flock', 'open_flock'].includes(row.type) && row.code === code)?.ref;
      if (ref) detailDialog(ref, overlay);
    }
    if (!overlay.open) overlay.remove();
  }
  installRecordLinks(root, (control) => {
    const record = recordTarget(state, control);
    if (!record) return;
    // Staff can change their own draft without access to the master editor.
    if (!finance()) return { clearOnly: true };
    const { name, href } = record;
    if (!href) return { label: tr('فتح السجل {name}', { name }), open: () => openLinkedRecord(record) };
    return { label: tr('فتح {name} في تبويب جديد', { name }), href: withPeriod(href) };
  }, (control) => farmRecordPreview(state, control, { tr, finance: finance() }));
  function linkedCreation(control) {
    if (loading || !finance() || control.disabled || control.readOnly) return;
    const { id, name, form } = control;
    const kind = linkedMasterKind(control);
    if (kind) {
      const label = { item: tr('أضف صنفًا'), barn: tr('إضافة حظيرة'),
        location: tr('تعريف مستودع / صومعة'), template: tr('قالب صنف جديد') }[kind];
      return { label, open: (query) => linkedMasters.open(kind, control, query) };
    }
    const link = (desk, label, options) => ({ label, open: (query) => desk.createLinked(control, query, options) });
    if (id === 'item-group' || (name === 'group' && form?.dataset.kind === 'item') ||
        (name === 'parent' && form?.id !== 'group-parent-form'))
      return link(groupDesk, tr('أضف مجموعة أصناف'));
    if (['unit-category', 'item-unitCategory', 'conversion-category'].includes(id) ||
        (name === 'category' && control.list) || name === 'categoryCode')
      return link(categoryDesk, tr('أضف فئة'));
    if (form?.id === 'item-form' && ['purchaseUom', 'salesUom'].includes(name) &&
        form.querySelector('#item-uoms').childElementCount < 50)
      return link(unitDesk, tr('أضف وحدة قياس'), { selected: itemDesk.selectNewUnit });
    if (form?.id === 'event-form' && name === 'eggUnit')
      return link(unitDesk, tr('أضف وحدة قياس'), { selected: stockUnits.selectNewUnit });
    if ((form?.id === 'event-form' && name === 'uom') || id === 'calculator-to' ||
        (id === 'calculator-from' && form.elements.namedItem('item').value)) {
      const movement = name === 'uom';
      const base = movement ? findUnit(state, '', control.options[0]?.dataset.code) : form.unitBase;
      if (!base?.enabled || !base.categoryCode) return;
      return link(unitDesk, tr('أضف وحدة ومعامل تحويل عام'), {
        base, selected: movement ? stockUnits.selectNewUnit : form.selectNewUnit,
      });
    }
    if ((form?.dataset.kind === 'item' && ['unit', 'altUnit', 'weightUom'].includes(name)) ||
        ['item-unit', 'conversion-from', 'conversion-to'].includes(id) ||
        (id === 'calculator-from' && !form.elements.namedItem('item').value) ||
        (['conversion-quick', 'conversion-form'].includes(form?.id) && ['fromCode', 'toCode'].includes(name)))
      return link(unitDesk, tr('أضف وحدة قياس'));
  }
  installChoiceSearch(root, {
    creation: linkedCreation,
    recordSearch: (control) => recordSearch(state, control),
    details: (control, option) => optionDetails(state, control, option),
    jumpRows: () => [...jumpOptions(state, navItems()), ...(finance() ? accountingSearch(tr) : [])],
    icon: I,
    navigate: (row) => navigate(row.page, row.code).catch((err) => toast(err.message, true)),
  });
  async function navigate(destination, code) {
    if (loading || !navItems().some(([id]) => id === destination) || !canLeave()) return;
    loading = true;
    try {
      if (destination === 'subscription' && owner()) state.subscription = await api('subscription');
      if (destination === 'settings' && owner()) users = (await api('users')).users;
      if (destination === 'audit' && finance()) audit = (await api('audit')).audit;
      masterDesks[destination]?.reset();
      writeURL(navURL(destination, code), true);
      translationView = null;
      if (destination === 'accounts') accountingPath = accountingURL(code);
      page = destination;
      search = '';
      draw();
      window.scrollTo(0, 0);
    } finally {
      loading = false;
    }
  }
  async function action(e) {
    const menu = root.querySelector('.item-add details[open]');
    if (menu && !menu.contains(e.target)) menu.open = false;
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const a = b.dataset.action,
      v = b.dataset.value ?? '';
    if (b.tagName === 'A') {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0 || b.target === '_blank') return;
      e.preventDefault();
    }
    if (loading && (a !== 'close-dialog' || b.closest('dialog')?.querySelector('.item-quick'))) return;
    try {
      if (a.startsWith('acc-') && finance() && page === 'accounts') {
        const extension = extensionFor(a);
        if (extension?.open) {
          const d = document.getElementById('dialog');
          d.reopen = () => extension.open(accountingContext(), a, v);
          return await d.reopen();
        }
        if (a === 'acc-link') return openAccounting(b.pathname + b.search);
        if (a === 'acc-export') return accountingPage(accountingContext(), accountingPath, true);
        if (a === 'acc-print') return window.print();
        if (a === 'acc-invoice') return showInvoice(v);
        if (a === 'acc-statement') {
          const d = document.getElementById('dialog');
          d.reopen = () => openStatement(accountingContext(), v);
          return d.reopen();
        }
        return accountingDialog(accountingContext, a, a === 'acc-remove' ? b : v);
      }
      if (a === 'record-text' && finance()) {
        const target = b.closest('.record-overlay');
        if (target) editTextDialog(JSON.stringify(['event', v]), target);
        return;
      }
      if (a === 'unit-calculator' && finance()) return openCalculator();
      if (['unit-conversions', 'category-conversions'].includes(a) && finance()) {
        if (!canLeave()) return;
        conversionDesk.reset();
        page = 'unit-conversions';
        const key = a === 'unit-conversions' ? 'unit' : 'category';
        history.pushState(null, '', '/unit-conversions?' + key + '=' + encodeURIComponent(v));
        draw();
        window.scrollTo(0, 0);
        return;
      }
      if (/^(unit|category|conversion)-/.test(a) && finance()) {
        const destination = a.startsWith('conversion-') ? 'unit-conversions' :
          a.startsWith('category-') ? 'unit-categories' : 'units';
        const desk = masterDesks[destination];
        if (['unit-edit', 'category-edit'].includes(a) && page !== destination) {
          if (!canLeave()) return;
          desk.reset();
          page = destination;
        }
        loading = true;
        try {
          return await desk.action(b);
        } finally {
          loading = false;
        }
      }
      if ((a.startsWith('item-') || a.startsWith('group-')) && finance()) {
        if (a === 'group-edit' && page === 'items') {
          groupDesk.reset();
          page = 'item-groups';
        }
        loading = true;
        try {
          return await (a.startsWith('group-') ? groupDesk : itemDesk).action(b);
        } finally {
          loading = false;
        }
      }
      if (a === 'retry') return initial();
      if (!user && ['register', 'login', 'forgot-password'].includes(a)) {
        const form = root.querySelector('.login-card form');
        const address = form?.elements.email?.value || form?.elements.username?.value || '';
        loginScreen(a, address.includes('@') ? address : '', 0, true);
        root.querySelector('.login-card form input').focus();
        return;
      }
      if (!user && a === 'resend-code') {
        const form = b.form;
        const error = form.querySelector('.form-error');
        if (b.disabled) return;
        loading = b.disabled = true;
        error.textContent = '';
        try {
          await api('forgot-password', { method: 'POST', body: { email: form.elements.email.value } });
          form.elements.code.value = '';
          form.elements.code.focus();
          resendCountdown(form, Date.now() + 60000);
          toast(tr('إذا كان البريد مرتبطًا بحسابك فسيصلك رمز صالح لمدة 10 دقائق.'));
        } catch (err) {
          b.disabled = false;
          error.textContent = err.message;
        } finally {
          loading = false;
        }
        return;
      }
      if (a === 'close-dialog') {
        b.closest('dialog')?.close();
        return;
      }
      if (owner() && page === 'subscription') {
        if (a === 'renewal-xlsx' || a === 'renewal-pdf') return exportRenewalLog(a);
        if (a === 'history-clear') {
          for (const field of root.querySelectorAll('.renewal-filters :is(input, select)')) field.value = '';
          document.getElementById('renewal-status').focus();
          return loadRenewalLog();
        }
        if (['history-prev', 'history-next', 'history-retry'].includes(a)) {
          const offset = a === 'history-prev' ? -1 : a === 'history-next' ? 1 : 0;
          return loadRenewalLog(renewalLog.number + offset, true);
        }
      }
      if (a === 'read-renewal' && owner()) {
        const requestId = Number(v);
        const sub = state.subscription;
        if (!sub.decisionUnread || sub.renewal.id !== requestId) return;
        loading = true;
        b.disabled = true;
        try {
          await api('renewal-read', { method: 'POST', body: { requestId } });
          // Leave other forms, drafts and the current scroll position alone.
          if (state.subscription.renewal?.id === requestId) {
            state.subscription.decisionUnread = false;
            const banner = document.getElementById('renewal-notification');
            if (banner) banner.outerHTML = latestRenewal(state.subscription, page === 'subscription');
          }
        } catch (err) {
          if (err.status === 409 && user) await refresh();
          throw err;
        } finally {
          b.disabled = false;
          loading = false;
        }
        return;
      }
      if (a === 'translations' && finance() && page === 'settings') {
        loading = true;
        try {
          const { rows } = await api('translations');
          translationView = { ...translations(captureWorkspace()), rows };
          writeURL(currentURL(), true);
          draw();
          window.scrollTo(0, 0);
        } finally {
          loading = false;
        }
        return;
      }
      if (translationView) {
        if (a === 'edit-translation') {
          const row = translationView.rows.find((item) => translationKey(item) === v);
          if (row && !row.locked) openDialog(a, v, row);
          return;
        }
        if (a === 'translation-page') {
          updateTranslationResults(translationView.index + Number(v));
          window.scrollTo(0, 0);
          document.querySelector('.translation-table')?.focus({ preventScroll: true });
          return;
        }
        if (a === 'clear-translations') {
          Object.assign(translationView, { query: '', kind: '', origin: '', index: 0 });
          draw();
          document.getElementById('translation-search').focus();
          return;
        }
        if (a === 'reload-translations' || a === 'back-settings' || (a === 'nav' && v === 'settings')) {
          loading = true;
          const view = translationView;
          try {
            if (a === 'reload-translations') await refresh();
            else {
              translationView = null;
              writeURL(currentURL(), true);
              await refresh();
              view.restore?.();
            }
          } catch (err) {
            if (user) {
              translationView = view;
              writeURL(currentURL());
            }
            throw err;
          } finally {
            loading = false;
          }
          return;
        }
      }
      if (a === 'nav') return await navigate(v);

      if (a === 'reopen') return openDialog(a, state.closedThrough, state.closedVersion);
      if (Object.hasOwn(dialogRenderers, a)) {
        openDialog(a, v);
        return;
      }
      if (a === 'sell-stock') return openDialog('event', 'sale', { product: 'item' });
      if (a === 'settle') {
        const i = state.invoices.find((x) => x.ref === v);
        if (i) {
          const t = i.side === 'ar' ? 'receive' : 'pay';
          openDialog('event', t, {
            invoice: i.ref,
            amount: invoiceAmount(i),
            date: defaultDate(t) < i.date ? i.date : defaultDate(t),
          });
        }
        return;
      }
      if (a === 'report-tab') {
        reportTab = v;
        writeURL(reportURL(), true);
        draw();
        return;
      }
      if (a === 'export') {
        if (finance() || v === 'daily') exportData(v);
        return;
      }

      if (a === 'user-status') {
        const [username, active] = v.split('|');
        if (
          !window.confirm(
            active === 'yes'
              ? tr('تفعيل حساب {name}؟', { name: username })
              : tr('تعطيل حساب {name}؟', { name: username }),
          )
        )
          return;
        loading = true;
        try {
          await api('user-status', { method: 'POST', body: { username, active: active === 'yes' } });
          await refresh();
          toast(tr('تم تحديث الحساب'));
        } finally {
          loading = false;
        }
        return;
      }
      if (a === 'backup') {
        loading = true;
        try {
          const data = await api('backup');
          download(
            'bayyad-' + user.tenant + '-' + mode + '-data.json',
            JSON.stringify(data, null, 2),
            'application/json',
          );
          toast(tr('تم إعداد تصدير البيانات'));
        } finally {
          loading = false;
        }
        return;
      }
      if (a === 'monthly-view' && finance()) {
        loading = true;
        try {
          await showMonthlyReport(v);
        } finally {
          loading = false;
        }
        return;
      }
      if ((a === 'monthly-reconstruct' || a === 'monthly-retry') && finance()) {
        loading = b.disabled = true;
        const historyOpen = root.querySelector('.monthly-history')?.open;
        const text = b.innerHTML;
        b.textContent = tr('ملف PDF قيد الإعداد');
        try {
          const task = a === 'monthly-retry' ? 'retry' : 'reconstruct';
          const { report } = await api('monthly-report/' + task, {
            method: 'POST', body: { month, version: Number(v) },
          });
          await refresh();
          if (historyOpen) root.querySelector('.monthly-history')?.setAttribute('open', '');
          root.querySelector(`.monthly-edition[data-version="${report.version}"]`)?.scrollIntoView({ block: 'nearest' });
        } finally {
          loading = b.disabled = false;
          b.innerHTML = text;
        }
        return;
      }
      if (a === 'close-period') {
        if (document.getElementById('closeConfirm')?.checked !== true) {
          toast(tr('أكّد مراجعة الجرد والمستندات أولًا'), true);
          return;
        }
        if (!window.confirm(tr('اعتماد جميع الفترات حتى {month}؟', { month: monthName(month) }))) return;
        loading = b.disabled = true;
        const text = b.innerHTML;
        b.textContent = tr('جارٍ حفظ الإقفال وإعداد التقرير…');
        try {
          const previousVersion = state.monthlyReports[0]?.version ?? null;
          const { report } = await api('close', { method: 'POST', body: { month, confirmed: true, previousVersion } });
          await refresh();
          const card = root.querySelector(`.monthly-edition[data-version="${report.version}"]`);
          if (card) {
            const status = card.querySelector('[role=status]');
            status.textContent = tr('تم إقفال الفترة') + ' · ' + status.textContent;
            card.scrollIntoView({ block: 'nearest' });
          }
        } finally {
          loading = b.disabled = false;
          b.innerHTML = text;
        }
        return;
      }

      if (a === 'logout') {
        if (!canLeave()) return;
        loading = true;
        // Stop any in-flight view refresh before revoking its session.
        stopLanguageUpdates?.();
        try {
          await api('logout', { method: 'POST', body: {} });
          endSession();
        } finally {
          loading = false;
          if (user) watchLanguage();
        }
        return;
      }
    } catch (err) {
      toast(err.message, true);
    }
  }
  async function change(e) {
    const el = e.target;
    try {
      if (el.closest('.item-table')) return masterDesks[page]?.selectRows?.(el);
      if (el.closest('.plan-picker')) {
        el.form.querySelector('.form-error').textContent = '';
        for (const option of el.form.querySelectorAll('input[name=plan]')) option.setCustomValidity('');
        if (!loading) el.form.querySelector('button[type=submit]').disabled = false;
        return;
      }
      if (el.id === 'language') return switchLanguage(el);
      if (page === 'accounts' && finance() && !loading) {
        if (el.hasAttribute('data-acc-jump')) return openAccounting(accountingURL(el.value));
        if (el.dataset.accFilter) {
          const [path, query] = accountingPath.split('?');
          const params = new URLSearchParams(query);
          params.set(el.dataset.accFilter, el.value);
          return openAccounting(path + '?' + params, false);
        }
        if (el.form?.id.startsWith('acc-')) accountingInput(el, accountingContext());
      }
      if (el.closest('.renewal-filters')) return loadRenewalLog();
      if (translationView && (el.id === 'translation-kind' || el.id === 'translation-origin')) {
        translationView[el.id === 'translation-kind' ? 'kind' : 'origin'] = el.value;
        updateTranslationResults();
        return;
      }
      if (el.dataset.userLanguage) return await changeUserLanguage(el);
      el.setCustomValidity?.('');
      if (el.id === 'mode') {
        if (!canLeave() || loading) {
          el.value = mode;
          return;
        }
        for (const desk of Object.values(masterDesks)) desk.reset();
        translationView = null;
        const oldMode = mode,
          oldMonth = month;
        mode = el.value;
        month = initialMonth();
        flockFilter = '';
        ledgerAccount = '';
        reportTab = 'cost';
        page = 'dashboard';
        try {
          await refresh();
          farmPreference('farmMode', mode);
        } catch (err) {
          mode = oldMode;
          month = oldMonth;
          draw();
          throw err;
        }
        return;
      }
      if (el.id === 'month' || el.id === 'year') {
        if (loading && page === 'items') {
          el.value = el.id === 'month' ? month : month.slice(0, 4);
          return;
        }
        const before = month;
        month = el.id === 'year' ? el.value + month.slice(4) : el.value;
        if (month < state.start.slice(0, 7)) month = state.start.slice(0, 7);
        if (mode === 'live' && month > today().slice(0, 7)) month = today().slice(0, 7);
        try {
          await refresh();
        } catch (err) {
          month = before;
          draw();
          throw err;
        }
        return;
      }
      if (el.id === 'flockFilter') {
        flockFilter = el.value;
        draw();
        return;
      }
      if (el.id === 'ledgerAccount') {
        ledgerAccount = el.value;
        draw();
        return;
      }
      if (el.closest('#event-form')?.dataset.type === 'daily') dailyPreview();
      if (el.closest('#event-form') && el.name === 'invoice') {
        const i = state.invoices?.find((x) => x.ref === el.value);
        const { amount, date } = el.form.elements;
        if (i) {
          amount.value = amount.dataset.suggested = invoiceAmount(i);
          if (date.value < i.date) date.value = i.date;
        } else {
          if (amount.value === amount.dataset.suggested) amount.value = '';
          delete amount.dataset.suggested;
        }
        settlementInput(el.form, accountingContext(), el.name);
      }
    } catch (err) {
      toast(err.message, true);
    }
  }
  async function submit(e) {
    const f = e.target;
    if (!(f instanceof HTMLFormElement) || !f.id) return;
    e.preventDefault();
    if (loading) return;
    if (f.id === 'item-form' && !itemDesk.validate(f)) return;
    loading = true;
    const error = f.querySelector('.form-error'),
      button = f.querySelector('button[type=submit]');
    if (button) button.disabled = true;
    if (error) error.textContent = '';
    const raw = Object.fromEntries(new FormData(f));
    const login = document.getElementById('login-form');
    if (login) login.inert = true;
    let translationStatus;
    const save = async (path, body) => {
      const result = await api(path, { method: 'POST', body });
      translationStatus = result.translationStatus;
      return result;
    };
    function saved(message) {
      if (translationStatus === 'partial') {
        toast(tr('تم الحفظ، لكن بعض الترجمات لم تكتمل. يمكنك إدخالها يدويًا.'), true);
      } else if (translationStatus === 'complete') {
        toast(message + ' · ' + tr('تم تحديث الترجمات الآلية'));
      } else if (message) toast(message);
    }
    try {
      if (f.id === 'login-form') {
        const register = f.dataset.step === 'register';
        if (f.expiredSubscription) expiredOffer(f);
        const r = await save(register ? 'register' : 'login', loginCredentials(f));
        f.elements.password.value = '';
        if (r.admin) return window.location.replace(adminReturnURL(requestedURL()) || '/admin');
        await enterFarm(r.user);
        if (user && translationStatus) saved(tr('تم الحفظ بنجاح'));
        return;
      }
      if (f.id === 'expired-renewal-form') {
        const sub = login?.expiredSubscription;
        if (!sub || sub.renewal?.status === 'pending') return;
        const result = await save('expired-renewal', {
          ...loginCredentials(login),
          tenant: sub.tenant,
          version: sub.version,
          ...selectedPlan(f),
        });
        if (f.isConnected) expiredOffer(login, result);
        saved(tr('أُرسل طلب التجديد إلى مدير النظام.'));
        return;
      }
      if (f.id === 'forgot-password-form') {
        const email = raw.email.trim();
        await save('forgot-password', { email });
        loginScreen('reset-password', email, Date.now() + 60000);
        document.getElementById('f-code').focus();
        return;
      }
      if (f.id === 'reset-password-form') {
        const { email, code, password, confirm } = raw;
        if (!/^[0-9]{8}$/.test(code)) throw new Error(tr('أدخل رمز الاستعادة المكوّن من 8 أرقام.'));
        if (password !== confirm) throw new Error(tr('كلمتا المرور غير متطابقتين.'));
        await save('reset-password', { email, code, password });
        loginScreen('login', email);
        document.getElementById('f-password').focus();
        toast(tr('تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.'));
        return;
      }
      if (f.id === 'renewal-form') {
        state.subscription = await save('renewal-request', {
          version: Number(f.dataset.version),
          ...selectedPlan(f),
        });
        document.getElementById('dialog')?.close();
        draw();
        saved(tr('أُرسل طلب التجديد إلى مدير النظام.'));
        return;
      }
      if (f.id.startsWith('acc-') && finance() && page === 'accounts') {
        const [path, body] = (extensionFor(f.id)?.payload ?? accountingPayload)(f, raw);
        if (path === 'accounting/budget') body.month = month;
        const result = await save(path, body);
        f.closest('dialog').close();
        if (raw.date && raw.date.slice(0, 7) > month) month = raw.date.slice(0, 7);
        await refresh();
        if (path === 'accounting/tax-send' && !['reported','cleared'].includes(result.status))
          toast(result.status==='rejected' ? tr('مرفوض') : result.status==='review' ?
            tr('مستند مكرر لدى الهيئة. راجع حالة الإرسال.') : tr('الاستلام غير مؤكد'),true);
        else if (path === 'accounting/tax-send') saved(result.status==='cleared' ? tr('معتمد') : tr('تم الإبلاغ'));
        else if (path === 'accounting/tax-sign') saved(tr('موقّع بانتظار الإرسال'));
        else if (path === 'accounting/rate-sync') saved(tr('أسعار الصرف') + ' · ' + result.count +
          (result.missing.length ? ' · '+tr('غير متاح')+' '+result.missing.join('، ') : ''));
        else if (path === 'accounting/bank-auto' || (path === 'accounting/bank-sync' && result.matched != null))
          saved(tr('الحركات المطابقة')+' · '+result.matched+' · '+tr('قيد المطابقة')+' · '+result.remaining);
        else if (path === 'accounting/bank-sync') saved(tr('الحركات') + ' · ' + result.count);
        else saved(tr('تم الحفظ بنجاح'));
        return;
      }
      if (f.id === 'event-form' || f.id === 'linked-asset-form') {
        const t = f.dataset.type;
        stockUnits.prepare(f, raw);
        if (t === 'asset' || t === 'open_asset' || t === 'asset_edit') collectAssetAllocation(f, raw);
        const r = await save('event', { event: { ...raw, type: t } });
        f.closest('dialog').close();
        if (raw.date.slice(0, 7) > month) month = raw.date.slice(0, 7);
        await refresh(f.id === 'linked-asset-form');
        saved(
          r.alreadySaved
            ? tr('هذه الحركة محفوظة سابقًا. لم تتكرر.')
            : t === 'daily'
              ? tr('تم حفظ اليومية. سجل استهلاك العلف الفعلي مستقلاً.')
              : tr('تم حفظ الحركة') + ' ' + r.ref,
        );
        return;
      }
      if (f.id === 'translation-form') {
        const [kind, key, field] = JSON.parse(f.dataset.record);
        const values = Object.fromEntries(
          translationIds
            .filter((code) => raw[code].trim() !== f.elements.namedItem(code).defaultValue.trim())
            .map((code) => [code, raw[code].trim()]),
        );
        if (!Object.keys(values).length) throw new Error(tr('عدّل النص قبل الحفظ.'));
        await save('translations', { kind, key, field, values, version: f.dataset.version });
      } else if (f.id === 'input-text-form') {
        const { kind, key } = f.dataset;
        const fields = Object.fromEntries(
          Object.entries(raw).filter(
            ([name, value]) => value.trim() !== f.elements.namedItem(name).defaultValue.trim(),
          ),
        );
        if (!Object.keys(fields).length) throw new Error(tr('عدّل النص قبل الحفظ.'));
        const result = await save('input-text', { kind, key, fields });
        const overlay = f.closest('.record-overlay');
        if (overlay) {
          overlay.close();
          // Editing a house over an unsaved asset must not replace its
          // allocation inputs. A normal refresh follows when it closes.
          const asset = root.querySelector('#linked-asset-form');
          if (asset && kind === 'barn') {
            const barn = state.barns.find((row) => row.code === key);
            barn.name = result.fields.name;
            for (const opt of asset.elements.barn.options)
              if (opt.value === key) opt.text = key + ' · ' + barn.name;
          } else await refresh(true);
          saved(tr('تم الحفظ بنجاح'));
          return;
        }
      } else if (f.id === 'conversion-form' || f.id === 'conversion-quick') {
        f.inert = true;
        const record = await save('master', {
          kind: 'unitConversion', originalCode: f.dataset.original || undefined, value: conversionDesk.value(f),
        });
        conversionDesk.saved(record);
      } else if (['category-form', 'category-quick', 'category-rename-form', 'category-inline-form'].includes(f.id)) {
        if (f.id === 'category-form' && f.dataset.original) return;
        f.inert = true;
        const category = await save('master', {
          kind: 'unitCategory', originalCode: f.dataset.original || undefined,
          value: { name: raw.name, modified: f.dataset.original ? f.dataset.modified : undefined },
        });
        categoryDesk.saved(f, category);
        if (f.id === 'category-inline-form') return;
      } else if (['unit-form', 'unit-quick', 'unit-inline-form'].includes(f.id)) {
        f.inert = true;
        const unit = await save('master', {
          kind: 'unit', originalCode: f.dataset.original || undefined, value: unitDesk.value(f),
        });
        unitDesk.saved(f, unit);
        if (f.id === 'unit-inline-form') return;
      } else if (['group-form', 'group-quick', 'group-inline-form', 'group-parent-form'].includes(f.id)) {
        f.inert = true;
        const group = await save('master', {
          kind: 'itemGroup', originalCode: f.dataset.original || undefined, value: groupDesk.value(f),
        });
        groupDesk.saved(f, group);
        if (f.id === 'group-inline-form' || f.id === 'group-parent-form') return;
      } else if (f.id === 'linked-master-form') {
        f.inert = true;
        const kind = f.dataset.kind;
        const result = await save('master', { kind, value: kind === 'item' ? itemDesk.value(f) : raw });
        linkedMasters.saved(f, result);
        return;
      } else if (f.dataset.kind === 'item') {
        f.inert = true;
        const item = await save('master', {
          kind: 'item', originalCode: f.dataset.original || undefined, value: itemDesk.value(f),
        });
        itemDesk.saved(f, item);
      } else if (f.id === 'master-form') {
        await save('master', { kind: f.dataset.kind, value: raw });
      } else if (f.id === 'void-form') {
        await api('void', { method: 'POST', body: raw });
      } else if (f.id === 'settings-form') {
        await save('settings', raw);
        f.reset();
        if (raw.start.slice(0, 7) > month) month = raw.start.slice(0, 7);
      } else if (f.id === 'reopen-form') {
        await api('reopen', { method: 'POST', body: {
          ...raw, closedThrough: f.dataset.through, closedVersion: Number(f.dataset.version) || null,
        } });
      } else if (f.id === 'user-form') {
        if (!raw.language) delete raw.language;
        await save('users', raw);
      } else if (f.id === 'email-form') {
        const result = await save('email', raw);
        user.email = result.email;
        f.reset();
      } else if (f.id === 'password-form') {
        const r = await api('password', { method: 'POST', body: raw });
        await useAccount(r.user);
        watchLanguage();
      } else return;
      document.getElementById('dialog')?.close();
      await refresh();
      saved(tr('تم الحفظ بنجاح'));
    } catch (err) {
      if (f.id === 'login-form' && err.chooseAccount) {
        showAccountChoice(f);
        requestAnimationFrame(() => f.elements.accountType?.focus());
        return;
      }
      if (f.id === 'login-form' && err.expiredSubscription) return expiredOffer(f, err.expiredSubscription);
      if (f.id === 'expired-renewal-form' && err.status && err.status < 500) {
        expiredOffer(login);
        login.elements.password.value = '';
        login.querySelector('.form-error').textContent = err.message;
        return;
      }
      if (err.status === 409 && f.id === 'renewal-form') {
        document.getElementById('dialog')?.close();
        try {
          state.subscription = await api('subscription');
          draw();
        } catch (reloadError) {
          return toast(reloadError.message, true);
        }
        return toast(err.message, true);
      }
      if (err.status === 409 && ['item-form', 'group-form', 'unit-form', 'category-rename-form', 'conversion-form'].includes(f.id)) {
        // Keep the conflicting draft visible. Going back to the list and
        // reopening the item or group now loads the latest version.
        try {
          const view = await loadView(language);
          state.items = view.data.items;
          state.itemGroups = view.data.itemGroups;
          state.units = view.data.units;
          state.unitCategories = view.data.unitCategories;
          state.unitConversions = view.data.unitConversions;
          state.inventory = view.data.inventory;
        } catch (refreshError) {
          toast(refreshError.message, true);
        }
      }
      if (err.status === 409 && f.id === 'translation-form' && translationView) {
        // Leave the draft available for copying. Reopening after a conflict
        // should always start from the latest saved text and version.
        try {
          const latest = await api('translations');
          translationView.rows = latest.rows;
          updateTranslationResults(translationView.index);
        } catch (reloadError) {
          toast(reloadError.message, true);
        }
      }
      if (error && error.isConnected) {
        error.textContent = err.message;
        if (f.dataset.kind === 'item' || /^(group|unit|category|conversion)-/.test(f.id)) error.scrollIntoView({ block: 'center' });
      }
      else toast(err.message, true);
    } finally {
      loading = false;
      if (login) login.inert = false;
      if (f.dataset.kind === 'item' || /^(group|unit|category|conversion|linked)-/.test(f.id)) f.inert = false;
      if (button && button.isConnected) button.disabled = false;
    }
  }
  window.addEventListener('popstate', async () => {
    if (!user) {
      if (!loading) loginScreen(isLoginPath() ? loginStep(location.search) : 'login');
      return;
    }
    if (!state) return;
    const previousURL = currentURL();
    if (loading || itemDialogBusy() || !canLeave()) {
      writeURL(previousURL, true);
      return;
    }
    const account = user;
    const previous = { page, mode, month, reportTab, flockFilter, ledgerAccount, translationView, search, accountingPath };
    loading = true;
    try {
      selectRoute(farmRoute(address()));
      if (previous.mode !== mode || previous.month !== month ||
          ['settings', 'audit', 'subscription'].includes(page)) {
        const view = await loadRoute();
        if (account !== user) return;
        if (previous.mode !== mode) for (const desk of Object.values(masterDesks)) desk.reset();
        showView(view);
        farmPreference('farmMode', mode);
      } else draw();
      if (previous.translationView && page === 'settings' && !translationView && previous.mode === mode)
        previous.translationView.restore?.();
    } catch (error) {
      if (account !== user) return;
      ({ page, mode, month, reportTab, flockFilter, ledgerAccount, translationView, search, accountingPath } = previous);
      writeURL(previousURL, true);
      toast(error.message, true);
    } finally {
      loading = false;
    }
  });
  window.addEventListener('beforeunload', (event) => {
    if (masterDirty()) event.preventDefault();
  });
  window.addEventListener('storage', (e) => {
    if (e.key === 'farmTenant' && user && e.newValue && e.newValue !== user.tenant) endSession();
  });
  window.addEventListener('pagehide', () => stopLanguageUpdates?.());
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) watchLanguage();
  });
  root.addEventListener('click', action);
  root.addEventListener('keydown', itemDesk.keydown);
  root.addEventListener('cancel', (e) => {
    if (loading && e.target.querySelector('.item-quick')) e.preventDefault();
  }, true);
  root.addEventListener('change', change);
  root.addEventListener(
    'invalid',
    ({ target }) => {
      if (!target.form) return;
      const valid = target.validity;
      if (valid.badInput) target.setCustomValidity(tr('أدخل قيمة صحيحة.'));
      else if (valid.valueMissing) target.setCustomValidity(tr('هذا الحقل مطلوب.'));
      else if (valid.typeMismatch && target.type === 'email')
        target.setCustomValidity(tr('أدخل بريدًا إلكترونيًا صحيحًا.'));
      else if (valid.rangeUnderflow)
        target.setCustomValidity(tr('أدخل قيمة لا تقل عن {min}.', { min: target.min }));
      else if (valid.stepMismatch)
        target.setCustomValidity(tr('أدخل رقمًا بزيادة قدرها {step}.', { step: target.step }));
    },
    true,
  );
  root.addEventListener('input', (e) => {
    e.target.setCustomValidity?.('');
    if (e.target.id === 'acc-search') {
      let count = 0;
      for (const section of root.querySelectorAll('.acc-group')) {
        const name = section.querySelector('h2').textContent;
        const before = count;
        for (const link of section.querySelectorAll('a')) {
          link.hidden = !matchesSearch(e.target.value, name, link.textContent, link.pathname);
          if (!link.hidden) count++;
        }
        section.hidden = before === count;
      }
      root.querySelector('[data-acc-count]').textContent = count ? F(count,0) : tr('لا توجد حركات مطابقة');
      return;
    }
    if (page === 'accounts' && (e.target.form?.id.startsWith('acc-') || e.target.id === 'f-statement'))
      accountingInput(e.target, accountingContext());
    if (e.target.form?.id === 'acc-collections-advance' && e.target.name === 'partyRef') {
      const fields = e.target.form.elements;
      const bill = state.invoices.find(row => row.ref === e.target.value);
      fields.party.value = bill?.party ?? '';
      fields.party.readOnly = !!bill;
      if (bill) fields.direction.value = bill.side;
    }
    itemDesk.input(e.target);
    groupDesk.input(e.target);
    unitDesk.input(e.target);
    categoryDesk.input(e.target);
    conversionDesk.input(e.target);
    if (e.target.form?.id === 'event-form') {
      templateInput(e.target, state);
      stockUnits.input(e.target);
      settlementInput(e.target.form, accountingContext(), e.target.name);
      if (e.target.name === 'dueDate') e.target.dataset.edited = 'yes';
      if (['date','termRef'].includes(e.target.name)) suggestDueDate(e.target.form, state.accountingSettings);
    }
    if (e.target.form?.elements.allocationScope &&
        (e.target.closest('.asset-distribution') || ['allocationScope', 'category', 'amount'].includes(e.target.name))) {
      const form = e.target.form;
      if (!form.querySelector('button[type=submit]').disabled) form.querySelector('.form-error').textContent = '';
      updateAssetForm(form);
    }
    if (e.target.form?.id === 'login-form' && ['username', 'password'].includes(e.target.name))
      e.target.form.elements.accountType?.closest('.field').remove();
    if (e.target.form?.expiredSubscription) expiredOffer(e.target.form);
    if (e.target.name === 'code' && e.target.form?.id === 'reset-password-form') {
      // Accept Arabic, Eastern Arabic and Devanagari digits without losing leading zeros.
      e.target.value = e.target.value.replace(/[٠-٩۰-۹०-९]/g, (digit) => {
        const offset = digit >= '०' ? '०' : digit >= '۰' ? '۰' : '٠';
        return digit.charCodeAt(0) - offset.charCodeAt(0);
      });
    }
    if (e.target.id === 'search') {
      search = e.target.value;
      document.getElementById('document-results').innerHTML = documentResults();
    }
    if (e.target.id === 'translation-search' && translationView) {
      translationView.query = e.target.value;
      updateTranslationResults();
    }
    if (e.target.closest('#event-form')?.dataset.type === 'daily') dailyPreview();
  });
  root.addEventListener('submit', submit);
  initial();
})();
