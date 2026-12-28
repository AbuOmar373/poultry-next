// A cheque documents an existing payment. Only that payment posts cash.
export const accounts = {};
export const types = {
  bank_profile: 'بيانات حساب مصرفي',
  cheque_template: 'قالب طباعة شيك',
  cheque_issue: 'تسجيل شيك صادر',
  cheque_clearance: 'مطابقة شيك بعملة أجنبية',
};

function digits(input, label, limit, txt) {
  return txt(input, label, limit).replace(/[٠-٩۰-۹]/g, d => String(d.charCodeAt(0) & 15));
}

// Positions are whole millimetres from the paper's top and left edges.
// Inputs are numeric. No template markup or executable expressions are stored.
const sizes = { date: [32, 8], payee: [85, 22], amount: [46, 8] };

export function normalize(e, raw, { fail, date, accountCode, txt, scale }) {
  if (e.type === 'cheque_clearance') {
    e.transactionRef = txt(raw.transactionRef, 'مرجع الشيك', 80);
    return;
  }
  if (e.type === 'bank_profile') {
    e.name = txt(raw.name, 'اسم البنك');
    const hasCash = raw.cashAccount != null && raw.cashAccount !== '';
    const hasWallet = raw.fxAccount != null && raw.fxAccount !== '';
    if (hasCash === hasWallet) fail('اختر حسابًا واحدًا بالعملة الأساسية أو الأجنبية.');
    if (hasWallet) e.fxAccount = txt(raw.fxAccount, 'حساب العملة', 80);
    else e.cashAccount = accountCode(raw.cashAccount);
    e.accountType = txt(raw.accountType, 'نوع الحساب المصرفي', 60, true);
    e.subtype = txt(raw.subtype, 'النوع الفرعي', 60, true);
    e.accountTail = raw.accountTail==null || raw.accountTail===''?'':digits(raw.accountTail, 'آخر أربعة أرقام', 4, txt);
    if (e.accountTail && !/^\d{4}$/.test(e.accountTail)) fail('أدخل آخر أربعة أرقام فقط من الحساب.');
    return;
  }
  if (e.type === 'cheque_template') {
    e.name = txt(raw.name, 'اسم القالب');
    e.width = scale(raw.width, 0, 'عرض الشيك', false, 200);
    e.height = scale(raw.height, 0, 'ارتفاع الشيك', false, 130);
    const frames = [];
    for (const [key, [width, height]] of Object.entries(sizes)) {
      const x = e[key + 'Left'] = scale(raw[key + 'Left'], 0, 'المسافة من اليسار', true, 200);
      const y = e[key + 'Top'] = scale(raw[key + 'Top'], 0, 'المسافة من الأعلى', true, 130);
      if (x + width > e.width || y + height > e.height || frames.some(f =>
        x < f.right && x + width > f.x && y < f.bottom && y + height > f.y))
        fail('راجع مواضع الحقول. يجب أن تتسع لها الورقة دون تداخل.');
      frames.push({ x, y, right: x + width, bottom: y + height });
    }
    return;
  }
  e.paymentRef = txt(raw.paymentRef, 'مرجع سند الصرف', 80);
  e.templateRef = txt(raw.templateRef, 'مرجع القالب', 80);
  e.chequeDate = date(raw.chequeDate, 'تاريخ الشيك');
  if (e.chequeDate < e.date) fail('لا يمكن أن يسبق تاريخ الشيك تاريخ تسجيله.');
  e.chequeNo = digits(raw.chequeNo, 'رقم الشيك', 20, txt);
  if (!/^\d+$/.test(e.chequeNo)) fail('أدخل رقم الشيك بالأرقام فقط.');
  // Preserve the reviewed beneficiary on reprints even if a party label
  // is subsequently translated or its spelling is corrected.
  e.payee = txt(raw.payee, 'المستفيد من الشيك', 60);
  if (/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(e.payee))
    fail('راجع اسم المستفيد من الشيك.');
}

// A wallet reference may itself be a numeric ledger code. Keep the namespaces
// separate even if the bank name, account suffix or cheque number is identical.
const accountKey = row => row.fxAccount ? 'fx:' + row.fxAccount : 'cash:' + row.cashAccount;

