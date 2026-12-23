// Dated definitions keep old vouchers reproducible. References use document
// IDs, never the translated label visible in the current user's language.
export const types = {
  cost_center:'مركز تكلفة', finance_book:'دفتر مالي', payment_mode:'طريقة دفع',
  payment_term:'شرط سداد', tax_template:'قالب ضريبة', journal_template:'قالب قيد',
  statement_template:'قالب قائمة مالية', dunning_type:'نوع مطالبة',
};

export function normalize(e, raw, { fail, txt, scale, journalLines }) {
  e.name = txt(raw.name, 'الاسم');
  if (e.type === 'journal_template') e.lines = journalLines(raw.lines, e.ref);
  if (e.type === 'payment_term') e.days = scale(raw.days,0,'مهلة السداد بالأيام',true,3650);
  if (e.type === 'tax_template') {
    if (!['purchase','sale','pay'].includes(raw.appliesTo)) fail('تعريف غير صالح');
    e.appliesTo = raw.appliesTo;
    e.percent = scale(raw.percent,2,'نسبة الضريبة',true,e.appliesTo === 'pay' ? 9999 : 10000);
    // Store a canonical decimal string so a replay never rescales basis points.
    e.percent = (e.percent / 100).toFixed(2);
  }
  if (e.type === 'statement_template') {
    if (!Array.isArray(raw.accounts) || !raw.accounts.length || raw.accounts.length > 500 ||
      raw.accounts.some(a => typeof a !== 'string' || a.length > 12) ||
      new Set(raw.accounts).size !== raw.accounts.length) fail('راجع حسابات القائمة المالية.');
    e.accounts = raw.accounts.slice();
  }
}

const fields = {
  center: ['cost_center','sale','purchase','expense','journal','asset','asset_add','flock','dispose','pay','receive'],
  book: ['finance_book','journal'],
  paymentMode: ['payment_mode','pay','receive'],
  termRef: ['payment_term','purchase','sale'],
  taxTemplate: ['tax_template','purchase','sale','pay'],
  journalTemplate: ['journal_template','journal'],
  noticeType: ['dunning_type','dunning'],
};

export function dimensions(e, raw, txt) {
  for (const [key, [, ...use]] of Object.entries(fields))
    if (use.includes(e.type) && raw[key] !== undefined && raw[key] !== '') e[key] = txt(raw[key], 'المرجع', 80);
}

export function create({ postable, balances, fail, scale, dayNo }) {
  const definitions = new Map();
  const tags = new Map();
  function apply(e) {
    if (e.type === 'journal_template' && e.lines.some(row => !postable.has(row.account))) fail('تعريف غير صالح');
    if (e.type === 'statement_template' && e.accounts.some(a => !Object.hasOwn(balances,a))) fail('راجع حسابات القائمة المالية.');
    definitions.set(e.ref,e);
    return { value:0, detail:e.name };
  }
  function validate(e) {
    for (const [key,[type]] of Object.entries(fields)) {
      if (!e[key]) continue;
      const row = definitions.get(e[key]);
      if (!row || row.type !== type) fail('التعريف غير متاح بتاريخ المستند.');
      if (key === 'termRef' && (!e.dueDate || dayNo(e.dueDate)-dayNo(e.date) !== row.days))
        fail('تاريخ الاستحقاق لا يطابق شرط السداد.');
      if (key === 'taxTemplate' && (row.appliesTo !== e.type ||
        scale(e.type === 'pay' ? e.withholdingRate : e.taxRate,2,'نسبة الضريبة') !== scale(row.percent,2,'نسبة الضريبة')))
        fail('النسبة لا تطابق القالب المحدد.');
    }
    const inherited = e.type === 'reverse_journal' ? e.journalRef :
      ['return_item','debit_note','credit_note'].includes(e.type) ? e.invoice : null;
    const values = inherited ? tags.get(inherited) : {
      ...(e.center ? { center:e.center } : {}), ...(e.book ? { book:e.book } : {}),
    };
    if (values && (values.center || values.book)) tags.set(e.ref,values);
    return values;
  }
  return { apply, validate, result: () => [...definitions.values()] };
}
