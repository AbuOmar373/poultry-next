import { monthEnd } from './engine.mjs';
import { isStockItem } from './items.mjs';

// Explicit projection: operational accounts never receive costs or party data.
export function safeState(data, r, u, allowed, financial) {
  const used = financial && new Set(data.events.flatMap(e => e.lines?.map(row => row.item) ?? [e.item]));
  const inventory = r.inventory.filter(isStockItem).map(
    ({ code, name, group, itemGroup, unit, textOrigins, qty, locations, value }) =>
      ({ code, name, group, itemGroup, unit, textOrigins, qty, locations, value: financial ? value : undefined }),
  );
  const meta = {
    mode: data.mode,
    name: data.name,
    nameOrigin: data.textOrigins?.name,
    start: data.start,
    closedThrough: data.closedThrough,
    barns: data.barns,
    units: data.units,
    defaultItemUnitCode: data.defaultItemUnitCode,
    unitCategories: data.unitCategories,
    unitConversions: data.unitConversions,
    itemGroups: financial ? data.itemGroups : data.itemGroups.map(
      ({ code, name, parent, isGroup, stockGroup, builtIn, defaultLocation }) =>
        ({ code, name, parent, isGroup, stockGroup, builtIn, defaultLocation }),
    ),
    items: financial
      ? data.items.map((item) => ({ ...item, used: used.has(item.code) }))
      : data.items.filter(isStockItem).map(
          ({ code, name, group, itemGroup, unit, unitCode, textOrigins, disabled, isPurchaseItem, defaultLocation, endOfLife,
            uoms, purchaseUom, wholeUnit }) =>
            ({ code, name, group, itemGroup, unit, unitCode, textOrigins, disabled, isPurchaseItem, defaultLocation, endOfLife,
              uoms, purchaseUom, wholeUnit }),
        ),
    locations: data.locations,
  };
  if (financial)
    return {
      ...meta,
      ...r,
      accountingSettings: data.accountingSettings,
      professional: data.professional ?? [],
      budgets: data.budgets,
      inventory,
      events: data.events.filter((e) => e.date <= monthEnd(r.month)),
      invoices: r.invoices.map(invoice => ({ ...invoice, partyKey: data.partyKeys.get(invoice.ref) })),
    };
  const counts = (x) => ({
    flock: x.flock,
    barn: x.barn,
    month: x.month,
    collected: x.collected,
    rejected: x.rejected,
    produced: x.produced,
    sold: x.sold,
    waste: x.waste,
    feedQty: x.feedQty,
    birdDays: x.birdDays,
    daysRecorded: x.daysRecorded,
    expectedDays: x.expectedDays,
    missingDaily: x.missingDaily,
    missingFeed: x.missingFeed,
    closingQty: x.closingQty,
    birds: x.birds,
    feedPerBird: x.feedPerBird,
    layingRate: x.layingRate,
  });
  return {
    ...meta,
    // Warehouse staff enter purchases but have no access to the other financial settings.
    accountingSettings: u.role === 'warehouse' ? {
      purchaseDays: data.accountingSettings.purchaseDays,
      purchaseTax: data.accountingSettings.purchaseTax,
    } : undefined,
    month: r.month,
    report: {
      month: r.month,
      flocks: r.report.flocks.map(counts),
      produced: r.report.produced,
      birds: r.report.birds,
      eggQty: r.report.eggQty,
    },
    history: r.history.map((x) => ({
      month: x.month,
      produced: x.produced,
      birds: x.birds,
      eggQty: x.eggQty,
      flocks: x.flocks.map(counts),
    })),
    flocks: r.flocks.map((f) => ({
      code: f.code,
      barn: f.barn,
      start: f.start,
      count: f.count,
      ready: f.ready,
      lastDay: f.lastDay,
      disposed: f.disposed,
      eggQty: f.eggQty,
      initialCount: f.initialCount,
    })),
    inventory,
    dailyRecords: r.dailyRecords,
    materialMoves: r.materialMoves.map(({ value, balanceValue, ...x }) => x),
    records: r.records.filter((e) => allowed.includes(e.type)).map(({ value, ...x }) => x),
    warnings: r.warnings,
    events: data.events
      .filter((e) => e.date <= monthEnd(r.month) && allowed.includes(e.type))
      .map(({ price, amount, freight, party, taxRate, dueDate, textOrigins, center, taxTemplate, termRef, invoiceRateRef, defaulted, lines, ...x }) =>
        lines ? {...x,lines:lines.map(({price,freight,taxRate,...line})=>line)} : x),
  };
}
