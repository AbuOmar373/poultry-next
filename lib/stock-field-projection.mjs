import {projectCustomFields,projectFieldDefinition,standardAccess} from '../public/stock-field-access.js';
import {customTargets} from '../public/stock-custom-fields.js';
import {standardColumns} from '../public/stock-field-properties.js';
import {stockForms} from '../public/stock-form-catalog.js';

const targetOf=(row,hint)=>row.customFieldTarget ||
  (row.kind==='stock-voucher' && ['adjust','open_stock'].includes(row.purpose)?'stock-reconciliation':
    Object.hasOwn(customTargets,row.type)?row.type:
    Object.hasOwn(customTargets,row.kind)?row.kind:
    row.postedStockNote?.kind || (row.side==='ar'?'sale':row.side==='ap'?'purchase':hint));
const invoiceOf=target=>target==='stock-purchase-order' || target==='stock-purchase-receipt'?'purchase':
  target==='stock-sales-order' || target==='stock-delivery-note'?'sale':undefined;

function standardPermissions(schemas,role,professional,events) {
  const live=new Map(),byRef=new Map(),byDocument=new Map(),columns=new Map();
  function restrictions(target,fields) {
    const mask=new Set();
    for (const field of fields) {
      if (standardAccess(field,role)!=='none') continue;
      const key=target+':'+!!field.item;
      if (!columns.has(key)) columns.set(key,standardColumns(target,!!field.item));
      const spec=columns.get(key)[field.fieldname];
      if (spec?.allowHide) mask.add((field.item?'items.':'')+spec.key);
    }
    return mask;
  }
  for (const [target,schema] of schemas) {
    const mask=restrictions(target,[...(schema.standard ?? []),...(schema.itemStandard ?? []).map(f=>({...f,item:true}))]);
    if (mask.size) live.set(target,mask);
  }
  function snapshot(row,target) {
    if (!Array.isArray(row.customFieldMeta)) return [];
    return restrictions(target,row.customFieldMeta.filter(f=>f.fieldtype==='Standard'));
  }
  function remember(map,key,fields) {
    if (!key || !fields.size) return;
    if (!map.has(key)) map.set(key,new Set());
    for (const field of fields) map.get(key).add(field);
  }
  function index(row,target=targetOf(row)) {
    const mask=new Set([...(live.get(target) ?? []),...snapshot(row,target)]);
    if (row.code) remember(byDocument,target+':'+row.code,mask);
    remember(byRef,row.ref,mask);
    // Receipt, rejection, issue and transit entries duplicate the source
    // note under movement references, including on the warehouse ledger.
    if (mask.has('note') && ['stock-purchase-receipt','stock-delivery-note','stock-voucher','stock-reconciliation'].includes(target)) {
      const note=new Set(['note']);
      for (const line of row.lines ?? []) for (const ref of [line.ref,line.rejectedRef,line.receipt]) remember(byRef,ref,note);
      for (const ret of row.returns ?? []) for (const line of ret.lines ?? []) remember(byRef,line.ref,note);
    }
    const child=invoiceOf(target);
    if (child) for (const doc of row.directInvoices ?? row.invoices ?? []) index(doc,child);
  }
  for (const row of professional) if (Object.hasOwn(customTargets,row.kind)) index(row);
  for (const row of events) {
    const marker=row.postedStockNote;
    if (marker) remember(byRef,row.ref,byDocument.get(marker.kind+':'+marker.code) ?? new Set());
    index(row);
  }
  return function hidden(row,target) {
    const mask=new Set([...(live.get(target) ?? []),...snapshot(row,target),...(byRef.get(row.ref) ?? [])]);
    const include=(key,code)=>{
      for (const field of byDocument.get(key+':'+code) ?? []) mask.add(field);
      for (const field of live.get(key) ?? []) mask.add(field);
    };
    if (row.code) include(target,row.code);
    // Approval effects can contain both the parent note and bill number.
    if (row.kind && target!==row.kind && row.kind!=='stock-voucher') include(row.kind,row.code);
    if (row.action==='bill') include(invoiceOf(row.kind),row.ref);
    if (row.postedStockNote) include(row.postedStockNote.kind,row.postedStockNote.code);
    return mask;
  };
}

// Responses may carry a copy of one invoice in several places, including
// originals of voided events, nested invoices and approval simulations.
// Filter every copy using both the live grants and the posting snapshot.
export function projectStockFields(value,definitions,role,professional=value?.stockRecords ?? [],events=value?.events ?? []) {
  if (role==='owner' || !value || typeof value!=='object') return value;
  const schemas=new Map(definitions.filter(r=>r.kind==='stock-custom-fields').map(r=>[r.code,r]));
  const hidden=standardPermissions(schemas,role,professional,events);
  function walk(source,hint,denied) {
    if (!source || typeof source!=='object') return source;
    if (Array.isArray(source)) return source.map(r=>walk(r,hint,denied));
    if (Object.getPrototypeOf(source)!==Object.prototype) return source;
    if (source.kind==='stock-custom-fields') return projectFieldDefinition(source,role);
    const target=targetOf(source,hint);
    const mask=hidden(source,target);
    const child=invoiceOf(target);
    const record=source.customFields || source.customFieldMeta || source.customSignature
      ? projectCustomFields(source,schemas.get(target),role):source;
    const visible={...record};
    for (const key of denied ?? []) delete visible[key];
    for (const key of mask) if (!key.startsWith('items.')) delete visible[key];
    const itemMask=[...mask].filter(key=>key.startsWith('items.')).map(key=>key.slice(6));
    for (const [key,item] of Object.entries(visible)) {
      if (key==='customFields' || key==='customFieldMeta' || !item || typeof item!=='object') continue;
      const next=source===value && (key==='items' || key==='inventory')?'stock-item':
        source===value && key==='units'?'stock-uom':
        ['directInvoices','invoices'].includes(key)?child:
        ['purchaseDrafts','cancelledPurchases'].includes(key)?'purchase':
        ['salesDrafts','cancelledSales'].includes(key)?'sale':undefined;
      const rows=key==='lines' || key===stockForms[target]?.itemField;
      visible[key]=walk(item,next,rows?itemMask:key==='textOrigins'?mask:undefined);
    }
    if (source.action==='edit' && source.edit?.changes) {
      const blocked=hidden(source.edit,targetOf(source.edit));
      const changes=visible.edit.changes.filter(change=>!blocked.has(change.field));
      if (changes.length!==visible.edit.changes.length) {
        visible.edit.changes=changes;
        // The localized summary also contains before and after values.
        visible.detail=source.edit.ref;
      }
    }
    return visible;
  }
  return walk(value);
}
