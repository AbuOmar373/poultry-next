// Keep user-defined fields separate from both voucher fields and URL filters.
export const dimensionPrefix = 'dimension-';
export const projectTypes = new Set(['journal','purchase','sale','expense']);
export const dimensionTypes = new Set(['journal','purchase','sale','expense','pay','receive','advance']);
export const dimensionReports = new Set([
  'journal-entry','general-ledger','trial-balance','profit-and-loss','balance-sheet','cash-flow',
]);
export const dimensionKey = code => dimensionPrefix + code;
export const dimensionDefinitions = data => (data.professional ?? []).filter(row => row.kind === 'custom-dimension' && !row.deleted);

export function validDimensionCode(code) {
  return validDimensionValue(code) && !Object.hasOwn(Object.prototype, code) &&
    !['center','book','prototype'].includes(code.toLowerCase());
}

export function validDimensionValue(value) {
  return typeof value === 'string' && value.length <= 50 && /^(?:[\p{L}\p{N}]\p{M}*|[_-])+$/u.test(value);
}

// Stable order lets retries compare the user's selections independent of form order.
export function dimensionPairs(values) {
  if (values === undefined) return [];
  if (!values || typeof values !== 'object' || Array.isArray(values)) return null;
  const keys = Object.keys(values).sort();
  if (keys.some(key => !validDimensionCode(key) || !validDimensionValue(values[key]))) return null;
  return keys.map(key => [key, values[key]]);
}

export function collectDimensions(raw) {
  const pairs = Object.entries(raw).filter(([key, value]) => key.startsWith(dimensionPrefix) && value);
  if (!pairs.length) return {};
  return { dimensions:Object.fromEntries(pairs.map(([key, value]) => [key.slice(dimensionPrefix.length), value])) };
}

export const rowPrefix = index => 'row-' + index + '-';
export function collectRowDimensions(raw, index) {
  const prefix = rowPrefix(index);
  const fields = Object.fromEntries(Object.entries(raw)
    .filter(([key]) => key.startsWith(prefix)).map(([key,value]) => [key.slice(prefix.length),value]));
  return { ...(fields.center && { center:fields.center }), ...(fields.book && { book:fields.book }),
    ...(fields.project && { project:fields.project }), ...collectDimensions(fields) };
}

// Store only the overrides on source lines. A source center's allocation must
// never be reused for another center, including on returns and reversals.
export function lineScope(header, line) {
  const book = line.book || header?.book;
  const center = line.center || header?.center;
  const project = line.project || header?.project;
  const allocation = line.center && line.center !== header?.center ? line.centerAllocation : header?.centerAllocation;
  const dimensions = line.dimensions ? { ...header?.dimensions, ...line.dimensions } : header?.dimensions;
  return {
    ...(book && { book }),
    ...(center && { center }),
    ...(project && { project }),
    ...(allocation && { centerAllocation:allocation }),
    ...(dimensions && { dimensions }),
  };
}

// A manual journal remains one balanced voucher. Reports can select individual
// debit/credit lines without retaining the other lines' tags or balances.
export function dimensionEntries(entry) {
  if (!entry.lines.some(line => line.book || line.center || line.project || line.dimensions)) return [entry];
  const { lines, book, center, project, dimensions, centerAllocation, ...header } = entry;
  const groups = [];
  let previous;
  for (const line of lines) {
    const scope = lineScope(entry, line);
    const key = JSON.stringify([scope.book,scope.center,scope.project,dimensionPairs(scope.dimensions)]);
    if (previous !== key) groups.push({ ...header, ...scope, lines:[] });
    groups.at(-1).lines.push(line);
    previous = key;
  }
  return groups;
}
