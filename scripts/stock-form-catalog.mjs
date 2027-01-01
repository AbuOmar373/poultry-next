// Generate metadata only. The deployed application never reads ERPNext sources.
import {readFileSync,writeFileSync,globSync} from 'node:fs';
import {basename,dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const read=path=>JSON.parse(readFileSync(path,'utf8'));
const projects=new URL('../docs/stock-parity.json',import.meta.url);
const target=new URL('../public/stock-form-catalog.js',import.meta.url);
const byName=(a,b)=>a<b?-1:a>b?1:0;
const trades=['Sales Order','Delivery Note','Sales Invoice','Purchase Order','Purchase Receipt','Purchase Invoice'];
const codes={
  'Sales Invoice':'sale','Purchase Invoice':'purchase','Stock Entry':'stock-voucher',
  'Item Alternative':'stock-alternative','Item Attribute':'stock-attribute','Item Price':'stock-price',
  'Item Reorder':'stock-reorder','Item Standard Cost':'stock-standard-cost','Landed Cost Voucher':'stock-landed-cost',
  'Material Request':'stock-request','Packing Slip':'stock-packing','Putaway Rule':'stock-putaway',
  'Quality Inspection':'stock-quality','Repost Item Valuation':'stock-repost','Serial and Batch Bundle':'stock-bundle',
  'Stock Closing Entry':'stock-closing','Delivery Trip':'stock-trip','Product Bundle':'stock-product',
  'Subcontracting Order':'stock-subcontract-order','Supplier Quotation':'stock-supplier-quote',
};
const code=name=>codes[name] || 'stock-'+name.toLowerCase().replace(/^stock /,'').replaceAll(' ','-');
// Only the main editable collection is folded into a parent's item fields.
// Secondary collections retain their own target, parent and permission scope.
const primary={
  ...Object.fromEntries([...trades,'Stock Entry','Stock Reconciliation','Material Request','Product Bundle',
    'Landed Cost Voucher','BOM','Packing Slip','Subcontracting Order','Supplier Quotation'].map(dt=>[dt,['items','lines']])),
  'Pick List':['locations','lines'],'Work Order':['required_items','lines'],
  'Delivery Trip':['delivery_stops','refs'],'Shipment':['shipment_parcel','parcels'],
  'Quality Inspection':['readings','readings'],'Quality Inspection Template':['item_quality_inspection_parameter','criteria'],
  'Item Attribute':['item_attribute_values','options'],'Item Lead Time':['supplier_lead_times','suppliers'],
  'Item Variant Settings':['fields','attributes'],'Price List':['countries','countries'],
  'Shipping Rule':['conditions','bands'],'Serial and Batch Bundle':['entries','serials'],
  'Job Card':['time_logs','logs'],'Routing':['operations','operations'],'Workstation':['working_hours','shifts'],
};
const external=['Product Bundle','BOM','Work Order','Workstation','Job Card','Routing','Supplier Quotation',
  'Subcontracting Order','Employee'];
const aliases={
  name:'code',posting_date:'date',transaction_date:'date',delivery_date:'dueDate',schedule_date:'dueDate',
  remarks:'note',item_code:'item',warehouse:'location',from_warehouse:'location',to_warehouse:'to',
  s_warehouse:'location',t_warehouse:'to',stock_uom:'unit',batch_no:'batch',serial_no:'serials',
  stock_entry_type:'entryType',material_request_type:'purpose',customer:'party',supplier:'party',rate:'price',
  bill_no:'supplierBill',price_list:'list',price_list_rate:'rate',valid_from:'from',valid_upto:'to',
  expiration_date:'expiry',quality_inspection_template:'template',discount_percentage:'discountRate',
  manufacturer_name:'name',brand_name:'name',warehouse_name:'name',item_group_name:'name',
  employee_name:'name',uom_name:'name',attribute_name:'name',parameter_name:'name',
  shipping_rule_type:'type',reference_name:'ref',inspection_type:'type',reference_type:'referenceType',
};
const overrides={
  sale:{name:'ref'},purchase:{name:'ref'},'stock-item':{item_code:'code',item_name:'name',
    item_group:'group',customs_tariff_number:'tariff'},
  'stock-batch':{batch_id:'code',expiry_date:'expiry'},
  'stock-warehouse':{parent_warehouse:'parent',phone_no:'phone',email_id:'email',
    address_line_1:'address',is_rejected_warehouse:'isRejected'},
  'stock-price':{uom:'unit'},'stock-alternative':{alternative_item_code:'alternative'},
  'stock-entry-detail':{basic_amount:'amount',basic_rate:'price',valuation_rate:'revaluationRate'},
  'stock-reconciliation':{set_warehouse:'location'},'stock-reconciliation-item':{valuation_rate:'price'},
  'stock-request':{schedule_date:'requiredBy'},'stock-reorder':{warehouse_reorder_level:'level',warehouse_reorder_qty:'orderQty'},
  'stock-standard-cost':{standard_rate:'rate',effective_date:'date'},
  'stock-quality-inspection-template':{quality_inspection_template_name:'name'},
  'stock-quality-inspection-parameter':{parameter:'name',parameter_group:'group'},
  'stock-item-quality-inspection-parameter':{specification:'parameter',min_value:'min',max_value:'max',
    value:'expected',acceptance_formula:'formula'},
  'stock-quality-inspection-reading':{specification:'parameter',min_value:'min',max_value:'max',acceptance_formula:'formula'},
  'stock-quality':{status:'result',report_date:'date',inspection_type:'inspectionType'},
  'stock-bom':{quantity:'qty',secondary_items:'secondary'},'stock-bom-item':{bom_no:'child'},
  'stock-delivery-stop':{delivery_note:'ref'},'stock-shipment':{awb_number:'tracking',parcel_template:'parcel'},
  'stock-packing':{delivery_note:'ref'},'stock-shipment-parcel-template':{parcel_template_name:'name'},
  'stock-shipping-rule':{label:'name',calculate_based_on:'basis',shipping_amount:'amount'},
  'stock-shipping-rule-condition':{from_value:'from',to_value:'to',shipping_amount:'amount'},
  'stock-putaway':{disable:'disabled'},'stock-brand':{brand:'name'},'stock-manufacturer':{short_name:'name',notes:'description'},
  'stock-item-manufacturer':{manufacturer_part_no:'partNumber'},'stock-uom-category':{category_name:'name'},
  'stock-item-group':{parent_item_group:'parent'},'stock-uom':{must_be_whole_number:'wholeUnit'},
  'stock-inventory-dimension':{dimension_name:'name',reqd:'mandatory',validate_negative_stock:'validateNegative'},
  'stock-workstation':{workstation_name:'name',production_capacity:'capacity',hour_rate:'rate'},
  'stock-workstation-working-hour':{start_time:'start',end_time:'end'},'stock-routing':{routing_name:'name'},
  'stock-job-card':{work_order:'order',workstation:'station',for_quantity:'qty',total_completed_qty:'completed'},
  'stock-job-card-time-log':{from_time:'start',to_time:'end',completed_qty:'qty'},
  'stock-bom-operation':{workstation:'station',time_in_mins:'minutes',sequence_id:'sequence'},
  'stock-work-order':{production_item:'item',bom_no:'bom'},'stock-work-order-item':{required_qty:'qty'},
  'stock-landed-cost':{distribute_charges_based_on:'method',taxes:'charges'},
  'stock-landed-cost-item':{receipt_document:'ref'},'stock-bundle':{voucher_no:'ref',total_qty:'qty'},
  'stock-supplier-quote':{supplier:'supplier',valid_till:'validUntil'},
  'stock-supplier-quotation-item':{rate:'rate'},'stock-subcontract-order':{supplier:'supplier'},
};
const layout=new Set(['Section Break','Tab Break','Column Break','Fold','Heading','HTML','Button','Image']);
function buildForm(doc,docs,parents) {
  const {name}=doc,id=code(name),child=!!doc.istable,single=!!doc.issingle;
  const form={name,child,single};
  if (child) {
    form.parents=parents.map(code);
    if (form.parents.length) form.parent=form.parents[0];
  }
  const [itemFieldname,itemField]=primary[name] ?? [];
  if (itemFieldname) {
    const item=docs.get(doc.fields.find(f=>f.fieldname===itemFieldname)?.options);
    if (!item?.istable) throw new Error('Missing child table for '+name);
    Object.assign(form,{itemCode:code(item.name),itemFieldname,itemField});
  }
  const columns={};
  for (const field of [{fieldname:'name',fieldtype:'Data',label:'ID'},...doc.fields]) {
    const {fieldname:key,fieldtype,type,label,permlevel=0}=field;
    if (!key || layout.has(fieldtype)) continue;
    const local=key===itemFieldname?itemField:overrides[id]?.[key] ?? aliases[key] ?? key.replace(/_([a-z])/g,(_,ch)=>ch.toUpperCase());
    const column={key:local,label:label || key,fieldtype:fieldtype || type,permlevel:Number(permlevel)};
    for (const prop of ['reqd','read_only','hidden','print_hide','mask']) if (field[prop]) column[prop]=1;
    // These local contact fields are kept on the master only. Ledger
    // identities and operational values shared by other records stay visible.
    const contact=id==='stock-warehouse' && ['phone','email','address','city'].includes(local) ||
      id==='stock-manufacturer' && ['fullName','country','website','description'].includes(local);
    if ((contact || ['remarks','description','bill_no'].includes(key)) && !field.reqd) column.allowHide=true;
    if (['Table','Table MultiSelect'].includes(fieldtype)) column.table=field.options;
    columns[key]=column;
  }
  form.columns=columns;
  return form;
}
export function generateStockCatalog(stockPath) {
  const base=dirname(resolve(stockPath));
  const docs=new Map(),stock=[];
  for (const file of globSync('*/doctype/*/*.json',{cwd:base}).sort(byName)) {
    if (basename(dirname(file))+'.json'!==basename(file)) continue;
    const doc=read(join(base,file));
    if (doc.doctype!=='DocType') continue;
    if (file.startsWith('stock/')) stock.push(doc.name);
    docs.set(doc.name,doc);
  }
  const mapped=read(projects).targets.filter(([key])=>key.startsWith('DocType:')).map(([key])=>key.slice(8));
  const selected=new Set([...trades,...stock,...mapped,...external]);
  if (!stock.length) throw new Error('Expected ERPNext stock/doctype JSON sources');
  for (const name of selected) {
    if (!docs.has(name)) throw new Error('No ERPNext DocType '+name);
    if (primary[name]) selected.add(docs.get(name).fields.find(f=>f.fieldname===primary[name][0])?.options);
  }
  const lines=[],seen=new Set();
  for (const name of selected) {
    const id=code(name);
    if (seen.has(id)) throw new Error('Duplicate local code '+id);
    seen.add(id);
    const parents=[...selected].filter(parent=>!docs.get(parent).istable &&
      docs.get(parent).fields.some(f=>f.fieldtype.startsWith('Table') && f.options===name));
    const form=buildForm(docs.get(name),docs,parents);
    const {columns,...meta}=form;
    lines.push('  '+JSON.stringify(id)+':'+JSON.stringify(meta).slice(0,-1)+',"columns":{');
    for (const [key,column] of Object.entries(columns)) lines.push('    '+JSON.stringify(key)+':'+JSON.stringify(column)+',');
    lines.push('  }},');
  }
  return [
    '// Generated by scripts/stock-form-catalog.mjs from ERPNext DocType metadata.',
    '// Keep workflow aliases and local field bindings in the generator.',
    'export const stockForms={',...lines,'};',
    'export const stockChildName=code=>stockForms[stockForms[code]?.itemCode]?.name ?? \'\';','',
  ].join('\n');
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const root=process.env.ERPNEXT_STOCK_PATH || process.argv[2];
  if (!root) throw new Error('Specify ERPNEXT_STOCK_PATH or pass the ERPNext stock directory');
  writeFileSync(target,generateStockCatalog(root));
}