export function create({ fail, payments, invoices, sourceTypes, fxWallet, allocateBankAmount }) {
  const profiles = new Map(), templates = new Map(), cheques = new Map(), numbers = new Set();

  function face(p, profile) {
    // Use the exact posted amounts. Converting the base net back to the wallet
    // currency would lose a minor unit on some cross-currency settlements.
    const value = p.value - p.tax;
    if (!p.fxAccount) return { cashAccount:p.cashAccount, value };
    const { fxAccount, paymentCurrency, paymentPrecision, paymentAmount, paymentTax,
      paymentNet, paymentRateRef, paymentFxRate } = p;
    if (profile.currency !== paymentCurrency || profile.precision !== paymentPrecision ||
        !paymentRateRef || !paymentFxRate || ![paymentNet,paymentTax,paymentAmount,value].every(Number.isSafeInteger) || value <= 0 ||
        paymentTax < 0 || paymentNet <= 0 || paymentAmount - paymentTax !== paymentNet)
      fail('راجع عملة الشيك وصافي سند الصرف.');
    return { fxAccount, value, paymentCurrency, paymentPrecision, paymentAmount,
      paymentTax, paymentNet, paymentRateRef, paymentFxRate };
  }

  function apply(e) {
    const { ref, date, name, cashAccount, fxAccount } = e;
    if (e.type === 'bank_profile') {
      const key = accountKey(e);
      const wallet = fxAccount && fxWallet(fxAccount);
      if (fxAccount && (wallet?.ref !== fxAccount || wallet.date > date)) fail('حساب العملة غير متاح في تاريخ الحركة.');
      if (profiles.has(key)) fail('للحساب النقدي بيانات مصرفية مسجلة بالفعل.');
      const account = wallet ? { fxAccount, currency:wallet.currency, precision:wallet.precision } : { cashAccount };
      profiles.set(key, { ref, date, name, ...account, accountType: e.accountType,
        subtype: e.subtype, accountTail: e.accountTail });
      return { value: 0, detail: name + ' · ' + (wallet ? wallet.currency + ' · ' + fxAccount : cashAccount) };
    }
    if (e.type === 'cheque_template') {
      templates.set(ref, { ...e });
      return { value: 0, detail: name };
    }
    if (e.type === 'cheque_clearance') {
      const cheque = cheques.get(e.transactionRef);
      if (!cheque?.fxAccount || cheque.clearance || date < cheque.date || date < cheque.chequeDate)
        fail('الشيك غير متاح للمطابقة في هذا التاريخ.');
      // Wallet settlement already moved funds. Cash payments continue to
      // reconcile through their cash ledger, never through this event.
      if (allocateBankAmount(cheque, e, -cheque.paymentNet))
        cheque.clearance = { ref, date, transactionRef:cheque.ref, note:e.note };
      return { value:0, detail:cheque.ref + ' · ' + cheque.chequeNo };
    }
    const p = payments.get(e.paymentRef);
    if (!p || sourceTypes.get(e.paymentRef) !== 'pay' || p.cheque || p.detached || !invoices.has(p.invoice))
      fail('سند الصرف غير متاح لإصدار الشيك.');
    const key = accountKey(p);
    const profile = profiles.get(key);
    if (!profile || !templates.has(e.templateRef)) fail('راجع الحساب المصرفي وقالب الطباعة في تاريخ التسجيل.');
    // Leading zeros on printed stationery do not identify another cheque.
    const id = key + ':' + e.chequeNo.replace(/^0+(?=\d)/, '');
    if (numbers.has(id)) fail('رقم الشيك مستخدم لهذا الحساب المصرفي.');
    const account = face(p,profile);
    numbers.add(id);
    p.cheque = ref;
    cheques.set(ref,{ ref, date, paymentRef: e.paymentRef, ...account, invoice: p.invoice,
      templateRef: e.templateRef, chequeNo: e.chequeNo, chequeDate: e.chequeDate, payee: e.payee });
    return { value:account.value, detail: e.chequeNo + ' · ' + e.payee };
  }

  function result() {
    const eligible = [];
    for (const [ref, p] of payments) {
      const profile = profiles.get(accountKey(p));
      if (sourceTypes.get(ref) !== 'pay' || p.cheque || p.detached || !profile || !invoices.has(p.invoice)) continue;
      eligible.push({ ref, invoice: p.invoice, party: invoices.get(p.invoice).party, ...face(p,profile) });
    }
    return { profiles: [...profiles.values()], templates: [...templates.values()], cheques:[...cheques.values()], eligible };
  }
  return { apply, result };
}
