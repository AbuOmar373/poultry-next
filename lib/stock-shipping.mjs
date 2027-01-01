import { code, date, fail, txt } from './engine.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { baseCurrency } from '../public/base-currency.js';
import { landedShares } from '../public/stock-reports.js';

const invalid = () => fail('راجع المستندات المختارة وحالة الشحنة أو رحلة التسليم.');
const text = (value, optional=false) => txt(value,'البيان',160,optional);
const active = (rows, kind) => rows.filter(r => r.kind === kind && !r.cancelled);

// Single-item packing slips use line 0. Returns can omit it or specify line 1.
const lineKey = (ref, lineNo) => JSON.stringify([ref, lineNo || 1]);
const externallyBooked = row => ['buying','booked','refunding'].includes(row.external?.status);

export function checkCarrierShipment(data, row, ledger, action) {
  if (row.cancelled || data.professional.some(r=>r.kind==='stock-trip' && !r.cancelled && r.refs.includes(row.code))) invalid();
  // A return after packing may make booked quantities stale. Never block
  // retrieving an existing label or requesting its refund on this ground.
  if (action==='buy' || action==='quote') checkShipping(data.professional,ledger().materialMoves,row.refs);
}

// Compare stock units, including fractional quantities and converted invoices.
// Check only the affected lines so a later return on an already delivered
// order cannot block unrelated shipments or invalidate the original delivery.
function checkQuantities(moves, selected, committed, day) {
  const balance = new Map(selected.map(row => [lineKey(row.ref,row.lineNo),0]));
  for (const move of moves) {
    if (day && move.date > day) continue;
    if (move.type !== 'sale' && !(move.type === 'return_item' && move.qty > 0)) continue;
    const key = lineKey(move.type === 'sale' ? move.ref : move.invoice, move.lineNo);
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
    if (move.type !== 'sale' || !selected.has(key)) continue;
    const bill = bills.get(move.ref);
    const parent = move.saleLineNo ?? move.lineNo ?? 1;
    const line = bill?.lines ? bill.lines[parent-1] : bill;
    if (!Number.isSafeInteger(line?.net) || move.qty >= 0) invalid();
    if (move.bundle && !allocated.has(move)) {
      const parts = bundles.get(lineKey(move.ref,parent));
      const valued = parts.some(p=>p.value);
      const shares = landedShares(line.net,'value',parts.map(p=>({value:valued ? -p.value : 1})));
      if (!shares) invalid();
      parts.forEach((part,index)=>allocated.set(part,shares[index]));
    }
    const qty = BigInt(-move.qty);
    total += (BigInt(allocated.get(move) ?? line.net) * BigInt(selected.get(key)) + qty / 2n) / qty;
    selected.delete(key);
  }
  if (selected.size || total > BigInt(Number.MAX_SAFE_INTEGER)) invalid();
  return Number(total);
}

function shipmentQuote(data, values, linked, ledger, settings) {
  const bad = () => fail('راجع قاعدة الشحن وقالب الطرد ورقم التتبع.');
  const lookup = (kind,key,version) => {
    if (!key) return;
    const master = data.professional.find(row=>row.kind===kind && row.code===key);
    if (!master || master.disabled || (version !== undefined && master.version !== version)) bad();
    return master;
  };
  const parcel = lookup('stock-shipment-parcel-template',values.parcel ?? settings?.parcel,values.parcelVersion);
  const rule = lookup('stock-shipping-rule',values.rule ?? settings?.rule,values.ruleVersion);
  const result = {};
  if (values.externalBooking === true) {
    if (!data.shippingConnection || values.carrier!=='EasyPost' || values.tracking) bad();
    result.externalBooking=true;
  } else if (settings?.requireTracking && !text(values.tracking,true)) bad();
  if (parcel) {
    const packages = linked.reduce((sum,row)=>sum+row.packages,0);
    const weight = packages * parcel.weight;
    if (!Number.isSafeInteger(weight)) bad();
    result.parcel = {...parcel,packages,totalWeight:weight};
  }
  if (rule) {
    if (rule.currency !== baseCurrency(data) || (rule.basis === 'weight' && !parcel)) bad();
    const value = rule.basis === 'net' ? shipmentNet(linked,ledger()) : result.parcel?.totalWeight;
    const band = rule.basis === 'fixed' ? rule :
      rule.bands.find(b=>value >= b.from && (b.to === null || value < b.to));
    if (!band) bad();
    result.shipping = { code:rule.code, name:rule.name, version:rule.version, basis:rule.basis,
      currency:rule.currency, amount:band.amount, ...(rule.basis !== 'fixed' && {value}) };
  }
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
      return {...previous,departed:day};
    }
    if (values.action === 'deliver' && previous.departed)
      return {...previous,delivered:day,receivedBy:text(values.receivedBy)};
    invalid();
  }
  if (values.action !== 'submit') invalid();
  const linked = select(rows,trip?'stock-shipment':'stock-packing',kind,values.refs,day);
  const fields = {date:day,refs:linked.map(row=>row.code),note:txt(values.note,'الملاحظة',500,true)};
  const settings = rows.find(row=>row.kind==='stock-delivery-settings');
  if (trip) return {...fields,driver:text(values.driver),vehicle:text(values.vehicle),
    ...(settings && {stopDelay:settings.stopDelay,instructions:settings.instructions})};
  const invoices = new Map(data.events.filter(e=>e.type==='sale' && !e.voided).map(e=>[e.ref,e]));
  const parties = new Set(linked.map(row=>invoices.get(row.ref)?.party));
  if (parties.has(undefined) || parties.size !== 1) fail('اختر فواتير بيع لعميل واحد.');
  checkShipping(rows,ledger().materialMoves,fields.refs,day);
  return {...fields,carrier:text(values.carrier || settings?.carrier),tracking:text(values.tracking,true),
    destination:text(values.destination),...shipmentQuote(data,values,linked,ledger,settings)};
}

export function shippingAt(row,end) {
  const projected = {...row};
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
