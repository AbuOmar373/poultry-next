import { code, fail, today } from './engine.mjs';
import { checkMovementItem } from './items.mjs';
import { unitIndex } from './units.mjs';

// An alternative is a direction on one pair of stock items. Reuse the same
// record to reverse it, make it reciprocal or reactivate a disabled pair.
export function stockAlternativeRecord({values}, data, previous) {
  const { disabled = false, twoWay = previous?.twoWay ?? false } = values;
  if (typeof disabled !== 'boolean' || typeof twoWay !== 'boolean' ||
      Object.keys(values).some(key => !['item','alternative','twoWay','disabled'].includes(key)))
    fail('اختيار غير صالح');
  if (previous && disabled && Object.keys(values).length === 1) return { ...previous, disabled };
  const item = code(values.item, 'الصنف');
  const alternative = code(values.alternative, 'الصنف');
  const day = today();
  const lookup = unitIndex(data.units);
  const unitOf = id => {
    const source = checkMovementItem({item:id, date:day}, data);
    if (source.linkedToFlock && ['eggs','manure'].includes(source.flockProduct))
      fail('هذا الصنف لا يقبل حركات المخزون.');
    if ((id === item || twoWay) && !source.allowAlternativeItem)
      fail('فعّل السماح بصنف بديل في بطاقة الصنف {item}.', {item:id});
    const unit = lookup(source.unit);
    if (!unit?.enabled) fail('وحدة قياس غير صالحة.');
    return unit.code;
  };
  if (item === alternative || unitOf(item) !== unitOf(alternative))
    fail('اختر صنفين مختلفين بوحدة المخزون نفسها.');
  if (data.professional.some(row => row.kind === 'stock-alternative' && row.code !== previous?.code &&
      ((row.item === item && row.alternative === alternative) || (row.item === alternative && row.alternative === item))))
    fail('يوجد ارتباط بين هذين الصنفين. عدّل الارتباط الحالي.');
  return { item, alternative, twoWay, disabled };
}
