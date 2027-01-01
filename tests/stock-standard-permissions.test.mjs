import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {date,feed,stockFixture} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {stockCustomDefinition,stockCustomFields,stockStandardValues} from '../lib/stock-custom-fields.mjs';
import {projectStockFields} from '../lib/stock-field-projection.mjs';
import {customTargets} from '../public/stock-custom-fields.js';
import {itemDoctype,formSetters,standardColumns} from '../public/stock-field-properties.js';
import {projectFieldDefinition,standardAccess,tradeTargets} from '../public/stock-field-access.js';

const kind='stock-custom-fields',order='stock-purchase-order',receipt='stock-purchase-receipt';
const privateNote={fieldname:'remarks',permlevel:1};
const privateBill={fieldname:'bill_no',accountant_access:'none'};
const description={fieldname:'description',permlevel:1,accountant_access:'none'};
const privateFields={standard:[privateNote],itemStandard:[description]};
const invoice={standard:[privateNote,privateBill],itemStandard:[description]};
const item={...feed,qty:4,price:10},party='مورد';
const doc={date,party,dueDate:date,action:'submit',lines:[item]};
const define=(code,values)=>({kind,code,version:1,...stockCustomDefinition({code,values},{role:'owner'})});
const privateValues={note:'classified-note',customFields:{items:[{description:'classified-description'}]}};
const noSecrets=record=>assert.doesNotMatch(JSON.stringify(record),/classified-/);
const setup=async(t,tenant)=>{
  await isolate(t);
  await runMigrations();
  const fixture=await stockFixture(tenant);
  await fixture.staff('accountant');
  return fixture;
};

test('تخصص أذونات DocField وProperty Setter الرأس والبنود وتمنع إخفاء القيم المالية المتكررة',()=>{
  for (const code of tradeTargets) {
    const setter={doctype_or_field:'DocField',doc_type:customTargets[code],field_name:'remarks',
      property:'permlevel',value:'1'};
    const spec=define(code,{property_setters:[setter,{...setter,doc_type:itemDoctype(code),
      field_name:'description',property:'accountant_access',value:'none'}]});
    const projected=projectFieldDefinition(spec,'accountant');
    assert.equal(projected.standard[0].role_hidden,1);
    assert.equal(projected.itemStandard[0].role_hidden,1);
    assert.equal(projected.role_fixed_items,1);
    assert.equal(standardAccess(spec.standard[0],'owner'),'write');
    assert.equal(standardAccess(spec.standard[0],'warehouse'),'none');
    assert.equal(standardAccess({},'warehouse'),'write');
    assert.equal(standardColumns(code,true).qty.allowHide,false);
    assert.deepEqual(define(code,{property_setters:formSetters(code,spec)}),spec);
    for (const field of [{fieldname:'name',accountant_access:'none'},{fieldname:'remarks',permlevel:1.5},
      {fieldname:'remarks',accountant_access:'admin'}]) assert.throws(()=>define(code,{standard:[field]}));
    assert.throws(()=>define(code,{itemStandard:[{fieldname:'qty',permlevel:3}]}));
    const core=define(code,{itemStandard:[{fieldname:'qty',permlevel:3,accountant_access:'read'}]});
    assert.equal(projectFieldDefinition(core,'accountant').role_document_read_only,1);
    assert.throws(()=>stockStandardValues({professional:[core],stockRole:'accountant'},code,doc),/صلاحية/);
    assert.equal(stockStandardValues({professional:[core],stockRole:'owner'},code,doc),doc);
  }
  const perms=[{role:'Accounts User',permlevel:0,read:1,write:1},{role:'Accounts User',permlevel:1,read:1}];
  const custom=define('purchase',{standard:[privateNote],custom_perms:perms});
  assert.equal(custom.standard[0].accountant_access,'read');
  assert.equal(projectFieldDefinition(custom,'accountant').standard[0].role_read_only,1);
});

test('دعم سقوف طلب المواد والجداول الأخرى ورفض البنود لنوع بلا جدول تابع',()=>{
  for (const [target,limit] of [[order,50],['stock-request',100],['stock-voucher',200]]) {
    const schema=define(target,{items:[{fieldname:'custom_metric',fieldtype:'Float',label:'وزن'}]});
    const read=count=>stockCustomFields({professional:[schema]},target,{lines:Array(count).fill(item)});
    assert.equal(read(limit).customFields.items.length,limit);
    assert.throws(()=>read(limit+1));
  }
  assert.throws(()=>define('stock-warehouse-type',{items:[{fieldname:'custom_a',fieldtype:'Data',label:'موقع'}]}));
  const target='stock-request',definition=define(target,{itemStandard:[description]});
  const raw={kind:target,code:'A',lines:[{item:'A',description:'classified-row'}]};
  noSecrets(projectStockFields(raw,[definition],'accountant'));
  assert.equal(projectStockFields(raw,[definition],'owner').lines[0].description,'classified-row');
  const reconciliation=define('stock-reconciliation',{standard:[privateNote]});
  for (const purpose of ['adjust','open_stock']) {
    const stockRecords=[{kind:'stock-voucher',purpose,note:'classified-count',lines:[{ref:'E'}]}];
    noSecrets(projectStockFields({stockRecords,events:[{type:purpose,ref:'E',note:'classified-count'}]},[reconciliation],'accountant'));
  }
});

