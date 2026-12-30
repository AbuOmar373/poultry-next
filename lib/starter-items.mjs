// These are ordinary, editable sales items. Flock balances stay in the
// production ledger and the initial pack sizes can be changed per farm.
export const flockSaleItems = [
  { code: 'POULTRY-EGGS', name: 'بيض من إنتاج القطيع', group: 'other', unit: 'حبة',
    linkedToFlock: true, flockProduct: 'eggs', isPurchaseItem: false, wholeUnit: true,
    salesUom: 'طبق', uoms: [{ unit: 'طبق', factor: '30' }, { unit: 'كرتون', factor: '360' }] },
  { code: 'POULTRY-MANURE', name: 'سماد', group: 'other', unit: 'كجم',
    linkedToFlock: true, flockProduct: 'manure', isPurchaseItem: false },
];

// Master data only. A new farm starts without stock movements or balances.
export const starterItems = [
  { code: 'F01', name: 'علف بادئ', group: 'feed', unit: 'كجم' },
  { code: 'F02', name: 'علف نامي', group: 'feed', unit: 'كجم' },
  { code: 'F03', name: 'علف بياض', group: 'feed', unit: 'كجم' },
  { code: 'M01', name: 'مستلزم بيطري', group: 'medicine', unit: 'عبوة' },
  { code: 'P01', name: 'أطباق بيض فارغة', group: 'packing', unit: 'طبق' },
  { code: 'L01', name: 'فرشة', group: 'other', unit: 'كجم' },
  ...flockSaleItems,
];
