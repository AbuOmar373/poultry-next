export function createSaleForm(ui) {
  const { sf } = ui.fields;
  const { tr } = ui.i18n;

  function saleFields(t, { loc, qty, uom, price, party, flockOpts, itemOpts }) {
    const specific = [
      sf('item', tr('المنتج'), itemOpts),
      party(tr('اسم العميل')),
      sf('flock', tr('القطيع'), flockOpts),
      loc(),
      uom(),
      qty(),
      price(tr('سعر البيع للوحدة')),
    ];
    const help = tr('اختر المنتج من الأصناف. إذا كان مرتبطًا بالقطيع، حدّد القطيع الذي يخصّه البيع.');
    return { specific, help };
  }

  return { saleFields };
}
