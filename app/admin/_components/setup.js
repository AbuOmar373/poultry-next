export function renderSetup(root, ui) {
  const { brand, t, icon, langPicker, input, username, password, errorBox, submit } = ui;
  document.title = t('setup') + ' · ' + t('brand');
  root.innerHTML = `
    <main class="adm-auth">
      <section class="adm-hero">
        ${brand()}
        <div><h1>${t('welcome')}</h1><p>${t('lead')}</p></div>
        <svg class="adm-land" viewBox="0 0 640 245" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.6" aria-hidden="true">
          <circle cx="195" cy="85" r="45" fill="#e2b56c" stroke="none"/>
          <path d="M0 96Q84 49 222 143M0 145Q190 114 640 246M122 139Q370 62 640 146M288 155Q500 100 640 165M365 176Q530 139 640 183M452 206Q558 165 640 201M0 164Q175 155 426 245M0 190Q150 178 300 245M0 217Q105 210 191 245"/>
          <path fill="#173e32" d="M328 114V60l50-20 159 25v51L393 128ZM328 60l-12 27 62-23 34 28-19-20-15-32M317 87l11-4v31l65 14V77l-15-13ZM350 119V93l25 4v26m-25-30 25 30m-25-4 25-22M393 77l155 13-11-25M437 111V94l29 3v12ZM481 108V97l28 2v7Z"/>
        </svg>
      </section>
      <section class="adm-auth-area">
        <div class="adm-auth-form">
          <div class="adm-row"><span class="adm-secure">${icon('lock')}${t('admin')}</span>${langPicker()}</div>
          <h2>${t('setup')}</h2>
          <p>${t('setupHelp', { file: '<bdi class="mono">.admin-setup.txt</bdi>', command: '<bdi class="mono">pnpm admin:setup</bdi>' })}</p>
          <form id="admin-setup">
            ${input('code', 'code', 'type="password" dir="ltr" autocomplete="one-time-code"')}
            ${username(true)}
            ${password('adminPassword')}
            ${errorBox}${submit('setup')}
          </form>
          <a href="/login" class="adm-back">${icon('farm')}${t('back')}</a>
        </div>
      </section>
    </main>`;
}
