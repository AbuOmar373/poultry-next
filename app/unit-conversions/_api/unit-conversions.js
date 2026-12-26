import { normalizeNumber } from '../../../public/conversion-factors.js';

export function unitConversionValue(form) {
  const record = Object.fromEntries(new FormData(form));
  record.value = normalizeNumber(record.value);
  if (form.dataset.original) record.modified = form.dataset.modified;
  return record;
}

export function saveUnitConversion(save, form) {
  return save('master', {
    kind: 'unitConversion', originalCode: form.dataset.original || undefined, value: unitConversionValue(form),
  });
}
