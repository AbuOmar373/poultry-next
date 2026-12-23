// Search only. Record identifiers, aliases and validation must keep their
// original spelling even when the search box treats two names as equivalent.
const variants = { 'ٱ': 'ا', 'ى': 'ي', 'ی': 'ي', 'ک': 'ك', 'ة': 'ه', '٫': '.', '٬': ',' };
const marks = /[\u0300-\u036f\u0610-\u061a\u061c\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gu;

export function normalizeSearch(value) {
  // Decompose accents and Arabic presentation forms, keeping Devanagari vowels.
  return String(value ?? '').normalize('NFKD').toLowerCase()
    .replace(marks, '')
    .replace(/[ٱىیکة٫٬]/gu, (letter) => variants[letter])
    .replace(/[٠-٩۰-۹०-९]/gu, (digit) => {
      const zero = digit >= '०' ? '०' : digit >= '۰' ? '۰' : '٠';
      return digit.charCodeAt(0) - zero.charCodeAt(0);
    })
    .trim().replace(/\s+/gu, ' ');
}

export function matchesSearch(query, ...values) {
  if (query == null || query === '') return true;
  const words = normalizeSearch(query).split(' ');
  const text = normalizeSearch(values.flat().join(' '));
  return words.every((word) => text.includes(word));
}

export function unitSearchFields(unit) {
  if (!unit) return [];
  const fields = [unit.name, unit.code, unit.symbol, unit.commonCode, ...(unit.aliases ?? [])];
  const code = unit.standardCode ?? unit.code;
  if (code === 'kg') fields.push('Kilogram', 'Kilogramme', 'كيلوجرام', 'كيلوغرام', 'كغ');
  if (code === 'gram') fields.push('غرام');
  return fields.filter(Boolean);
}

// Index once per opening. The original order is the tiebreaker, so nearby
// forms keep their ordering, blank choice, duplicate labels and optgroups.
export function indexChoice(row) {
  const fields = [row.label, row.option?.value, row.hint, row.group, ...(row.keywords || [])];
  const terms = fields.filter(Boolean).map(normalizeSearch);
  return { ...row, terms, text: terms.join(' ') };
}

export function filterChoices(rows, text, { jump, mode } = {}) {
  const query = normalizeSearch(text);
  if (!query) return jump ? rows.filter((row) => !row.code) : rows;
  const words = query.split(' ');
  const buckets = [[], [], [], []];
  for (const row of rows) {
    if (mode === 'exact' && !row.terms.includes(query)) continue;
    if (mode === 'prefix' && !row.terms.some((term) => term.startsWith(query))) continue;
    if (!words.every((word) => row.text.includes(word))) continue;
    const rank = row.terms.includes(query) ? 0 : row.terms[0]?.startsWith(query) ? 1 :
      row.terms.some((term) => term.startsWith(query)) ? 2 : 3;
    buckets[rank].push(row);
  }
  return buckets.flat();
}
