import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {generateStockCatalog} from '../scripts/stock-form-catalog.mjs';
import {customTargets} from '../public/stock-custom-fields.js';
import {stockForms,stockChildName} from '../public/stock-form-catalog.js';
import {itemDoctype,standardColumns} from '../public/stock-field-properties.js';

const read=file=>JSON.parse(readFileSync(file,'utf8'));
const byName=new Map(Object.entries(stockForms).map(([code,form])=>[form.name,code]));

test('لكل نوع مستند في فهرس المخازن نموذج واحد أو بنود تابعة لنموذج محدد',()=>{
  const codes=Object.keys(customTargets);
  assert.deepEqual(codes.slice(0,6),['stock-sales-order','stock-delivery-note','sale',
    'stock-purchase-order','stock-purchase-receipt','purchase']);
  const covered=codes.flatMap(code=>[customTargets[code],stockChildName(code)]).filter(Boolean);
  assert.equal(new Set(covered).size,covered.length);
  assert.equal(covered.length,Object.keys(stockForms).length);
  assert.deepEqual(new Set(covered),new Set(byName.keys()));
  const parity=read(new URL('../docs/stock-parity.json',import.meta.url));
  for (const [key] of parity.targets.filter(([key])=>key.startsWith('DocType:')))
    assert.ok(byName.has(key.slice(8)),key);
  for (const [code,form] of Object.entries(stockForms)) {
    assert.match(code,/^[a-z-]{1,50}$/);
    assert.equal(typeof form.child,'boolean');
    assert.equal(typeof form.single,'boolean');
    assert.ok(form.columns.name.key);
    if (form.child) for (const parent of form.parents)
      assert.ok(Object.values(stockForms[parent].columns).some(c=>c.table===form.name),code);
    if (form.itemCode) {
      assert.equal(stockForms[form.itemCode].child,true);
      assert.equal(form.columns[form.itemFieldname].table,itemDoctype(code));
      assert.equal(form.columns[form.itemFieldname].key,form.itemField);
    } else if (!form.child) assert.equal(itemDoctype(code),'');
  }
});

test('تفصل مفاتيح بيّاض بين رأس المستند وبنود المخزون المختلفة عن أسماء بنود التجارة',()=>{
  for (const [code,dt,key] of [
    ['stock-voucher','Stock Entry Detail','lines'],['stock-request','Material Request Item','lines'],
    ['stock-reconciliation','Stock Reconciliation Item','lines'],['stock-trip','Delivery Stop','refs'],
    ['stock-shipment','Shipment Parcel','parcels'],['stock-attribute','Item Attribute Value','options'],
    ['stock-quality-inspection-template','Item Quality Inspection Parameter','criteria'],
    ['stock-bom','BOM Item','lines'],['stock-workstation','Workstation Working Hour','shifts'],
  ]) {
    assert.equal(stockChildName(code),dt);
    assert.equal(stockForms[code].itemField,key);
  }
  assert.equal(standardColumns('stock-voucher',true).s_warehouse.key,'location');
  assert.equal(standardColumns('stock-voucher',true).t_warehouse.key,'to');
  assert.equal(standardColumns('stock-reconciliation',true).valuation_rate.key,'price');
  assert.equal(standardColumns('stock-price').price_list_rate.key,'rate');
  assert.equal(standardColumns('stock-warehouse').warehouse_name.key,'name');
  assert.equal(standardColumns('stock-brand').description.allowHide,true);
  assert.equal(standardColumns('sale').name.key,'ref');
  assert.deepEqual(standardColumns('stock-warehouse',true),{});
});

// CI needs no ERPNext checkout. When supplied, verify the complete catalogue
// against the operator's exact checkout without modifying generated files.
const root=process.env.ERPNEXT_STOCK_PATH;
if (root) test('مطابقة الأنواع الخمسة والأربعين والجداول الثلاثة والثلاثين مع شجرة ERPNext المحلية',()=>{
  const folder=join(root,'doctype');
  const docs=readdirSync(folder).map(dir=>join(folder,dir,dir+'.json')).filter(existsSync)
    .map(read).filter(row=>row.doctype==='DocType');
  assert.equal(docs.filter(d=>!d.istable).length,45);
  assert.equal(docs.filter(d=>d.istable).length,33);
  for (const doc of docs) {
    const form=stockForms[byName.get(doc.name)];
    assert.ok(form,doc.name);
    assert.equal(form.child,!!doc.istable,doc.name);
    assert.equal(form.single,!!doc.issingle,doc.name);
    for (const [key,column] of Object.entries(form.columns)) {
      if (key==='name') continue;
      const original=doc.fields.find(f=>f.fieldname===key);
      assert.equal(column.fieldtype,original.fieldtype);
      assert.equal(column.permlevel,original.permlevel ?? 0);
    }
  }
  const file=readFileSync(new URL('../public/stock-form-catalog.js',import.meta.url),'utf8');
  assert.equal(generateStockCatalog(root),file);
});
