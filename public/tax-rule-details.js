// Structured tax locations are independent of the free-form address on
// the printed invoice. Never infer a postcode or a country from free text.
export const taxAddressFields = ['billing','shipping'].flatMap(prefix =>
  ['City','County','State','Zipcode','Country'].map(field => prefix + field));

export const taxGroupField = type => type === 'purchase' ? 'supplierGroup' : 'customerGroup';
export const taxRuleFields = type => [taxGroupField(type),'taxCategory','useForShoppingCart',...taxAddressFields];

// Use the latest eligible party invoice in the current farm's visible
// history. Stable party keys distinguish translated names and homonyms.
export function partyTaxDetails(state, {type,party,partyKey,date}) {
  const name = String(party ?? '').trim();
  if ((!partyKey && !name) || !['sale','purchase'].includes(type)) return {};
  const keys = new Map((state.invoices ?? []).map(i=>[i.ref,i.partyKey]));
  let latest, matchedKey;
  for (const e of state.events ?? []) {
    if (e.type !== type || e.voided || (date && e.date>date)) continue;
    const key = keys.get(e.ref) || e.partyKey;
    if (partyKey ? key !== partyKey : !name || e.party !== name) continue;
    // A display name can stand for several translated counterparties.
    // Leave suggestions empty until the user selects one by reference.
    if (!partyKey && matchedKey && key && matchedKey!==key) return {};
    matchedKey ||= key;
    if (!latest || latest.date<=e.date) latest = e;
  }
  if (!latest) return {};
  const group = taxGroupField(type);
  const groups = type==='purchase' ? state.purchaseOrganization : state.salesOrganization;
  const value = groups?.find(row=>row.ref===latest.ref)?.[group] ?? latest[group];
  const result = value ? {[group]:value} : {};
  for (const field of ['taxCategory',...taxAddressFields]) if (latest[field]) result[field]=latest[field];
  return result;
}

export function taxHeader(form) {
  const type = form.dataset.type;
  const f = form.elements;
  const header = {type, date:f.date.value, party:f.party.value, partyKey:form.partyPicker?.selected()?.key};
  for (const name of taxRuleFields(type)) if (f[name]?.value) header[name]=f[name].value.trim();
  return header;
}
