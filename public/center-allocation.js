import { dimensionEntries, lineScope } from './accounting-dimensions.js';

// New snapshots store millionths of one percent in table order. Round each
// cumulative boundary in the amount's own minor units, then take differences.
// The final boundary is exactly 100% even for six-place percentages.
const full = 100_000_000n;
export function allocationAmounts(amount, targets) {
  const total = BigInt(Math.abs(amount));
  let cumulative = 0n, previous = 0n;
  return targets.map(({ ppm }) => {
    cumulative += BigInt(ppm);
    const through = (total * cumulative + full / 2n) / full;
    const share = through - previous;
    previous = through;
    return Number(amount < 0 ? -share : share);
  });
}

function allocateLines(entry, targets, shares) {
  const rounding = new Set(targets[0].roundOffAccounts);
  for (const share of shares) share.allocationSource = entry.center;
  for (const line of entry.lines) {
    if (rounding.has(line.account)) {
      shares[0].lines.push({ ...line });
      continue;
    }
    // A tiny amount may round to zero in the company currency and still
    // carry units in the transaction currency, or vice versa.
    const fields = ['debit','credit','transactionDebit','transactionCredit']
      .filter(key => line[key]).map(key => [key, allocationAmounts(line[key], targets)]);
    shares.forEach((share,i) => {
      if (!fields.some(([,amounts]) => amounts[i])) return;
      const row = { ...line };
      for (const [key,amounts] of fields) row[key] = amounts[i];
      share.lines.push(row);
    });
  }
  return shares.filter(share => share.lines.length);
}

// Legacy basis-point snapshots must replay with their original rounding.
// Round cumulative amounts on each side of a posting. Equal debit and credit
// totals then allocate identically even when only one side has several lines.
function distribute(total, targets) {
  let remaining = 10000n;
  return targets.map(({ bps }) => {
    const weight = BigInt(bps);
    const amount = (total * weight + remaining / 2n) / remaining;
    total -= amount;
    remaining -= weight;
    return amount;
  });
}

function allocate(entry) {
  const targets = entry.centerAllocation;
  if (!targets?.length) return [entry];
  const { centerAllocation, ...source } = entry;
  const shares = targets.map(({ center }) => ({ ...source, center, lines: [] }));
  if (targets[0].ppm !== undefined) return allocateLines(entry, targets, shares);
  const totals = { debit: 0n, credit: 0n };
  const previous = { debit: targets.map(() => 0n), credit: targets.map(() => 0n) };
  for (const line of entry.lines) {
    const side = line.debit ? 'debit' : 'credit';
    totals[side] += BigInt(line[side]);
    const parts = distribute(totals[side], targets);
    parts.forEach((value, i) => {
      const amount = Number(value - previous[side][i]);
      if (amount) shares[i].lines.push({ ...line, [side]: amount });
    });
    previous[side] = parts;
  }
  return shares.filter(share => share.lines.length);
}

export function splitEntry(entry) {
  if (!entry.lines.some(line => line.center)) return allocate(entry).flatMap(dimensionEntries);
  // Allocate by source center before projecting custom dimensions. Otherwise
  // rounding each project on its own could change the center totals.
  const groups = new Map();
  for (const { center, centerAllocation, ...line } of entry.lines) {
    const scope = lineScope(entry, { center, centerAllocation });
    if (!groups.has(scope.center)) groups.set(scope.center, {
      ...entry, center:scope.center, centerAllocation:scope.centerAllocation, lines:[],
    });
    groups.get(scope.center).lines.push(line);
  }
  return [...groups.values()].flatMap(allocate).flatMap(dimensionEntries);
}