test('تخفي الموافقات والمستندات المرتبطة والقيود والترجمات الملاحظات وأوصاف البنود في الحفظ وبعده',async t=>{
  const {command,state,api}=await setup(t,'standard-docs');
  for (const code of [order,receipt,'purchase']) await command(kind,code,0,code==='purchase'?invoice:privateFields);
  const rule={action:'save',target:order,operation:'submit',name:'اعتماد التوريد',steps:[{name:'مراجعة',role:'accountant'}]};
  await command('stock-approval-rule','RULE',0,rule);
  const draft=await command(order,'ORD',0,{...doc,action:'draft',...privateValues});
  assert.equal(draft.customFields.items[0].description,'classified-description');
  await command(order,'ORD',1,{...doc,note:'forged'},403,'accountant');
  await command(order,'ORD',1,{...doc,customFields:{items:[{description:'fake'}]}},403,'accountant');
  noSecrets(await command(order,'ORD',1,{...doc,action:'draft'},200,'accountant'));
  const original=(await state()).stockRecords.find(row=>row.kind===order);
  assert.equal(original.note,privateValues.note);
  assert.equal(original.customFields.items[0].description,'classified-description');
  const submitted=await command(order,'ORD',2,doc);
  assert.equal(submitted.status,'pending');
  noSecrets(await state('accountant'));
  noSecrets(await command('stock-approval',submitted.code,1,{action:'approve'},200,'accountant'));
  const bill=ref=>({date,ref,action:'bill',lines:[{index:0,qty:2}],supplierBill:'classified-bill-'+ref,note:'classified-'+ref});
  await command(order,'ORD',3,bill('DIRECT'));
  await command(receipt,'REC',0,{...doc,order:'ORD',orderVersion:4,lines:[{...item,orderLine:0}],note:'classified-receipt'});
  await command(receipt,'REC',1,bill('LINKED'));
  const finance=await state('accountant');
  noSecrets(finance);
  noSecrets(await api('translations',undefined,200,'accountant'));
  assert.match(JSON.stringify(await state()),/classified-receipt/);
  for (const code of [order,receipt,'purchase']) await command(kind,code,1,{fields:[],standard:[],itemStandard:[]});
  noSecrets(await state('accountant'));
  noSecrets(await api('translations',undefined,200,'accountant'));
});

test('تمنع المزرعة تعديل ملاحظة محمية عبر السجل والترجمة وتحجب النص السابق في التدقيق',async t=>{
  const {command,state,staff,api,post}=await setup(t,'standard-ledger');
  await staff('warehouse');
  const ref='QUICK';
  await post({ref,type:'purchase',...item,party,note:'classified-before',supplierBill:'classified-bill'});
  const {version}=(await state()).documentEdits[ref];
  const changes={ref,version,reason:'التحقق',changes:{note:'classified-after'}};
  await api('audit/edit',changes);
  await command(kind,'purchase',0,invoice);
  const financial=await state('accountant');
  noSecrets(financial);
  noSecrets(await state('warehouse'));
  assert(!financial.documentEdits[ref].fields.includes('note'));
  noSecrets(await api('translations',undefined,200,'accountant'));
  noSecrets(await api('audit',undefined,200,'accountant'));
  assert.match(JSON.stringify(await api('audit')),/classified-before/);
  await api('audit/edit',{...changes,version:financial.documentEdits[ref].version},403,'accountant');
  await api('input-text',{kind:'event',key:ref,fields:{note:'forged'}},403,'accountant');
  await api('translations',{kind:'event',key:ref,field:'note',values:{ar:'forged'},version:'x'},403,'accountant');
  await command(kind,'stock-voucher',0,{standard:[privateNote]});
  await command('stock-voucher','M1',0,{purpose:'transfer',action:'submit',date,location:'MAIN',to:'SILO',
    lines:[{item:feed.item,qty:1}],note:'classified-voucher'});
  noSecrets(await state('accountant'));
  noSecrets(await state('warehouse'));
});

test('تحتفظ فاتورة الشراء ببيانات المسودة، ويمنع تقييد حقل قياسي آخر تغيير الصنف والفوترة',async t=>{
  const {command,state,api,post}=await setup(t,'standard-draft');
  await command(kind,'purchase',0,invoice);
  const path='accounting/purchase-draft';
  const event={type:'purchase',ref:'PD',date,party,lines:[item],supplierBill:'classified-draft',...privateValues};
  const draft=await api(path,{event,version:0,action:'save'},201);
  const edit={version:draft.version,originalRef:'PD',action:'save'};
  await api(path,{...edit,event:{...event,supplierBill:'tampered'}},403,'accountant');
  const changed=await api(path,{...edit,event:{type:'purchase',ref:'PD',date,party,lines:[{...item,qty:2}]}},200,'accountant');
  noSecrets(changed);
  await api(path,{action:'submit',drafts:[{originalRef:'PD',version:changed.version}]},200,'accountant');
  const previous=(await state()).events.find(e=>e.ref==='PD');
  assert.equal(previous.note,'classified-note');
  assert.equal(previous.supplierBill,'classified-draft');
  assert.equal(previous.customFields.items[0].description,'classified-description');
  noSecrets(await state('accountant'));
  await command(kind,'purchase',1,{standard:[{fieldname:'supplier',accountant_access:'read'}],itemStandard:[]});
  await post({type:'purchase',ref:'Q',...item,party},403,'accountant');
  await post({type:'purchase',ref:'Q',...item,party});
  noSecrets(await state('accountant'));
});
