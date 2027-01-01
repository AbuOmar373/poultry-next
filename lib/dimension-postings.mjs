import { dimensionDefinitions, dimensionTypes, lineScope, validDimensionCode } from '../public/accounting-dimensions.js';
import { fail } from './engine.mjs';

// Check actual GL accounts, including the lines created for taxes, stock,
// payments and offsets. A historical replay cannot acquire new requirements.
export function checkDimensionPostings(data, ledger, added) {
  const rules = dimensionDefinitions(data).filter(r => !r.disabled && (r.mandatoryForBS || r.mandatoryForPL));
  if (!rules.length) return;
  const dates = new Map(data.events.filter(e => added.has(e.ref) && dimensionTypes.has(e.type))
    .map(e => [e.ref,e.date]));
  for (const entry of ledger.journal) {
    if (entry.periodClosing || dates.get(entry.ref) !== entry.date) continue;
    for (const line of entry.lines) {
      const group = ledger.accounts[line.account][1];
      const profit = group === 'expense' || group === 'income';
      for (const rule of rules) {
        if (!(profit ? rule.mandatoryForPL : rule.mandatoryForBS)) continue;
        if (line.dimensions?.[rule.code] || entry.dimensions?.[rule.code]) continue;
        fail(profit ? 'البعد المحاسبي {name} مطلوب لحساب الأرباح والخسائر {account}.'
          : 'البعد المحاسبي {name} مطلوب لحساب المركز المالي {account}.',
        {name:rule.name,account:line.account});
      }
    }
  }
}

// Invoice items are already posted in self-balancing groups with one
// dimension set per group. Journals can have distinct tags on either side.
export function snapshotDimensionOffsets(event, data) {
  if (event.type !== 'journal' || event.postedClosing) return;
  const offsets = [];
  for (const rule of dimensionDefinitions(data)) {
    if (rule.disabled || !rule.autoBalance) continue;
    const code = rule.code;
    const value = line => line.dimensions?.[code] ?? event.dimensions?.[code];
    const first = value(event.lines[0]);
    if (event.lines.some(line => value(line) !== first)) offsets.push({code,account:rule.offsettingAccount});
  }
  if (offsets.length) event.postedDimensionOffsets = offsets;
}

// ERPNext splits each mirrored line equally across the varying dimensions.
// Carry indivisible minor units forward independently on each side. A
// balanced voucher then has zero net movement on *each* offset account.
export function dimensionOffsetLines(lines, offsets, accounts, postable, cashAccounts) {
  if (!Array.isArray(offsets) || !offsets.length) fail('تعريف غير صالح');
  const seen = new Set();
  for (const offset of offsets) {
    if (!validDimensionCode(offset?.code) || seen.has(offset.code) ||
        !postable.has(offset.account) || cashAccounts.has(offset.account) ||
        !['asset','liability'].includes(accounts[offset.account]?.[1])) fail('تعريف غير صالح');
    seen.add(offset.code);
  }
  const result = lines.slice();
  const cursor = [0,0], count = offsets.length;
  for (const [,debit,credit,line] of lines) {
    const amount = debit || credit;
    const side = debit ? 0 : 1;
    const whole = Math.floor(amount / count), remainder = amount % count;
    const scope = lineScope(undefined, line ?? {});
    for (let i=0; i<count; i++) {
      const share = whole + Number((i + count - cursor[side]) % count < remainder);
      if (!share) continue;
      const {code,account} = offsets[i];
      result.push([account,credit ? share : 0,debit ? share : 0,{...scope,offsetDimension:code}]);
    }
    cursor[side] = (cursor[side] + remainder) % count;
  }
  return result;
}
