import { compute, monthEnd, purchaseTextLimits, saleTextLimits } from './engine.mjs';
import { isStockItem } from './items.mjs';
import { invoiceItemCode } from '../public/sale-products.js';

const invoiceFields = Object.keys({...saleTextLimits,...purchaseTextLimits});

// The clearance report filters by posting date, even when a cheque is issued
// or matched later. Keep the ordinary monthly ledger and balances untouched.
export function bankClearanceProjection(data, totals, t) {
  const end = monthEnd(totals.month);
  const later = data.events.filter(e => !e.voided && e.date > end &&
    ['clearance', 'fx_clearance', 'cheque_issue', 'cheque_clearance'].includes(e.type));
  if (!later.length) return {};

  const posted = new Set(totals.journal.map(row => row.ref));
  for (const movement of totals.fx.movements) posted.add(movement.ref);
  const issued = new Set(totals.banking.cheques.map(row => row.ref));
  for (const e of later) {
    if (e.type === 'cheque_issue' && posted.has(e.paymentRef)) issued.add(e.ref);
  }
  let last = end;
  for (const e of later) {
    const relevant = e.type === 'cheque_clearance' ? issued.has(e.transactionRef) :
      e.type === 'cheque_issue' ? issued.has(e.ref) : posted.has(e.transactionRef);
    if (relevant && e.date > last) last = e.date;
  }
  if (last === end) return {};

  const ledger = compute(data, last.slice(0, 7), t);
  return {
    clearances: ledger.clearances.filter(c => posted.has(c.transactionRef)),
    movements: ledger.fx.movements.filter(m => m.date <= end && posted.has(m.ref)),
    cheques: ledger.banking.cheques.filter(c => issued.has(c.ref)).map(c => {
      // Future print layouts and free-form clearance notes are not report fields.
      if (c.date > end) delete c.printTemplate;
      if (c.clearance?.date > end) delete c.clearance.note;
      return c;
    }),
  };
}

// Explicit projection: operational accounts never receive costs or party data.
export function safeState(data, r, u, allowed, financial) {
  const used = financial && new Set(data.events.flatMap(e => e.lines?.map(invoiceItemCode) ?? [invoiceItemCode(e)]));
  const inventory = r.inventory.filter(isStockItem).map(
    ({ code, name, group, itemGroup, unit, textOrigins, qty, locations, value }) =>
      ({ code, name, group, itemGroup, unit, textOrigins, qty, locations, value: financial ? value : undefined }),
  );
  const meta = {
    mode: data.mode,
    baseCurrency: r.baseCurrency,
    basePrecision: r.basePrecision,
    moneyScale: r.moneyScale,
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
  if (financial) {
    const events = data.events.filter(e => e.date <= monthEnd(r.month));
    const salesDrafts = data.salesDrafts ?? [];
    const salesRefs = new Set(salesDrafts.map(draft => draft.ref));
    const purchaseDrafts = data.purchaseDrafts ?? [];
    const purchaseRefs = new Set(purchaseDrafts.map(draft => draft.ref));
    const journalDrafts = data.journalDrafts ?? [];
    const journalRefs = new Set(journalDrafts.map(draft=>draft.ref));
    const journalPartyKeys = [];
    const paymentDrafts = data.paymentDrafts ?? [];
    const paymentRefs = new Set(paymentDrafts.map(draft => draft.ref));
    const eventByRef = new Map(events.map(event => [event.ref,event]));
    const paymentHeader = ({signature,...entry}) => {
      // Match translated party and note labels to the original document IDs.
      // Never use display text for ownership or invoice allocation checks.
      const source = eventByRef.get(entry.partyRef || entry.entries?.[0]?.invoice || entry.ref);
      const party = source?.party ?? eventByRef.get(source?.invoice)?.party;
      const note = entry.note && eventByRef.get(entry.ref)?.note;
      return {...entry,...(party && {party}),...(note && {note})};
    };
    for (const event of events) if (!event.voided) {
      const keys = event.type === 'journal' && data.journalPartyKeys?.get(event.ref);
      if (keys) journalPartyKeys.push({ref:event.ref, keys});
      if (event.type === 'sale') salesRefs.add(event.ref);
      if (event.type === 'reverse_journal' || (event.type === 'journal' && !event.transfer)) journalRefs.add(event.ref);
      if (event.type === 'purchase') purchaseRefs.add(event.ref);
      if (['pay','receive','advance','refund_advance'].includes(event.type) || event.transfer) paymentRefs.add(event.ref);
    }
    return {
      ...meta,
      ...r,
      // The historical ageing reports can request a later snapshot
      // for posted payments. No future voucher data is included here.
      lastPostingMonth: data.events.reduce((last,e)=>!e.voided && e.date?.slice(0,7)>last?e.date.slice(0,7):last,r.month),
      accountingSettings: data.accountingSettings,
      costItems: data.costItems,
      professional: data.professional ?? [],
      currencyLocked: !!data.currencyLocked,
      budgets: data.budgets,
      salesDeliveries: (data.salesDeliveries ?? []).filter(note => note.date <= monthEnd(r.month)),
      salesDrafts,
      purchaseDrafts,
      journalDrafts,
      journalPartyKeys,
      journalEntries: (data.journalEntries ?? []).filter(entry => journalRefs.has(entry.ref))
        .map(({signature,...entry})=>({...entry,note:eventByRef.get(entry.ref)?.note ?? entry.note})),
      journalOrganization: (data.journalOrganization ?? []).filter(row => journalRefs.has(row.ref)),
      paymentDrafts: paymentDrafts.map(paymentHeader),
      paymentEntries: (data.paymentEntries ?? []).filter(entry => paymentRefs.has(entry.ref)).map(paymentHeader),
      paymentOrganization: (data.paymentOrganization ?? []).filter(row => paymentRefs.has(row.ref)),
      purchaseReceipts: (data.purchaseReceipts ?? []).filter(note => note.date <= monthEnd(r.month)),
      purchaseOrganization: (data.purchaseOrganization ?? []).filter(row => purchaseRefs.has(row.ref)),
      purchaseHolds: (data.purchaseHolds ?? []).filter(row => purchaseRefs.has(row.invoice)),
      salesOrganization: (data.salesOrganization ?? []).filter(row => salesRefs.has(row.ref)),
      inventory,
      events,
      invoices: r.invoices.map(invoice => ({ ...invoice, partyKey: data.partyKeys.get(invoice.ref) })),
    };
  }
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
  const purchaseDimensions = allowed.includes('purchase') ? (data.professional ?? [])
    .filter(row => row.kind === 'custom-dimension' && !row.disabled && row.required && !row.defaultRef)
    .map(row => ({ code:row.code, name:row.name, required:true, options:row.options.filter(option => !option.disabled) })) : [];
  return {
    ...meta,
    ...(purchaseDimensions.length ? { purchaseDimensions } : {}),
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
      .map(({ price, amount, freight, party, taxRate, dueDate, textOrigins, center, book, taxTemplate, itemTaxTemplate, postedItemTax, termRef, invoiceRateRef,
        project, postedCompany, postedWithholding, postedSalesTax, postedPurchaseTax, taxRule, postedTaxRules, centerAllocation, defaulted, postedSubscription, dimensions, lines, ...x }) => {
        if (x.type==='sale' || x.type==='purchase') for (const key of invoiceFields) delete x[key];
        if (lines) x.lines=lines.map(({price,freight,taxRate,taxTemplate,taxRule,itemTaxTemplate,project,center,book,centerAllocation,dimensions,...line})=>line);
        return x;
      }),
  };
}
