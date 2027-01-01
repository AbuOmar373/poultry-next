import { code, date, fail, scale, today, txt } from './engine.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { baseCurrency } from '../public/base-currency.js';
import { landedShares } from '../public/stock-reports.js';
import { shipmentIncoterms, shippingCountries } from '../public/shipping-countries.js';
import { redateRoute } from '../public/delivery-route.js';
import { shipmentParties } from './stock-shipment-parties.mjs';
import { saleMovement, saleReturnSource } from '../public/stock-products.js';
import { packingCustomer, shippingDocuments } from '../public/stock-party-address.js';
import { normalizeEmail } from './account-email.mjs';

const invalid = () => fail('راجع المستندات المختارة وحالة الشحنة أو رحلة التسليم.');
const text = (value, optional=false) => txt(value,'البيان',160,optional);
const active = (rows, kind) => rows.filter(r => r.kind === kind && !r.cancelled);
const validTime = value => typeof value==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

// Single-item packing slips use line 0. Returns can omit it or specify line 1.
const lineKey = (ref, lineNo) => JSON.stringify([ref, lineNo || 1]);
const externallyBooked = row => ['buying','booked','refunding'].includes(row.external?.status);

export function checkCarrierShipment(data, row, ledger, action) {
  if (row.cancelled || data.professional.some(r=>r.kind==='stock-trip' && !r.cancelled && r.refs.includes(row.code))) invalid();
  // A return after packing may make booked quantities stale. Never block
  // retrieving an existing label or requesting its refund on this ground.
  if (!row.standalone && (action==='buy' || action==='quote')) checkShipping(data.professional,ledger().materialMoves,row.refs);
}

// Compare stock units, including fractional quantities and converted invoices.
// Check only the affected lines so a later return on an already delivered
// order cannot block unrelated shipments or invalidate the original delivery.
function checkQuantities(moves, selected, committed, day) {
  const balance = new Map(selected.map(row => [lineKey(row.ref,row.lineNo),0]));
  for (const move of moves) {
    if (day && move.date > day) continue;
    const source=saleMovement(move) ? move : saleReturnSource(move);
    if (!source) continue;
    const key = lineKey(source.ref,source.lineNo);
    if (balance.has(key)) balance.set(key, balance.get(key) - move.qty);
  }
  for (const row of [...selected, ...committed]) {
    const key = lineKey(row.ref,row.lineNo);
    if (!balance.has(key)) continue;
    const left = balance.get(key) - row.qty;
    if (left < 0) fail('كمية التعبئة تتجاوز المتبقي بعد مرتجعات البيع.');
    balance.set(key,left);
  }
}

export function checkNewPacking(records, moves, record) {
  checkQuantities(moves,[record],active(records,'stock-packing'));
}

function checkShipping(rows, moves, refs, day) {
  const required = new Set(refs);
  const reserved = new Set(rows.filter(r=>r.kind === 'stock-shipment' &&
    (!r.cancelled || (r.date <= day && r.cancelledOn > day))).flatMap(r=>r.refs));
  const selected = [], committed = [];
  for (const row of rows) {
    if (row.kind !== 'stock-packing') continue;
    if (required.has(row.code)) selected.push(row);
    else if (reserved.has(row.code)) committed.push(row);
  }
  if (selected.length !== required.size || selected.some(r=>r.cancelled)) invalid();
  checkQuantities(moves,selected,committed,day);
}

// Each packing slip can belong to one active shipment and each shipment to
// one trip. The tenant transaction serializes selection and cancellation.
function select(rows, kind, parentKind, ids, day, current) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) invalid();
  const keys = ids.map(id=>code(id));
  if (new Set(keys).size !== keys.length) invalid();
  const used = new Set(rows.filter(r=>r.kind === parentKind && r.code !== current?.code &&
    (!r.cancelled || r.cancelledOn > day)).flatMap(r=>r.refs));
  const candidates = new Map(active(rows,kind).map(r=>[r.code,r]));
  return keys.map(key=>{
    const row = candidates.get(key);
    if (!row || row.date > day || used.has(key)) invalid();
    if (kind==='stock-shipment' && (row.externalBooking || externallyBooked(row))) invalid();
    return row;
  });
}

