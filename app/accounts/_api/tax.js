export function readTaxDocument(api, uuid) {
  return api('accounting/tax-document?uuid=' + encodeURIComponent(uuid));
}

export function taxRequest(form, raw, fields) {
  const operation = form.id.slice('acc-tax-'.length);
  if (['sign', 'send', 'discard'].includes(operation)) {
    return ['accounting/tax-' + operation, {
      uuid: form.dataset.uuid,
      confirm: !!raw.confirm,
      environment: form.dataset.environment,
      invoiceHash: form.dataset.hash,
    }];
  }
  const party = prefix => Object.fromEntries(fields.map(key => [key, raw[prefix + key]]));
  const supply = index => ({
    description: raw['description' + index],
    unitCode: raw['unitCode' + index],
    exemptionCode: raw['exemptionCode' + index],
    exemptionReason: raw['exemptionReason' + index],
  });
  const count = Number(form.dataset.lines);
  const items = count
    ? { lines: Array.from({ length: count }, (_, i) => ({ lineNo: i + 1, ...supply(i + 1) })) }
    : supply('');
  return ['accounting/tax-draft', {
    ...items,
    kind: operation,
    ref: form.dataset.ref,
    paymentCode: raw.paymentCode,
    issuer: party('seller'),
    buyer: party('buyer'),
  }];
}
