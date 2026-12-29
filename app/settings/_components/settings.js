export function createSettings(ui) {
  const { model, root } = ui;
  const { languages, tr, languageOptions, originLabel, translationHint, entryLanguage } = ui.i18n;
  const { E, I } = ui.format;
  const { owner, finance } = ui.permissions;
  const { switchLanguage } = ui.localeSync;
  const { toast, header, btn, panel, list, refText, empty, eventBtn, table, pill, download } = ui.widgets;
  const { translationsPage } = ui.translations;
  const { field, dialog, formHTML, tf, sf } = ui.fields;
  const { editTextButton } = ui.recordDialogs;
  const { emailPurpose, emailField } = ui.login;
  const { refresh } = ui.workspace;

  function syncUserLanguageRows(listing) {
    // Keep the table, focus and unsaved forms in place. Setting the select
    // value directly does not trigger the administrator's change handler.
    const saved = new Map(listing.map((row) => [row.username, row.language]));
    const controls = new Map(
      [...root.querySelectorAll('select[data-user-language]')].map((el) => [el.dataset.userLanguage, el]),
    );
    for (const account of model.users) {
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
    const account = model.users.find((row) => row.username === select.dataset.userLanguage);
    if (!account || !owner()) return;
    if (model.loading) {
      select.value = account.language ?? '';
      return;
    }
    if (account.username === model.user.username) return switchLanguage(select);
    select.disabled = true;
    model.refreshing++;
    try {
      const saved = await ui.preferences.setUserLanguage(account.username, select.value);

      account.language = saved.language;
      select.querySelector('option[value=""]')?.remove();
      toast(tr('تم حفظ اللغة المفضلة للمستخدم {name}', { name: account.username }));
    } catch (err) {
      select.value = account.language ?? '';
      throw err;
    } finally {
      model.refreshing--;
      select.disabled = false;
    }
  }
  function settings() {
    if (model.translationView && finance()) return translationsPage();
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
          ? `<form id="settings-form" class="form-grid">${field({ name: 'name', label: tr('اسم المزرعة') + ' · ' + languages[model.language], value: model.state.name, help: [originLabel(model.state.nameOrigin), model.state.nameOrigin ? translationHint() : tr('تُترجم النصوص تلقائيًا إلى اللغتين الأخريين عند الحفظ.')].filter(Boolean).join(' · ') })}${field({ name: 'start', label: tr('تاريخ بداية التسجيل'), type: 'date', value: model.state.start })}<div class="field full"><div class="actions"><button type="submit" class="btn primary">${tr('حفظ الإعدادات')}</button></div><div class="form-error"></div></div></form>`
          : list([
              [tr('اسم المزرعة'), E(model.state.name)],
              [tr('بداية التسجيل'), refText(model.state.start)],
            ]),
      );
      const defs = [
        ['barn', tr('الحظائر'), model.state.barns],
        ['item', tr('الأصناف'), model.state.items],
        ['location', tr('المستودعات والصوامع'), model.state.locations],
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
          model.users.map((u) => [
            refText(u.username),
            `<div class="actions"><bdi>${E(u.name)}</bdi>${editTextButton('user', u.username)}</div>`,
            E(model.ROLE[u.role]),
            userLanguagePicker(u),
            pill(u.active ? tr('نشط') : tr('معطل'), u.active ? 'closed' : 'neutral'),
            u.username !== model.user.username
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
      model.user.name + ' · ' + model.ROLE[model.user.role],
      `<div id="account-email">
        <div><strong>${tr('البريد الإلكتروني')}</strong>
          <p>${model.user.email ? `<bdi dir="ltr">${E(model.user.email)}</bdi>` : emailPurpose()}</p></div>
        ${btn(model.user.email ? tr('تعديل البريد الإلكتروني') : tr('إضافة بريد إلكتروني'), 'email', '', 'small', 'mail')}
      </div>
      <div class="actions">${btn(tr('تغيير كلمة المرور'), 'password', '', '', 'user')}${owner() ? btn(tr('تصدير بيانات هذه المزرعة JSON'), 'backup', '', '', 'download') : ''}${btn(tr('تسجيل الخروج'), 'logout', '', '', 'logout')}</div><div class="callout">${owner() ? tr('يشمل التصدير سجلات المزرعة في وضع العمل الحالي. احتفظ بالملف في مكان آمن.') : tr('تُطبق الصلاحيات عند الخادم، وليس فقط بإخفاء الشاشات.')}</div>`,
      `<span class="caption">${tr('رمز المزرعة')} · <bdi class="tenant-name" dir="ltr">${E(model.user.tenant)}</bdi></span>`,
    );
    return body;
  }
  const userDialogs = {
    email: () => {
      dialog(
        model.user.email ? tr('تعديل البريد الإلكتروني') : tr('إضافة بريد إلكتروني'),
        emailPurpose(),
        formHTML('email-form', [
          { ...emailField(), value: model.user.email ?? '' },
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
          sf('role', tr('الصلاحية'), Object.entries(model.ROLE), 'worker'),
          {
            ...sf('language', tr('اللغة المفضلة'), Object.entries(languages), '', false),
            emptyLabel: tr('يختارها المستخدم عند أول دخول'),
            full: true,
          },
        ]),
      );
    },
  };
  async function toggleUser(v, b) {
    const [username, active] = v.split('|');
    const message = active === 'yes'
      ? tr('تفعيل حساب {name}؟', { name: username })
      : tr('تعطيل حساب {name}؟', { name: username });
    if (!(await ui.fields.confirmAction(message))) return;
    model.loading = true;
    try {
      await ui.preferences.setUserStatus(username, active === 'yes');
      await refresh();
      toast(tr('تم تحديث الحساب'));
    } finally {
      model.loading = false;
    }
  }

  async function backup(b) {
    model.loading = true;
    try {
      const data = await ui.preferences.backup();
      download(
        'bayyad-' + model.user.tenant + '-' + model.mode + '-data.json',
        JSON.stringify(data, null, 2),
        'application/json',
      );
      toast(tr('تم إعداد تصدير البيانات'));
    } finally {
      model.loading = false;
    }
  }

  return { syncUserLanguageRows, render: settings, userDialogs, toggleUser, backup, changeUserLanguage };
}
