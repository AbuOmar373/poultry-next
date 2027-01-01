import { dimensionPairs, dimensionTypes, lineScope, projectTypes } from '../public/accounting-dimensions.js';
import { paymentDueDate } from '../public/stock-payment-terms.js';

// Dated definitions keep old vouchers reproducible. References use document
// IDs, never the translated label visible in the current user's language.
export const types = {
  cost_center:'مركز تكلفة', finance_book:'دفتر مالي', payment_mode:'طريقة دفع',
  payment_term:'شرط سداد', tax_template:'قالب ضريبة', journal_template:'قالب قيد',
  statement_template:'قالب قائمة مالية', dunning_type:'نوع مطالبة',
};

const discountFields = ['discountType','discount','discountBasis','discountValidity'];
const paymentBases = ['invoice','month-end','months'];

function earlyPayment(row,basis,offset,scale,fail) {
  if (!discountFields.some(key=>row[key] !== undefined)) return {};
  const {discountType='percentage',discountBasis='invoice'} = row;
  if (!['percentage','amount'].includes(discountType) || !paymentBases.includes(discountBasis))
    fail('تعريف غير صالح');
  // Fixed discounts are in invoice currency. Preserve three-decimal terms
  // even in a two-decimal book, since the future invoice currency can differ.
  const discount = discountType === 'percentage'
    ? (scale(row.discount,2,'نسبة الخصم',false,9999)/100).toFixed(2)
    : String(scale(row.discount,3,'قيمة الخصم',false)/1000);
  const discountValidity = discountBasis === 'months'
    ? scale(row.discountValidity,0,'مهلة الخصم بالأشهر',true,120)
    : scale(row.discountValidity,0,'مهلة الخصم بالأيام',true,3650);
  if (basis === discountBasis && discountValidity > offset) fail('لا يمكن أن تنتهي مهلة الخصم بعد استحقاق القسط.');
  return {discountType,discount,discountBasis,discountValidity};
}

export function normalize(e, raw, { fail, txt, code, scale, money, journalLines }) {
  e.name = txt(raw.name, 'الاسم');
  if (e.type === 'payment_mode') {
    if (raw.modeType != null) {
      if (!['cash','bank','general'].includes(raw.modeType)) fail('تعريف غير صالح');
      e.modeType = raw.modeType;
    }
    if (raw.isCheque !== undefined) {
      if (typeof raw.isCheque !== 'boolean' || e.modeType !== 'bank') fail('تعريف غير صالح');
      e.isCheque = raw.isCheque;
    }
    if (raw.defaultAccount) e.defaultAccount = txt(raw.defaultAccount, 'الحساب', 12);
  }
  if (e.type === 'cost_center') {
    if (raw.isGroup !== undefined && typeof raw.isGroup !== 'boolean') fail('تعريف غير صالح');
    if (raw.disabled !== undefined && typeof raw.disabled !== 'boolean') fail('تعريف غير صالح');
    if (raw.isGroup) e.isGroup = true;
    if (raw.disabled) e.disabled = true;
    if (raw.centerNumber !== undefined) {
      if (typeof raw.centerNumber !== 'string' || /[\u0000-\u001f\u007f]/u.test(raw.centerNumber) ||
          raw.centerNumber.trim().length > 50) fail('تعريف غير صالح');
      if (raw.centerNumber.trim()) e.centerNumber = raw.centerNumber.trim();
    }
    if (raw.parentCenter !== undefined && raw.parentCenter !== '') {
      e.parentCenter = txt(raw.parentCenter, 'المرجع', 80);
      if (e.parentCenter === e.ref) fail('اختر مجموعة مراكز تكلفة سابقة للمركز الفرعي.');
    }
  }
  if (e.type === 'journal_template') e.lines = journalLines(raw.lines, e.ref);
  if (e.type === 'payment_term') {
    if (raw.basis !== undefined && raw.basis !== 'invoice') {
      if (!['month-end','months'].includes(raw.basis)) fail('تعريف غير صالح');
      e.basis = raw.basis;
    }
    const days = (value,basis=e.basis) => basis === 'months' ? scale(value, 0, 'مهلة السداد بالأشهر', true, 120)
      : scale(value, 0, 'مهلة السداد بالأيام', true, 3650);
    if (raw.installments === undefined) {
      e.days = days(raw.days);
      Object.assign(e,earlyPayment(raw,e.basis ?? 'invoice',e.days,scale,fail));
    }
    else {
      const invalid = () => fail('أدخل من قسطين إلى 12 قسطًا بمهل متزايدة ومجموع نسب يساوي 100%.');
      if (!Array.isArray(raw.installments) || raw.installments.length < 2 || raw.installments.length > 12 ||
        discountFields.some(key=>raw[key] !== undefined)) invalid();
      let total = 0;
      const previous = new Map();
      e.installments = raw.installments.map(row => {
        if (!row || typeof row !== 'object' || Array.isArray(row) ||
            Object.keys(row).some(key => !['days', 'percent', 'basis', ...discountFields].includes(key))) invalid();
        const basis = row.basis === undefined ? e.basis ?? 'invoice' : row.basis;
        if (!paymentBases.includes(basis)) invalid();
        const due = days(row.days,basis);
        const share = scale(row.percent, 2, 'النسبة', false, 10000);
        if (due <= (previous.get(basis) ?? -1)) invalid();
        previous.set(basis,due);
        total += share;
        return { days: due, percent: (share / 100).toFixed(2), ...(basis !== (e.basis ?? 'invoice') && {basis}),
          ...earlyPayment(row,basis,due,scale,fail) };
      });
      const last = e.installments.at(-1);
      if (total !== 10000 || (raw.days !== undefined && days(raw.days,last.basis) !== last.days)) invalid();
      // Preserve the legacy offset for replay. Mixed templates calculate the
      // final deadline from the actual document date.
      e.days = last.days;
    }
  }
  if (e.type === 'tax_template') {
    if (!['purchase','sale','pay'].includes(raw.appliesTo)) fail('تعريف غير صالح');
    e.appliesTo = raw.appliesTo;
    e.percent = scale(raw.percent,2,'نسبة الضريبة',true,e.appliesTo === 'pay' ? 9999 : 10000);
    // Store a canonical decimal string so a replay never rescales basis points.
    e.percent = (e.percent / 100).toFixed(2);
    if (raw.journalThreshold!=null && raw.journalThreshold!=='') {
      if (e.appliesTo!=='pay') fail('تعريف غير صالح');
      if (money(raw.journalThreshold)) e.journalThreshold = String(raw.journalThreshold);
    }
  }
  if (e.type === 'statement_template') {
    const {accounts=[],categories=[]}=raw;
    if (!Array.isArray(accounts) || !Array.isArray(categories) || !(accounts.length || categories.length) ||
      accounts.length > 500 || categories.length > 500 ||
      accounts.some(a => typeof a !== 'string' || a.length > 12) ||
      categories.some(c => typeof c !== 'string' || code(c) !== c) ||
      new Set(accounts).size !== accounts.length || new Set(categories).size !== categories.length)
      fail('راجع حسابات القائمة المالية.');
    e.accounts = accounts.slice();
    if (categories.length) e.categories = categories.slice();
  }
}

