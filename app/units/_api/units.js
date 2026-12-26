import { normalizeNumber } from '../../../public/conversion-factors.js';
import { categoryByName } from '../../unit-categories/_api/unit-categories.js';

export function importUnitRow(api, value) {
  return api('master', { method: 'POST', body: { kind: 'unit', value } });
}

export function unitValue(form, data) {
  const unit = Object.fromEntries(new FormData(form));
  unit.categoryCode = categoryByName(data, unit.category)?.code;
  unit.enabled = form.elements.enabled?.checked ?? true;
  unit.wholeUnit = !!form.elements.wholeUnit?.checked;
  if (form.unitBase) {
    unit.linkedConversion = { toCode: form.unitBase.code, value: normalizeNumber(unit.linkedFactor) };
    delete unit.linkedFactor;
  }
  if (form.dataset.original) unit.modified = form.dataset.modified;
  return unit;
}

export function saveUnit(save, form, data) {
  return save('master', {
    kind: 'unit', originalCode: form.dataset.original || undefined, value: unitValue(form, data),
  });
}
