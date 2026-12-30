import { eggItemField } from '../../../public/stock-units.js';

export function createSaleForm(ui) {
  const { sf } = ui.fields;
  const { tr } = ui.i18n;

  function saleFields(t, { loc, item, fl, qty, uom, eggUnits, price, party, flockOpts, itemOpts }) {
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
      eggItemField(ui.model.state, itemOpts, tr),
      item(),
      loc(),
      ...eggUnits('30'),
      uom(),
      qty(),
      price(tr('سعر البيع للوحدة')),
    ];
    const help = tr('لبيع إنتاج القطيع اختر صنف البيض لتطبيق وحداته وسعره. تُخصم الكمية من القطيع فقط. للبيض المشترى اختر صنفًا من المخزون.');
    return { specific, help };
  }

  return { saleFields };
}