export function checkShipmentLink(rows, packing) {
  if (active(rows,'stock-shipment').some(r=>r.refs.includes(packing))) invalid();
}

// Price the selected portion of each invoiced line in company currency.
// Cost of goods sold is not the sale amount. Group split packs before rounding.
function shipmentNet(slips, ledger) {
  const selected = new Map();
  for (const slip of slips) {
    const key = lineKey(slip.ref,slip.lineNo);
    selected.set(key,(selected.get(key) ?? 0) + slip.qty);
  }
  const bills = new Map(ledger.invoices.map(bill=>[bill.ref,bill]));
  // A kit has a single invoice price, even when each component ships
  // separately. Allocate that price once in minor units by issue value.
  // Free components divide the net equally if every issue was costless.
  const bundles = new Map(), allocated = new Map();
  for (const move of ledger.materialMoves) if (move.type==='sale' && move.bundle) {
    const key = lineKey(move.ref,move.saleLineNo);
    if (!bundles.has(key)) bundles.set(key,[]);
    bundles.get(key).push(move);
  }
  let total = 0n;
  for (const move of ledger.materialMoves) {
    const key = lineKey(move.ref,move.lineNo);
    if (!saleMovement(move) || !selected.has(key)) continue;
    const bill = bills.get(move.ref);
    const parent = move.saleLineNo ?? move.lineNo ?? 1;
    const line = move.stockNote ? {net:move.deliveryValue} : bill?.lines ? bill.lines[parent-1] : bill;
    if (!Number.isSafeInteger(line?.net) || move.qty >= 0) return;
    if (move.bundle && line.net && !allocated.has(move)) {
      const parts = bundles.get(lineKey(move.ref,parent));
      const valued = parts.some(p=>p.value);
      const shares = landedShares(line.net,'value',parts.map(p=>({value:valued ? -p.value : 1})));
      if (!shares) return;
      parts.forEach((part,index)=>allocated.set(part,shares[index]));
    }
    const qty = BigInt(-move.qty);
    total += (BigInt(allocated.get(move) ?? line.net) * BigInt(selected.get(key)) + qty / 2n) / qty;
    selected.delete(key);
  }
  if (selected.size || total > BigInt(Number.MAX_SAFE_INTEGER)) return;
  return Number(total);
}

function shipmentDetails(values) {
  const {pickupType='',shipmentType='',incoterm='',pallets}=values;
  if (!['','self','pickup'].includes(pickupType) || !['','goods','documents'].includes(shipmentType) ||
      (incoterm!=='' && !shipmentIncoterms.includes(incoterm)) || (pallets!==undefined && typeof pallets!=='boolean') ||
      (pickupType==='self' && (values.pickupDate || values.pickupFrom || values.pickupTo)))
    fail('راجع بيانات الشحنة وطريقة تسليمها للناقل.');
  const contentDescription=txt(values.contentDescription,'البيان',255,true);
  return {...(pickupType && {pickupType}),...(shipmentType && {shipmentType}),...(incoterm && {incoterm}),
    ...(pallets!==undefined && {pallets}),...(contentDescription && {contentDescription})};
}