const fields = {
  center: ['cost_center','sale','purchase','expense','journal','asset','asset_add','flock','dispose','pay','receive','advance'],
  book: ['finance_book','journal','sale','purchase','pay','receive','advance'],
  paymentMode: ['payment_mode','pay','receive','advance','journal'],
  termRef: ['payment_term','purchase','sale'],
  taxTemplate: ['tax_template','purchase','sale','pay'],
  journalTemplate: ['journal_template','journal'],
  noticeType: ['dunning_type','dunning'],
};

function projectName(value,txt,fail) {
  if (value === undefined || value === '') return '';
  const name = txt(value, 'المشروع', 160);
  if (/[\u0000-\u001f]/u.test(name)) fail('تعريف غير صالح');
  return name;
}

export function lineDimensions(line, txt, fail) {
  const pairs = dimensionPairs(line.dimensions);
  if (!pairs) fail('تعريف غير صالح');
  const book = line.book === undefined || line.book === '' ? '' : txt(line.book, 'المرجع', 80);
  const center = line.center === undefined || line.center === '' ? '' : txt(line.center, 'المرجع', 80);
  const project = projectName(line.project,txt,fail);
  return { ...(center && { center }), ...(book && { book }), ...(project && { project }),
    ...(pairs.length && { dimensions:Object.fromEntries(pairs) }) };
}

export function dimensions(e, raw, txt, fail) {
  const project = projectName(raw.project,txt,fail);
  if (project) {
    if (!projectTypes.has(e.type)) fail('تعريف غير صالح');
    e.project = project;
  }
  if (raw.dimensions !== undefined) {
    const pairs = dimensionPairs(raw.dimensions);
    if (!pairs || !dimensionTypes.has(e.type)) fail('تعريف غير صالح');
    if (pairs.length) e.dimensions = Object.fromEntries(pairs);
  }
  for (const [key, [, ...use]] of Object.entries(fields))
    if (use.includes(e.type) && raw[key] !== undefined && raw[key] !== '') e[key] = txt(raw[key], 'المرجع', 80);
}

