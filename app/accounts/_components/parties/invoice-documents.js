export function invoiceSide(type) {
  if (type === 'sale' || type === 'dispose') return 'ar';
  if (['purchase', 'asset', 'asset_add', 'flock'].includes(type)) return 'ap';
}

// Join posted records to invoices because free sales and deliveries have
// physical quantities and may incur costs even when no debt is created.
export function invoiceDocuments(state, from, trends) {
  const invoices = new Map(state.invoices.map((row) => [row.ref, row]));
  const events = new Map(state.events.map((event) => [event.ref, event]));
  const returns = new Map((state.returns ?? []).map((row) => [row.ref, row]));
  const notes = new Map((state.notes ?? []).map(row => [row.ref,row]));
  const rows = [];
  for (const { ref, date, type } of state.records) {
    if (date < from + '-01') continue;
    const credit = returns.get(ref);
    const note = notes.get(ref), change = note ?? credit;
    const event = events.get(change?.invoice ?? ref);
    const side = invoiceSide(event.type);
    if (!side) continue;
    const invoice = change ?? invoices.get(ref);
    if (!['sale', 'purchase'].includes(event.type) && !(trends && invoice)) continue;
    // A later return affects its own period, leaving the original invoice intact.
    const sign = credit || type === 'credit_note' ? -1 : 1;
    // Trends count a single document. Registers use the actual posted line
    // amounts and the item's own tax rate, even when the same SKU occurs twice.
    for (const amount of (!trends && invoice?.lines) || [invoice]) {
      const source = event.lines?.[amount?.lineNo-1];
      rows.push({event:source ? {...event,...source} : event, ref, date, type, sale:side==='ar',
        returned:!!credit, note:!!note, month:date.slice(0,7), lineNo:amount?.lineNo,
        net:sign*(amount?.net ?? amount?.total ?? 0), tax:sign*(amount?.tax ?? 0), total:sign*(amount?.total ?? 0)});
    }
  }
  return rows;
}
