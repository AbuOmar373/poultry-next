import { shippingCountries } from './shipping-countries.js';

// A carrier receives the contact and mailing fields only. In particular,
// internal invoice references and route coordinates stay on the farm.
export function partyAddress(party) {
  if (!party) return;
  const {name,contact,street1,street2,city,state,zip,country,phone,email}=party;
  return {name:contact || name,street1,...(street2 && {street2}),city,...(state && {state}),
    ...(zip && {zip}),country,phone,...(email && {email})};
}

export function invoicePartyType(event) {
  if (event.voided || !event.party) return;
  if (event.type==='sale' || event.type==='stock-delivery-note') return 'customer';
  if (event.type==='purchase' || event.type==='stock-purchase-receipt') return 'supplier';
  if (event.type==='open_due' || event.type==='advance') {
    if (event.direction==='ar') return 'customer';
    if (event.direction==='ap') return 'supplier';
  }
}

// Physical documents carry the trading party even before an invoice exists.
// Index their accepted lines by movement reference, as used on a packing slip.
export function shippingDocuments(data) {
  const sources=new Map(data.events.filter(invoicePartyType).map(e=>[e.ref,e]));
  for (const row of data.stockRecords ?? data.professional ?? []) {
    if (!['stock-delivery-note','stock-purchase-receipt'].includes(row.kind) ||
        row.status==='draft' || row.cancelled || !row.party) continue;
    for (const {ref} of row.lines) if (ref)
      sources.set(ref,{type:row.kind,ref,date:row.date,party:row.party});
  }
  return sources;
}

export function packingCustomer(documents,ref) {
  const source=documents.get(ref);
  if (source?.type==='sale' || source?.type==='stock-delivery-note') return source.party;
}

export function companySite(data,ref) {
  const company=data.professional?.find(row=>row.kind==='company');
  const branch=ref && company?.branches?.find(row=>!row.disabled && row.code===ref);
  if (ref && !branch) return;
  const site=branch || company;
  return {name:site?.name || data.name,street1:site?.address,phone:site?.phone,
    email:site?.email,country:company?.country};
}

// The invoice's tax location is kept separate from its free-text address.
// Suggest only an actual country code. Never infer one from translated text.
export function invoiceSite(event) {
  const source=event.shippingAddress || event.shippingCity || event.shippingCountry?'shipping':'billing';
  const country=event[source+'Country']?.toUpperCase();
  return {name:event.party,contact:event.contactName,phone:event.contactPhone,
    street1:event[source+'Address'],city:event[source+'City'],state:event[source+'State'],
    zip:event[source+'Zipcode'],country:shippingCountries.has(country)?country:undefined};
}
