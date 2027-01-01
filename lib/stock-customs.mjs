import { fail, scale } from './engine.mjs';
import { shippingCountries } from '../public/shipping-countries.js';

const invalid=()=>fail('راجع البيان الجمركي وتفاصيل أصناف الطرد.');
const currencies=new Set(Intl.supportedValuesOf('currency'));
const contents=['merchandise','documents','gift','sample','returned_goods','other','humanitarian_donation','dangerous_goods'];
const restrictions=['none','other','quarantine','sanitary_phytosanitary_inspection'];

function text(raw,max,optional=false) {
  if (optional && raw==null) return '';
  if (typeof raw!=='string' || raw.length>max || /[\p{Cc}\p{Cf}]/u.test(raw) || !optional && !raw.trim()) invalid();
  return raw.trim();
}

function units(raw) {
  if (!['number','string'].includes(typeof raw) || !/^\d{1,10}(?:\.\d{1,3})?$/.test(String(raw)) || Number(raw)<=0) invalid();
  return scale(raw,3,'الكمية',false,9999999999999);
}

// Keep the audited declaration in user units. Only the transport adapter
// converts weights, once per customs line, for the enclosing shipment.
export function customsDeclaration(raw,parcel) {
  if (raw?.certify!==true || !Array.isArray(raw.items) || !raw.items.length || raw.items.length>100) invalid();
  const {contentsType,nonDelivery='return',restriction='none'}=raw;
  if (!contents.includes(contentsType) || !['return','abandon'].includes(nonDelivery) ||
      !restrictions.includes(restriction)) invalid();
  const currency=text(raw.currency,3).toUpperCase();
  if (!currencies.has(currency)) invalid();
  const signer=text(raw.signer,120);
  const explanation=text(raw.explanation,255,contentsType!=='other');
  const restrictionComments=restriction==='none'?'':text(raw.restrictionComments,255);
  const eelPfc=text(raw.eelPfc,80,true);
  let grams=0;
  const items=raw.items.map(row=>{
    const description=text(row?.description,160), code=text(row.code,50,true);
    const origin=text(row.origin,2).toUpperCase();
    if (!shippingCountries.has(origin)) invalid();
    const entered=text(row.tariff,20,contentsType==='documents');
    const tariff=entered.replaceAll('.','');
    if (entered && (!/^\d{6,12}$/.test(tariff) || !/^\d+(?:\.\d+)*$/.test(entered))) invalid();
    const weight=units(row.weight), qty=units(row.qty), value=units(row.value);
    grams+=weight;
    return {description,qty:qty/1000,weight:weight/1000,value:value/1000,origin,
      ...(code && {code}),...(tariff && {tariff})};
  });
  if (grams>units(parcel?.weight)) fail('وزن محتويات الطرد يتجاوز وزنه الإجمالي.');
  return {contentsType,nonDelivery,restriction,signer,certify:true,currency,items,
    ...(explanation && {explanation}),...(restrictionComments && {restrictionComments}),...(eelPfc && {eelPfc})};
}

export function easyPostCustoms(declaration) {
  const {contentsType,nonDelivery,restriction,signer,certify,currency,items,explanation,restrictionComments,eelPfc}=declaration;
  return {
    contents_type:contentsType,non_delivery_option:nonDelivery,restriction_type:restriction,
    customs_signer:signer,customs_certify:certify,
    ...(explanation && {contents_explanation:explanation}),
    ...(restrictionComments && {restriction_comments:restrictionComments}),
    ...(eelPfc && {eel_pfc:eelPfc}),
    customs_items:items.map(({description,qty,value,weight,tariff,origin,code})=>({
      description,quantity:qty,value,currency,origin_country:origin,
      // EasyPost takes total line weight in ounces truncated to thousandths.
      weight:Math.floor(Math.round(weight*1000)*1000/28.349523125)/1000,
      ...(tariff && {hs_tariff_number:tariff}),...(code && {code}),
    })),
  };
}
