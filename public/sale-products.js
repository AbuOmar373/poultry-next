// The product code on an invoice identifies its ledger. Only new sales
// consult the current item, posted documents retain their original source.
export function saleProduct(item) {
  return item?.linkedToFlock ? item.flockProduct || 'eggs' : 'item';
}

export function invoiceItemCode(line) {
  if (line.product === 'eggs') return line.eggItem;
  if (line.product === 'manure') return line.manureItem;
  return line.item;
}
