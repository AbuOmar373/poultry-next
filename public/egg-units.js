import { factorScale, scaledFactor } from './conversion-factors.js';
import { isExact } from './conversion-ratios.js';

// Flock balances count individual eggs. A weight or an empty tray in the
// warehouse cannot serve as the base unit for a flock sale.
export function isEggCountUnit(unit) {
  if (!unit?.enabled) return false;
  if (unit.categoryCode) return unit.categoryCode === 'count';
  return ['each', 'piece', 'nos', 'localNos', 'unit'].includes(unit.standardCode ?? unit.code) ||
    ['C62', 'H87', 'PCE', 'EA'].includes(unit.commonCode) ||
    ['بيضة', 'egg', 'अंडा'].includes(unit.name?.toLowerCase());
}

// A pack must represent an exact, positive, whole number of eggs, even if
// the catalog displays its factor rounded to nine decimal places.
export function eggPackSize(rule) {
  if (rule?.formula || (rule?.ratio && !isExact(rule.ratio, 0))) return;
  const factor = scaledFactor(rule?.factor);
  if (factor && factor % factorScale === 0n) return String(factor / factorScale);
}
