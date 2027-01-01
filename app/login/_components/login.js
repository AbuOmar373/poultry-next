import { adminReturnURL } from '../../../public/admin-routes.js';

export function createLogin(ui) {
  const { model, root } = ui;
  const { tr, languagePicker } = ui.i18n;
  const { field } = ui.fields;
  const { btn, toast } = ui.widgets;
  const { writeURL, loginURL, requestedURL } = ui.routing;
  const { I } = ui.format;
  const { enterFarm } = ui.session;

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
    if (ui.signal.aborted) return;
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
    ui.render({ kind: 'login-screen', html: `
      <section class="login-art">
        <div class="brandmark">${I('egg')}</div>
        <h1>${tr('بيّاض')}<span>${tr('إدارة وتكاليف المزرعة')}</span></h1>
        <p>${tr('سجّل كل حركة مرة واحدة، واعرف تكلفة البيضة والطبق، من التربية إلى الإنتاج والمبيعات.')}</p>
      </section>
      <section class="login-form">
        <div class="login-card">
          <div class="login-heading"><h2>${title}</h2>${languagePicker()}</div>
          ${register ? `<div class="trial-offer callout"><strong>${description}</strong><p>${ui.plans.trialPolicy()}</p></div>` : description ? `<p>${description}</p>` : ''}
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
    ` });
    const form = root.querySelector('.login-card form');
    if (recovering) form.elements.email.value = email;
    if (reset) resendCountdown(form, resendAt);
    if (step === 'login' && email) form.elements.username.value = email;
  }

  async function selectLoginStep(a) {
    const form = root.querySelector('.login-card form');
    const address = form?.elements.email?.value || form?.elements.username?.value || '';
    loginScreen(a, address.includes('@') ? address : '', 0, true);
    root.querySelector('.login-card form input').focus();
  }

  async function resendCode(b) {
    const form = b.form;
    const error = form.querySelector('.form-error');
    if (b.disabled) return;
    model.loading = b.disabled = true;
    error.textContent = '';
    try {
      await ui.auth.forgotPassword(form.elements.email.value);
      form.elements.code.value = '';
      form.elements.code.focus();
      resendCountdown(form, Date.now() + 60000);
      toast(tr('إذا كان البريد مرتبطًا بحسابك فسيصلك رمز صالح لمدة 10 دقائق.'));
    } catch (err) {
      b.disabled = false;
      error.textContent = err.message;
    } finally {
      model.loading = false;
    }
  }
  async function submitLogin(f, save, saved) {
    const register = f.dataset.step === 'register';
    if (f.expiredSubscription) ui.plans.expiredOffer(f);
    const authenticate = register ? ui.auth.register : ui.auth.login;
    const r = await authenticate(save, loginCredentials(f));
    f.elements.password.value = '';
    if (r.admin) return window.location.replace(adminReturnURL(requestedURL()) || '/admin');
    await enterFarm(r.user);
    if (model.user && r.translationStatus) saved(tr('تم الحفظ بنجاح'));
  }
  async function submitRecovery(raw) {
    const email = raw.email.trim();
    await ui.auth.forgotPassword(email);
    loginScreen('reset-password', email, Date.now() + 60000);
    document.getElementById('f-code').focus();
  }
  async function submitReset(raw, save) {
    const { email, code, password, confirm } = raw;
    if (!/^[0-9]{8}$/.test(code)) throw new Error(tr('أدخل رمز الاستعادة المكوّن من 8 أرقام.'));
    if (password !== confirm) throw new Error(tr('كلمتا المرور غير متطابقتين.'));
    await ui.auth.resetPassword(save, email, code, password);
    loginScreen('login', email);
    document.getElementById('f-password').focus();
    toast(tr('تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.'));
  }

  return {
    loginScreen, showAccountChoice, emailPurpose, emailField, loginCredentials, selectLoginStep,
    resendCode, submitLogin, submitRecovery, submitReset,
  };
}