function shipmentQuote(data, values, linked, ledger, settings, documents) {
  const bad = () => fail('راجع قاعدة الشحن وقالب الطرد ورقم التتبع.');
  const lookup = (kind,key,version) => {
    if (!key) return;
    const master = data.professional.find(row=>row.kind===kind && row.code===key);
    if (!master || master.disabled || (version !== undefined && master.version !== version)) bad();
    return master;
  };
  const parcel = values.parcels===undefined &&
    lookup('stock-shipment-parcel-template',values.parcel ?? settings?.parcel,values.parcelVersion);
  const rule = lookup('stock-shipping-rule',values.rule ?? settings?.rule,values.ruleVersion);
  const result = {...shipmentDetails(values),...shipmentParties(data,values,linked,documents)};
  // Older slips may lack a usable invoice net. Only net-based pricing requires one.
  const valueOfGoods=result.standalone?result.valueOfGoods:shipmentNet(linked,ledger());
  if (valueOfGoods!==undefined) result.valueOfGoods=valueOfGoods;
  const country=result.destinationCountry || values.destinationCountry;
  if (country!==undefined && country!=='') {
    if (!shippingCountries.has(country)) bad();
    result.destinationCountry=country;
  }
  if (rule?.countries?.length && !rule.countries.includes(country))
    fail('دولة الوجهة غير مشمولة في قاعدة الشحن.');
  if (values.pickupDate || values.pickupFrom || values.pickupTo) {
    const {pickupDate,pickupFrom,pickupTo}=values;
    if (!pickupDate || date(pickupDate)<today() || pickupDate<values.date ||
        !validTime(pickupFrom) || !validTime(pickupTo) || pickupFrom>=pickupTo)
      fail('راجع تاريخ الاستلام ووقت بدايته ونهايته.');
    Object.assign(result,{pickupDate,pickupFrom,pickupTo});
  }
  if (values.externalBooking === true) {
    if (!data.shippingConnection || values.carrier!=='EasyPost' || values.tracking) bad();
    result.externalBooking=true;
  } else if (settings?.requireTracking && !text(values.tracking,true)) bad();
  if (values.parcels!==undefined) {
    const input=values.parcels;
    if (values.parcel || !Array.isArray(input) || !input.length || input.length>100) bad();
    let packages=0,totalWeight=0;
    const parcels=input.map(row=>{
      if (!Number.isInteger(row?.count) || row.count<1 || (packages+=row.count)>100) bad();
      const part={count:row.count};
      for (const key of ['length','width','height','weight']) {
        const units=scale(row[key],3,'الكمية',false,100000000);
        if (key==='weight') totalWeight+=units*row.count;
        part[key]=units/1000;
      }
      return part;
    });
    Object.assign(result,{parcels,packages,totalWeight});
  } else if (parcel) {
    const packages = result.standalone?1:linked.reduce((sum,row)=>sum+row.packages,0);
    const weight = packages * parcel.weight;
    if (!Number.isSafeInteger(weight)) bad();
    result.parcel = {...parcel,packages,totalWeight:weight};
  }
  if (result.standalone && !result.parcels && !result.parcel)
    fail('حدّد نوع الشحنة المستقلة وقيمة البضائع وأضف طردًا.');
  if (rule) {
    if (rule.currency !== baseCurrency(data) || (rule.basis === 'weight' && !parcel && !result.parcels)) bad();
    const value = rule.basis === 'net' ? valueOfGoods : result.totalWeight ?? result.parcel?.totalWeight;
    if (rule.basis==='net' && value===undefined) invalid();
    const band = rule.basis === 'fixed' ? rule :
      rule.bands.find(b=>value >= b.from && (b.to === null || value < b.to));
    if (!band) bad();
    result.shipping = { code:rule.code, name:rule.name, version:rule.version, basis:rule.basis,
      currency:rule.currency, amount:band.amount, ...(rule.basis !== 'fixed' && {value}) };
  }
  return result;
}

function confirmDelivery(rows,route,values,day) {
  select(rows,'stock-shipment','stock-trip',route.refs,day,route);
  const receivedBy=text(values.receivedBy);
  const receipts=route.receipts ?? [];
  if (values.action==='deliver') {
    if (receipts.length || values.shipment!==undefined) invalid();
    return {...route,delivered:day,receivedBy};
  }
  const shipment=code(values.shipment), {deliveryTime}=values;
  if (!route.refs.includes(shipment) || receipts.some(r=>r.shipment===shipment) ||
      !validTime(deliveryTime) || Date.parse(day+'T'+deliveryTime+':00+03:00')>Date.now())
    fail('راجع الشحنة المختارة ووقت تسليمها في هذه الرحلة.');
  const next=[...receipts,{shipment,date:day,deliveryTime,receivedBy}];
  const result={...route,receipts:next};
  // Receipts may be entered out of order. Keep the planned route intact.
  if (next.length===route.refs.length)
    result.delivered=next.reduce((last,r)=>r.date>last?r.date:last,day);
  return result;
}

