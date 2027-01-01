import { fail, moneyFor } from './engine.mjs';
import { normalizeEmail } from './account-email.mjs';
import { baseCurrency } from '../public/base-currency.js';
import { requiresRegion, shippingCountries } from '../public/shipping-countries.js';
import { companySite, invoicePartyType, invoiceSite, packingCustomer, shippingDocuments } from '../public/stock-party-address.js';

export { partyAddress } from '../public/stock-party-address.js';

const invalid=()=>fail('راجع نوع طرف الشحن وبيانات الاتصال والعنوان.');
const unlinked=()=>fail('راجع ارتباط طرف الشحن بالسجل المختار في هذه المزرعة.');
const missing=()=>fail('حدّد نوع الشحنة المستقلة وقيمة البضائع وأضف طردًا.');
const invalidLocation=()=>fail('راجع إحداثيات طرف الشحن.');
const fields=new Set(['type','name','ref','contact','phone','email','street1','street2','city','state','zip','country','lat','lng']);
const blank=value=>value===undefined || value==='';

function text(value,limit=120) {
  if (blank(value)) return '';
  if (typeof value!=='string' || value.length>limit || /[\p{Cc}\p{Cf}]/u.test(value)) invalid();
  return value.trim();
}

function coordinate(value,bound) {
  if (typeof value==='string' && /^-?\d+(?:\.\d+)?$/.test(value)) value=Number(value);
  if (!Number.isFinite(value) || Math.abs(value)>bound) invalidLocation();
  return value;
}

// Resolve identities against this farm's original data, never against
// translated labels. Addresses and contacts are editable per-shipment copies.
function snapshot(data,input,day,documents) {
  if (!input || !['company','customer','supplier'].includes(input.type) ||
      Object.keys(input).some(key=>!fields.has(key))) invalid();
  const type=input.type,ref=text(input.ref,80);
  let source;
  if (type==='company') {
    source=companySite(data,ref);
    if (!source?.name) unlinked();
  } else if (ref) {
    const event=documents.get(ref);
    if (!event || event.date>day || invoicePartyType(event)!==type) unlinked();
    source=invoiceSite(event);
  }
  const name=text(source?.name ?? input.name,160);
  if (!name) invalid();
  if (source && input.name!==undefined && text(input.name,160)!==name) unlinked();
  const result={type,name,...(ref && {ref})};
  for (const key of ['contact','email','phone','street1','street2','city','state','zip','country']) {
    const value=text(input[key]===undefined?source?.[key]:input[key],key==='email'?254:key==='phone'?32:120);
    if (value) result[key]=value;
  }
  if (!result.street1 || !result.city || !shippingCountries.has(result.country) ||
      requiresRegion(result.country) && (!result.state || !result.zip) ||
      !result.phone || !/^[+() 0-9.-]+$/.test(result.phone) || result.phone.replace(/\D/g,'').length<5) invalid();
  if (result.email) result.email=normalizeEmail(result.email);
  if (!blank(input.lat) || !blank(input.lng)) {
    result.lat=coordinate(input.lat,90);
    result.lng=coordinate(input.lng,180);
  }
  return result;
}

export function shipmentParties(data,values,linked,documents=shippingDocuments(data)) {
  const {standalone=false,declaredValue}=values;
  if (typeof standalone!=='boolean' || standalone!==(linked.length===0)) missing();
  if (!standalone && !blank(declaredValue)) missing();
  if (!standalone && values.pickupParty===undefined && values.deliveryParty===undefined) return {};
  const pickupParty=snapshot(data,values.pickupParty,values.date,documents);
  const deliveryParty=snapshot(data,values.deliveryParty,values.date,documents);
  if (!blank(values.destinationCountry) && values.destinationCountry!==deliveryParty.country)
    fail('دولة عنوان المستلم لا تطابق دولة وجهة الشحنة.');
  const result={pickupParty,deliveryParty,destinationCountry:deliveryParty.country};
  if (!standalone) {
    if (deliveryParty.type==='customer') {
      if (linked.some(slip=>packingCustomer(documents,slip.ref)!==deliveryParty.name))
        fail('عميل التسليم لا يطابق عميل قائمة التعبئة.');
    }
    return result;
  }
  const papers=values.shipmentType==='documents';
  if ((!papers && values.shipmentType!=='goods') || (!papers && blank(declaredValue)) ||
      !(values.parcels?.length || values.parcel || data.professional?.find(r=>r.kind==='stock-delivery-settings')?.parcel))
    missing();
  const valueOfGoods=moneyFor(data)(blank(declaredValue)?0:declaredValue,'قيمة البضائع',papers);
  return {...result,standalone:true,valueOfGoods,goodsCurrency:baseCurrency(data)};
}
