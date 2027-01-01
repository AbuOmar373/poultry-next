import { minorUnits } from './invoice-currency.js';

export function matchesRequestMovement(type,move) {
  if (move.packaging || move.conversion || move.revaluation) return false;
  return type===move.type || type==='consume' && move.type==='stock_issue';
}

// Existing all-or-nothing requests use only document flags. A quantity on
// the line overrides the flag, including an explicit zero for unheld lines.
export function heldUnits(request,line) {
  if (!request.reserved) return 0;
  const remaining=(minorUnits(line.qty,3) ?? 0)-(minorUnits(line.fulfilled,3) ?? 0);
  return Math.max(0,Math.min(remaining,minorUnits(line.reservedQty,3) ?? remaining));
}

export function pickedUnits(request,line) {
  const held=heldUnits(request,line);
  return Math.min(held,minorUnits(line.pickedQty,3) ?? (request.picked?held:0));
}
