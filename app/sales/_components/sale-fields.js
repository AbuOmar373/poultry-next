export function createSaleForm(ui) {
  const { sf } = ui.fields;
  const { tr } = ui.i18n;

  function saleFields(t, { loc, item, fl, qty, uom, eggUnits, price, party, flockOpts }) {
    const specific = [
      sf(
        'product',
        tr('المنتج'),
        [
          ['item', tr('صنف من المخزون')],
          ['eggs', tr('بيض من إنتاج القطيع')],
          ['manure', tr('سماد')],
        ],
        flockOpts.length ? 'eggs' : 'item',
      ),
      party(tr('اسم العميل')),
      fl(flockOpts),
      item(),
      loc(),
      ...eggUnits('30'),
      qty(tr('عدد الأطباق / العبوات / الدفعات'), '', '1'),
      uom(),
      price(tr('سعر البيع للوحدة')),
    ];
    const help = tr('لبيع البيض المشترى اختر صنفًا من المخزون. لبيع إنتاج المزرعة اختر القطيع.');
    return { specific, help };
  }

  return { saleFields };
}
