// An accrual buys a service without receiving stock or capitalizing an asset.
export function isExpenseItem(item, date) {
  return item.isStockItem === false && !item.isFixedAsset && !item.hasVariants && !item.disabled &&
    item.isPurchaseItem !== false && !item.isCustomerProvidedItem &&
    (!item.endOfLife || date <= item.endOfLife);
}