export function create({ postable, balances, fail, scale, cashAccounts, accounts }) {
  const definitions = new Map();
  const tags = new Map();
  const invoiceTags = new Map();
  function apply(e) {
    if (e.type === 'payment_mode' && e.defaultAccount && !cashAccounts.has(e.defaultAccount))
      fail('اختر حسابًا نقديًا.');
    if (e.type === 'journal_template' && e.lines.some(row => !postable.has(row.account))) fail('تعريف غير صالح');
    if (e.type === 'statement_template' && e.accounts.some(a => !Object.hasOwn(balances,a))) fail('راجع حسابات القائمة المالية.');
    definitions.set(e.ref,e);
    return { value:0, detail:e.name };
  }
  function validate(e) {
    if (e.type === 'journal' && e.transfer) {
      const [from,to,fee] = e.lines;
      if (e.lines.length > 3 || from.account === to.account || !cashAccounts.has(from.account) ||
          !cashAccounts.has(to.account) || (fee && (accounts[fee.account]?.[1] !== 'expense' ||
          !Number(fee.debit) || !Number(from.credit) || !Number(to.debit))))
        fail('اختر حسابين نقديين مختلفين للتحويل الداخلي.');
    }
    if (e.lines && ['sale','purchase','journal','journal_template'].includes(e.type)) {
      const seen = new Set();
      for (const [index,line] of e.lines.entries()) {
        if (line.taxTemplate && !(e.postedSalesTax ?? e.postedPurchaseTax)?.some(t=>t.code===line.taxTemplate)) {
          const template = definitions.get(line.taxTemplate);
          if (template?.type!=='tax_template') fail('التعريف غير متاح بتاريخ المستند.');
          if (template.appliesTo!==e.type || scale(line.taxRate,2,'نسبة الضريبة') !== scale(template.percent,2,'نسبة الضريبة'))
            fail('النسبة لا تطابق القالب المحدد.');
        }
        if (line.book && definitions.get(line.book)?.type !== 'finance_book')
          fail('التعريف غير متاح بتاريخ المستند.');
        if (line.center) {
          const center = definitions.get(line.center);
          if (center?.type !== 'cost_center') fail('التعريف غير متاح بتاريخ المستند.');
          if (center.isGroup) fail('اختر مركز تكلفة فرعيًا للترحيل.');
        }
        // Cash lines are cleared individually. Only replay knows all custom cash accounts.
        if (line.account && !cashAccounts.has(line.account)) {
          const scope = lineScope(e, line);
          // Each protected write-off leg closes a different invoice.
          const key = JSON.stringify([line.account, scope.book, scope.center, scope.project, dimensionPairs(scope.dimensions),
            e.postedWriteOff?.refs?.[index]]);
          if (seen.has(key)) fail('لا يمكن تكرار الحساب في القيد نفسه.');
          seen.add(key);
        }
      }
    }
    for (const [key,[type]] of Object.entries(fields)) {
      if (!e[key]) continue;
      if (key==='taxTemplate' && (e.postedSalesTax ?? e.postedPurchaseTax)?.some(t=>t.code===e[key])) continue;
      const row = definitions.get(e[key]);
      if (!row || row.type !== type) fail('التعريف غير متاح بتاريخ المستند.');
      if (key === 'center' && row.isGroup) fail('اختر مركز تكلفة فرعيًا للترحيل.');
      if (key === 'termRef' && (!e.dueDate || e.dueDate !== paymentDueDate(row,e.billDate ?? e.date)))
        fail('تاريخ الاستحقاق لا يطابق شرط السداد.');
      if (key === 'taxTemplate' && (row.appliesTo !== e.type ||
        scale(e.type === 'pay' ? e.withholdingRate : e.taxRate,2,'نسبة الضريبة') !== scale(row.percent,2,'نسبة الضريبة')))
        fail('النسبة لا تطابق القالب المحدد.');
    }
    const inherited = e.type === 'reverse_journal' ? e.journalRef :
      ['return_item','debit_note','credit_note'].includes(e.type) ? e.invoice : null;
    const values = inherited ? invoiceTags.get(inherited)?.[e.lineNo - 1] ?? tags.get(inherited) : {
      ...(e.center ? { center:e.center } : {}), ...(e.book ? { book:e.book } : {}),
      ...(e.project ? { project:e.project } : {}),
      ...(e.centerAllocation ? { centerAllocation:e.centerAllocation } : {}),
      ...(e.dimensions ? { dimensions:e.dimensions } : {}),
    };
    if (['sale','purchase'].includes(e.type) && e.lines?.some(line => line.book || line.center || line.project || line.dimensions))
      invoiceTags.set(e.ref, e.lines.map(line => lineScope(values,line)));
    if (values && (values.center || values.book || values.project || values.dimensions)) tags.set(e.ref,values);
    return values;
  }
  function result() {
    // A move can place a center under a group created later on the same
    // day. Validate the complete dated tree without depending on row order.
    const checked = new Set();
    for (const row of definitions.values()) {
      if (row.type !== 'cost_center' || !row.parentCenter || checked.has(row.ref)) continue;
      const path = new Set();
      let child = row;
      while (child.parentCenter && !checked.has(child.ref)) {
        const parent = definitions.get(child.parentCenter);
        if (path.has(child.ref) || parent?.type !== 'cost_center' || !parent.isGroup || parent.date > child.date)
          fail('اختر مجموعة مراكز تكلفة سابقة للمركز الفرعي.');
        path.add(child.ref);
        child = parent;
      }
      for (const ref of path) checked.add(ref);
    }
    return [...definitions.values()];
  }
  return { apply, validate, definition:ref=>definitions.get(ref), result };
}
