import { chart, code, fail, txt } from './engine.mjs';

const kind = 'account-category';
const groups = ['', 'asset', 'liability', 'equity', 'income', 'expense'];
const categories = data => (data.professional ?? []).filter(row => row.kind === kind && !row.deleted);
const key = value => value.normalize('NFKC').trim().toLowerCase().replace(/\s+/gu, ' ');
const invalid = () => fail('تعريف غير صالح');
const duplicate = () => fail('اسم تصنيف الحساب أو رمزه مستخدم بالفعل.');
const invalidAccounts = () => fail('راجع حسابات التصنيف ونوعها.');
const references = row => [row.code, ...(row.aliases ?? [])];

function only(values, fields) {
  if (!values || typeof values !== 'object' || Array.isArray(values) ||
      Object.keys(values).some(field => !fields.includes(field))) invalid();
}

function categoryName(value) {
  const name = txt(value, 'الاسم');
  if (/[\p{Cc}\p{Cf}\uFFFD]/u.test(name)) invalid();
  return name;
}

function categoryDescription(value) {
  const description = txt(value, 'الوصف', 2000, true);
  if (/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u.test(description)) invalid();
  return description;
}

// Display names can contain spaces and punctuation. The separate key is
// suitable for filters and never changes on an edit or a chart assignment.
function availableCode(name, taken) {
  const base = name.normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}-]*/gu)?.join('_') || 'category';
  for (let n=1; ; n++) {
    const suffix = n === 1 ? '' : '_' + n;
    const id = base.slice(0, 50 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
    if (!taken.has(key(id))) return code(id);
  }
}

export function categoryCode(name, data) {
  return availableCode(categoryName(name),new Set(categories(data).flatMap(references).map(key)));
}

function guardTemplate(data, row, includeVoided) {
  const ids = new Set(references(row));
  if (data.events?.some(e => e.type === 'statement_template' && (includeVoided || !e.voided) &&
      e.categories?.some(id => ids.has(id))))
    fail('التصنيف مرتبط بقالب قائمة مالية.');
}

export function normalizeCategory(id, values, data) {
  only(values, ['name','group','accounts','description','disabled']);
  const rows = categories(data);
  const old = rows.find(row => row.code === id);
  const { group = old?.group ?? '', accounts = old?.accounts ?? [], disabled = old?.disabled ?? false } = values;
  const name = categoryName(values.name === undefined ? old?.name : values.name);
  const description = categoryDescription(values.description === undefined ? old?.description : values.description);
  if (typeof disabled !== 'boolean') invalid();
  if (rows.some(row => row !== old && ((!old && references(row).some(ref => key(ref) === key(id))) ||
      (old?.name !== name && key(row.name) === key(name))))) duplicate();
  if (old && disabled && !old.disabled) guardTemplate(data,old,false);
  if (!groups.includes(group) || !Array.isArray(accounts) || accounts.length > 500 ||
      new Set(accounts).size !== accounts.length) invalidAccounts();
  if (accounts.length) {
    const allowed = new Set(chart(data.customAccounts).filter(a => !a.isGroup && (!group || a.group === group)).map(a => a.code));
    if (accounts.some(account => !allowed.has(account))) invalidAccounts();
    const selected = new Set(accounts);
    if (!disabled && rows.some(row => row !== old && !row.disabled && row.accounts.some(a => selected.has(a))))
      fail('أحد الحسابات مرتبط بتصنيف نشط آخر.');
  }
  const result = { name, group, accounts:accounts.slice(), description, disabled };
  if (old?.createdAt) result.createdAt = old.createdAt;
  if (old?.aliases) result.aliases = old.aliases;
  // Cash-flow templates may have matched the original name before the
  // category acquired a user-defined label.
  if (old && (old.previousNames || old.name !== name))
    result.previousNames = [...new Set([old.name, ...(old.previousNames ?? [])])].filter(n => n !== name);
  return result;
}

export function categoryCommand(values, previous, data) {
  if (!previous || previous.deleted) invalid();
  const {code:id, version} = previous;
  const record = {kind, code:id, version:version+1};
  if (values.action === 'toggle') {
    only(values, ['action','disabled']);
    if (typeof values.disabled !== 'boolean') invalid();
    if (values.disabled === previous.disabled) return null;
    return {record:{...record, ...normalizeCategory(id,{disabled:values.disabled},data)}};
  }
  if (values.action === 'delete') {
    only(values, ['action']);
    if (previous.accounts.length) fail('لا يمكن حذف تصنيف مرتبط بحسابات.');
    guardTemplate(data,previous,true);
    return {record:{...record,deleted:true}};
  }
  if (values.action !== 'merge') invalid();
  only(values, ['action','target','targetVersion']);
  if (code(values.target) !== values.target || !Number.isSafeInteger(values.targetVersion) || values.targetVersion < 1) invalid();
  const target = categories(data).find(row => row.code === values.target);
  if (!target || target.version !== values.targetVersion) return null;
  if (target === previous || target.disabled || target.group && previous.group && target.group !== previous.group)
    fail('اختر تصنيفًا نشطًا متوافقًا للدمج.');
  const accounts = [...new Set([...target.accounts, ...previous.accounts])];
  const view = {...data, professional:data.professional.filter(row => row !== previous)};
  const changed = normalizeCategory(target.code,{accounts},view);
  // Statement templates are posted events. Resolve former keys through
  // the surviving category rather than rewriting historical vouchers.
  changed.aliases = [...new Set([...(target.aliases ?? []), ...references(previous)])];
  changed.previousNames = [...new Set([...(target.previousNames ?? []), previous.name, ...(previous.previousNames ?? [])])];
  return {
    record:{...record, deleted:true, mergedInto:target.code},
    related:[{...changed, kind, code:target.code, version:target.version+1}],
  };
}

export function importCategories(body,data) {
  const {values, version} = body;
  only(values,['action','rows']);
  if (body.code !== 'import' || version !== 0 || !Array.isArray(values.rows) || !values.rows.length || values.rows.length > 500)
    fail('راجع ملف تصنيفات الحسابات. يُسمح باستيراد 500 صف في المرة الواحدة.');
  const existing = categories(data);
  const names = new Set(existing.map(row => key(row.name)));
  const taken = new Set(existing.flatMap(references).map(key));
  const added = [];
  for (const row of values.rows) {
    only(row,['account_category_name','root_type','description']);
    if (row.account_category_name == null || typeof row.account_category_name === 'string' && !row.account_category_name.trim()) continue;
    const name = categoryName(row.account_category_name);
    if (names.has(key(name))) continue;
    if (row.root_type != null && typeof row.root_type !== 'string') invalidAccounts();
    const group = (row.root_type ?? '').trim().toLowerCase();
    if (!groups.includes(group)) invalidAccounts();
    const id = availableCode(name,taken);
    const description = categoryDescription(row.description);
    names.add(key(name));
    taken.add(key(id));
    added.push({kind,code:id,name,group,description,accounts:[],disabled:false,version:1});
  }
  const imported = added.length, skipped = values.rows.length - imported;
  if (!imported) return {unchanged:true,imported,skipped};
  return {record:added[0],related:added.slice(1),imported,skipped};
}