export function stockShippingRecord({ kind, values }, data, previous, ledger) {
  const rows = data.professional;
  const day = date(values.date);
  validateInvoiceDate(data,day);
  const trip = kind === 'stock-trip';
  if (previous) {
    if (previous.cancelled || previous.delivered || externallyBooked(previous) || day < (previous.departed || previous.date)) invalid();
    if (values.action === 'cancel' && !previous.departed) {
      if (!trip && rows.some(r=>r.kind==='stock-trip' && (!r.cancelled || r.cancelledOn > day) &&
          r.refs.includes(previous.code))) invalid();
      return {...previous,cancelled:true,cancelledOn:day,reason:text(values.reason)};
    }
    if (!trip) invalid();
    if (values.action === 'dispatch' && !previous.departed) {
      const shipments = select(rows,'stock-shipment','stock-trip',previous.refs,day,previous);
      checkShipping(rows,ledger().materialMoves,shipments.flatMap(r=>r.refs),day);
      return {...previous,departed:day,...(previous.route && {route:redateRoute(previous.route,day)})};
    }
    if (previous.departed && ['deliver','deliverstop'].includes(values.action))
      return confirmDelivery(rows,previous,values,day);
    invalid();
  }
  if (values.action !== 'submit') invalid();
  const standalone=!trip && values.standalone===true;
  if (standalone && values.refs!==undefined && (!Array.isArray(values.refs) || values.refs.length)) invalid();
  const linked = standalone?[]:select(rows,trip?'stock-shipment':'stock-packing',kind,values.refs,day);
  const fields = {date:day,refs:linked.map(row=>row.code),note:txt(values.note,'الملاحظة',500,true)};
  const settings = rows.find(row=>row.kind==='stock-delivery-settings');
  if (trip) {
    const driverPhone=txt(values.driverPhone,'رقم الهاتف',32,true);
    if (driverPhone && (!/^[+() 0-9.-]+$/.test(driverPhone) || driverPhone.replace(/\D/g,'').length<5))
      fail('راجع رقم هاتف السائق.');
    return {...fields,driver:text(values.driver),vehicle:text(values.vehicle),
      ...(driverPhone && {driverPhone}),...(values.driverEmail && {driverEmail:normalizeEmail(values.driverEmail)}),
      ...(settings && {stopDelay:settings.stopDelay,instructions:settings.instructions})};
  }
  const documents = shippingDocuments(data);
  const parties = new Set(linked.map(row=>packingCustomer(documents,row.ref)));
  if (!standalone && (parties.has(undefined) || parties.size !== 1)) fail('اختر فواتير بيع لعميل واحد.');
  if (!standalone) checkShipping(rows,ledger().materialMoves,fields.refs,day);
  const details=shipmentQuote(data,values,linked,ledger,settings,documents);
  return {...fields,carrier:text(values.carrier || settings?.carrier),tracking:text(values.tracking,true),
    destination:text(values.destination || details.deliveryParty?.city),...details};
}

export function shippingAt(row,end) {
  const projected = {...row};
  if (row.receipts) {
    const receipts=row.receipts.filter(r=>r.date<=end);
    if (receipts.length) projected.receipts=receipts;
    else delete projected.receipts;
  }
  if (row.departed > end) delete projected.departed;
  if (row.delivered > end) {
    delete projected.delivered;
    delete projected.receivedBy;
  }
  if (row.cancelledOn > end) {
    delete projected.cancelled;
    delete projected.cancelledOn;
    delete projected.reason;
  }
  return projected;
}
