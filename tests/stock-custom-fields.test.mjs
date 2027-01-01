import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,date} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {stockCustomFields,stockCustomDefinition} from '../lib/stock-custom-fields.mjs';
import {customTargets,propertySetters,importCustomizations} from '../public/stock-custom-fields.js';
import {tradeTargets} from '../public/stock-field-access.js';
import {formSetters,importForm} from '../public/stock-field-properties.js';
import {renderCustomFields} from '../app/stock/_components/custom-fields.js';

const kind='stock-custom-fields',order='stock-purchase-order',receipt='stock-purchase-receipt';
const grade={fieldname:'custom_grade',label:'التصنيف',fieldtype:'Select',options:'A\nB',reqd:1};
const note={fieldname:'custom_note',label:'الملاحظات',fieldtype:'Small Text',
  depends_on:'eval:doc.custom_grade == "A"',mandatory_depends_on:'custom_grade',print_hide:1};
const marker={fieldname:'custom_locked',label:'الختم',fieldtype:'Int',default:'21',read_only:1};
const attributes={custom_grade:'A',custom_note:'وارد خاص',custom_locked:21};
const fields=[grade,note,marker];
const definition=(code,items=fields)=>({kind,version:1,code,...stockCustomDefinition({code,values:{fields:items}},{role:'owner'})});
const data={professional:[definition(order),definition(receipt),definition('purchase')]};

test('استيراد خصائص Frappe يقتصر على الحقول المخصصة في المستند المحدد',()=>{
  const setter={doctype:'Property Setter',doctype_or_field:'DocField',doc_type:'Purchase Order',
    field_name:'custom_grade',property:'label',value:'اسم جديد'};
  const updated=stockCustomDefinition({code:order,values:{doctype:'Purchase Order',custom_fields:fields,
    property_setters:[setter,{...setter,property:'reqd',value:'0'}]}},{role:'owner'});
  assert.equal(updated.fields[0].label,'اسم جديد');
  assert.equal(updated.fields[0].reqd,0);
  const exportRows=propertySetters(order,updated.fields);
  assert.equal(importCustomizations(order,exportRows,fields)[0].label,'اسم جديد');
  for (const bad of [{field_name:'party'},{property:'fieldtype'},{doctype_or_field:'DocType'},
    {doc_type:'Sales Invoice'},{property:'hidden',value:'yes'}])
    assert.equal(importCustomizations(order,[{...setter,...bad}],fields),undefined);
  assert.equal(importCustomizations(order,[setter,setter],fields),undefined);
});

test('شروط الحقول وقيمها المحمية والافتراضية تعاد على الخادم دون تشغيل النصوص',()=>{
  const save=(customFields,extra={})=>stockCustomFields(data,order,{customFields,...extra});
  for (const def of [
    [grade,grade],[note,grade],[{...grade,fieldname:'__proto__'}],[{...grade,fieldname:'custom_fields'}],
    [{...grade,dt:'Sales Invoice'}],[{...grade,fieldtype:'HTML'}],[{...grade,default:'C'}],
    [grade,{...note,depends_on:'eval:doc.custom_grade || window.alert(1)'}],
    [grade,{...note,depends_on:'eval:doc.custom_grade()'}],
    [grade,{...note,depends_on:'eval:doc.custom_grade == 1;'}],
  ]) assert.throws(()=>definition(order,def));
  assert.equal(tradeTargets.length,6);
  assert(tradeTargets.every(code=>Object.hasOwn(customTargets,code)));
  assert.throws(()=>save({custom_grade:'A'}));
  assert.throws(()=>save({custom_grade:'Z'}));
  assert.throws(()=>save({custom_grade:'B',other:'X'}));
  assert.throws(()=>save(attributes,{customFieldVersion:0}));
  const approved=save({...attributes,custom_locked:900});
  assert.deepEqual(approved.customFields,attributes);
  assert.deepEqual(save({...attributes,custom_grade:'B'}).customFields,{custom_grade:'B',custom_locked:21});
  assert.equal(stockCustomFields(data,order,{}, {previous:approved}).customFields.custom_note,'وارد خاص');
  const copied=sources=>stockCustomFields(data,receipt,{}, {sources});
  assert.deepEqual(copied([approved,approved]).customFields,attributes);
  assert.throws(()=>copied([approved,save({custom_grade:'B'})]));
  const other={professional:[definition(receipt,[{...grade,no_copy:1}])]};
  assert.throws(()=>stockCustomFields(other,receipt,{}, {sources:[approved]}));
  assert.equal(stockCustomFields(other,receipt,{}, {generated:true}).customFields.custom_grade,'');
  const detail=renderCustomFields({tr:s=>s,E:s=>String(s).replaceAll('<','&lt;')},save({...attributes,custom_note:'<script>'}));
  assert.match(detail,/stock-custom-private/);
  assert.doesNotMatch(detail,/<script>/);
});

test('التاريخ والوقت والنسبة والأعداد وحقل الاختيار الإلزامي تتبع نوع التعريف',()=>{
  for (const [fieldtype,valid,invalid] of [['Date','2025-02-28','2025-02-29'],['Time','14:23','24:00'],
    ['Percent',0,-1],['Int',-23,1.5],['Float',2.7,{}],['Currency',0.25,'NaN'],['Check',1,0],
    ['Text','قيمة','a'.repeat(2001)],['Data','دفعة','x\ny']]) {
    const farm={professional:[definition('sale',[{...grade,fieldtype}])]};
    const save=value=>stockCustomFields(farm,'sale',{customFields:{custom_grade:value}});
    assert.equal(save(valid).customFields.custom_grade,valid);
    assert.throws(()=>save(invalid));
  }
});

test('تخصيص المزرعة ينتقل من أمر الشراء إلى الإشعار والفاتورة المباشرة وفاتورة الاستلام ويحفظ السجل',async t=>{
  await isolate(t);
  await runMigrations();
  const {command,state,staff,post,api}=await stockFixture('custom-farm');
  await staff('accountant');
  await staff('warehouse');
  await command(kind,order,0,{fields},403,'accountant');
  await command(kind,order,0,{fields},403,'warehouse');
  for (const target of [order,receipt,'purchase']) await command(kind,target,0,{fields});
  await command(kind,order,0,{fields},409);
  const item={...feed,qty:4,price:10},party='مورد',doc={date,party,dueDate:date,action:'submit',lines:[item]};
  const draft=await command(order,'ORD',0,{...doc,action:'draft',customFields:{custom_grade:'A'}});
  assert.equal(draft.customFields.custom_grade,'A');
  await command(order,'ORD',1,{...doc,customFields:{custom_grade:'A'}},400);
  const submitted=await command(order,'ORD',1,{...doc,customFields:attributes,customFieldVersion:1},200,'accountant');
  assert.deepEqual(submitted.customFields,attributes);
  const bill=ref=>({date,action:'bill',ref,lines:[{index:0,qty:2}]});
  await command(order,'ORD',2,bill('DIRECT'));
  const received=await command(receipt,'REC',0,{date,party,action:'submit',order:'ORD',orderVersion:3,
    lines:[{...item,orderLine:0}]});
  assert.deepEqual(received.customFields,attributes);
  await command(receipt,'REC',1,bill('LINKED'));
  const quick={type:'purchase',ref:'QUICK',...feed,party,qty:2,price:10};
  await post(quick,400);
  await post({...quick,customFields:attributes});
  await post({...quick,customFields:attributes});
  await post({...quick,customFields:{custom_grade:'B'}},400);
  await post({...quick,ref:'FORGED',customFieldMeta:[],customFields:attributes},400);
  await post({...quick,ref:'PRIVATE',customFields:attributes},403,'warehouse');
  await post({...quick,ref:'WAREHOUSE'},201,'warehouse');
  const event={type:'purchase',date,ref:'PD',party,lines:[item],customFields:attributes};
  const saved=await api('accounting/purchase-draft',{action:'save',version:0,event},201);
  assert.equal((await state()).purchaseDrafts[0].customFields.custom_note,attributes.custom_note);
  await api('accounting/purchase-draft',{action:'submit',drafts:[{originalRef:'PD',version:saved.version}]});
  await command(kind,order,1,{fields:[]});
  const result=await state();
  assert.equal(result.stockRecords.find(r=>r.kind===order).customFieldMeta[0].label,grade.label);
  for (const ref of ['DIRECT','LINKED','QUICK','PD']) {
    assert.deepEqual(result.events.find(e=>e.ref===ref).customFields,attributes,ref);
    assert.deepEqual(result.invoices.find(i=>i.ref===ref).customFields,attributes,ref);
  }
  const restricted=JSON.stringify(await state('warehouse'));
  assert(!restricted.includes(kind));
  assert(!restricted.includes('customFields'));
  assert(!restricted.includes('وارد خاص'));
  const other=await stockFixture('custom-farm-b');
  assert(!(await other.state()).stockRecords.some(r=>r.kind===kind));
  await other.command(order,'ORD',0,doc);
});

const itemField={fieldname:'custom_quality',fieldtype:'Data',label:'درجة الجودة',reqd:1};
const samples={fieldname:'custom_samples',fieldtype:'Table',label:'عينات',options:'Quality Sample',reqd:1,
  fields:[{fieldname:'custom_result',fieldtype:'Percent',label:'النتيجة',reqd:1},
    {fieldname:'custom_private',fieldtype:'Data',label:'خاص',no_copy:1,print_hide:1}]};
const docFields={fields:[samples],items:[itemField],itemStandard:[{fieldname:'qty',label:'عدد الأكياس'},
  {fieldname:'description',label:'وصف البند',reqd:1}],standard:[{fieldname:'remarks',label:'مرجع العينة',reqd:1}]};
const rowValues=(quality='أ')=>({custom_quality:quality,description:'بند '+quality});
const sampleValues={custom_samples:[{custom_result:87,custom_private:'خاص'}]};
const incoming={...sampleValues,items:[rowValues()]};

test('تعريف الخصائص القياسية وبنود المستندات الستة يرفض تجاوز حقول الترحيل ويحفظ التسمية',async()=>{
  const {stockStandardValues}=await import('../lib/stock-custom-fields.mjs');
  for (const code of tradeTargets) {
    const doctype=customTargets[code];
    const setter={doctype_or_field:'DocField',doc_type:doctype,field_name:'remarks',property:'reqd',value:'1'};
    const define=values=>stockCustomDefinition({code,values},{role:'owner'});
    const schema=define({doctype,custom_fields:[{...itemField,dt:doctype+' Item'}],
      property_setters:[setter,{...setter,doc_type:doctype+' Item',field_name:'qty',property:'label',value:'عدد'}]});
    assert.equal(schema.itemStandard[0].label,'عدد');
    assert.equal(schema.items[0].fieldname,itemField.fieldname);
    const farm={professional:[{code,kind,version:1,...schema}]};
    assert.throws(()=>stockStandardValues(farm,code,{}));
    assert.throws(()=>stockCustomFields(farm,code,{lines:[{}]}));
    assert.throws(()=>define({property_setters:[{...setter,field_name:'name',property:'hidden'}]}));
    assert.throws(()=>define({standard:[{fieldname:'ignored',label:'غير صالح'}]}));
    assert.equal(define({items:[samples]}).items[0].fields[0].fieldname,'custom_result');
    assert.equal(define({fields:[{...samples,fields:[samples]}]}).fields[0].fields[0].fieldtype,'Table');
    const locked=define({standard:[{fieldname:'remarks',label:'مرجع',default:'ثابت',read_only:1}]});
    const local={professional:[{code,kind,version:1,...locked}]};
    assert.equal(stockStandardValues(local,code,{}).note,'ثابت');
    assert.throws(()=>stockStandardValues(local,code,{note:'تعديل'}));
    const values=stockCustomFields(farm,code,{lines:[{}],customFields:{items:[{custom_quality:'سليم'}]}});
    assert.equal(values.customFields.items[0].custom_quality,'سليم');
  }
});

test('الجداول الفرعية والفوترة الجزئية تعتمد رقم بند المصدر عند تكرار الصنف والتجميع',async t=>{
  await isolate(t);
  await runMigrations();
  const {command,state,api}=await stockFixture('custom-tables');
  for (const target of [order,receipt,'purchase']) await command(kind,target,0,docFields);
  const item={...feed,qty:4,price:10},party='مورد';
  const doc={date,party,dueDate:date,action:'submit',lines:[item,item],note:'عينة'};
  const customFields={...sampleValues,items:[rowValues('أ'),rowValues('ب')]};
  await command(order,'P',0,{...doc,customFields:incoming},400);
  await command(order,'P',0,{...doc,customFields:{...customFields,custom_samples:[]}},400);
  await command(order,'P',0,{...doc,customFields:{...customFields,custom_samples:[{custom_result:105}]}},400);
  await command(order,'P',0,{...doc,customFields:{...customFields,items:[rowValues(),{}]}},400);
  await command(order,'P',0,{...doc,customFields,note:''},400);
  await command(order,'P',0,{...doc,customFields});
  const bill={date,action:'bill',note:'عينة',lines:[{index:1,qty:1}],ref:'EARLY'};
  const early=await command(order,'P',1,bill);
  const direct=early.directInvoices[0].customFields;
  assert.equal(direct.items[0].custom_quality,'ب');
  assert.equal(direct.custom_samples[0].custom_private,'');
  const receive=index=>({...doc,order:'P',orderVersion:2,lines:[{...item,orderLine:index}]});
  const first=await command(receipt,'R1',0,receive(1));
  assert.deepEqual(first.customFields.items,[rowValues('ب')]);
  await command(receipt,'R2',0,receive(0));
  await command(receipt,'R1',1,{...bill,ref:'GROUP',lines:[{index:0,qty:1}],
    additional:[{code:'R2',version:1,lines:[{index:0,qty:1}]}]});
  const ledger=await state();
  const group=ledger.invoices.find(i=>i.ref==='GROUP');
  assert.deepEqual(group.customFields.items,[rowValues('ب'),rowValues('أ')]);
  assert.equal(group.customFields.custom_samples[0].custom_result,87);
  assert.match(renderCustomFields({tr:s=>s,E:String},group),/درجة الجودة/);
  const event={type:'purchase',date,ref:'D',party,lines:[item],customFields:incoming,note:'مرجع'};
  const saved=await api('accounting/purchase-draft',{action:'save',version:0,event},201);
  await api('accounting/purchase-draft',{action:'submit',drafts:[{originalRef:'D',version:saved.version}]});
  assert.deepEqual((await state()).events.find(e=>e.ref==='D').customFields,incoming);
  await command(kind,'purchase',1,{fields:[],items:[],standard:[],itemStandard:[]});
  assert.deepEqual((await state()).events.find(e=>e.ref==='D').customFields,incoming);
});

const child=(name,fields,props={})=>({fieldname:'custom_'+name,label:name,options:'Doc '+name,fieldtype:'Table',fields,...props});
const readings=child('readings',[
  {fieldname:'custom_lab',label:'المختبر',fieldtype:'Data',reqd:1},
  {fieldname:'custom_score',label:'النتيجة',fieldtype:'Percent',reqd:1,depends_on:'eval:parent.custom_quality == "OK"'},
  {fieldname:'custom_secret',label:'بصمة داخلية',fieldtype:'Data',no_copy:1,print_hide:1},
],{reqd:1});
const lots=child('lots',[grade,child('checks',[
  itemField,readings,
  {fieldname:'custom_review',label:'المراجع',fieldtype:'Data',mandatory_depends_on:'eval:doc.custom_readings.length >= 2'},
  child('private',[marker],{no_copy:1,print_hide:1}),
],{depends_on:'eval:doc.custom_grade == "A"',reqd:1})],{reqd:1});
const lot=(name='شمال')=>({custom_grade:'A',custom_checks:[{
  custom_quality:'OK',custom_readings:[{custom_lab:name,custom_score:87,custom_secret:'سري'}],
  custom_private:[{custom_locked:0}],
}]});
const nestedSchema={fields:[lots],items:[lots]};
const nestedValues={custom_lots:[lot(),{custom_grade:'B'}],items:[{custom_lots:[lot('جنوب')]}]};

test('تعريف متعدد المستويات من ملفات أنواع فرعية وتخصيص أعمدة المتفرعات بالمسار',()=>{
  const code=order,define=values=>stockCustomDefinition({code,values},{role:'owner'});
  const leaf={...grade,dt:'Inspect'};
  const outer={dt:'Purchase Order',fieldtype:'Table',options:'Batch',fieldname:'custom_batch',label:'دفعات'};
  const inner={...outer,dt:'Batch',options:'Inspect',fieldname:'custom_tests',label:'اختبارات'};
  const raw={doctype:'Purchase Order',custom_fields:[leaf,outer,inner],property_setters:[{
    doctype_or_field:'DocField',doc_type:'Inspect',field_name:'custom_grade',property:'label',value:'التقدير',
  }]};
  const schema=define(raw);
  assert.equal(schema.fields[0].fields[0].fields[0].label,'التقدير');
  const overrides=formSetters(code,schema);
  const label=overrides.find(s=>s.doc_type==='Inspect' && s.property==='label');
  assert.equal(label.field_path,'fields.custom_batch.custom_tests');
  const updated=stockCustomDefinition({code,values:{property_setters:[{...label,value:'نتيجة نهائية'}]}},{role:'owner'},schema);
  assert.equal(updated.fields[0].fields[0].fields[0].label,'نتيجة نهائية');
  assert.deepEqual(define({fields:schema.fields,property_setters:overrides}),schema);
  assert.equal(importForm(code,{...raw,custom_fields:[outer,inner,{...leaf,dt:'Orphan'}]}),undefined);
  assert.throws(()=>define({custom_fields:[outer,{...inner,options:'Batch'}]}));
  assert.throws(()=>define({fields:[{...grade,depends_on:'eval:parent.custom_x'}]}));
  assert.throws(()=>define({fields:[grade,{...note,depends_on:'eval:doc.custom_grade.length >= 1'}]}));
  assert.throws(()=>define({fields:[child('level',[{...grade,depends_on:'eval:parent.custom_future'}]),marker]}));
});

test('شروط كل صف وتصفية الأعمدة المحمية والتجميع لا تخلط القيم بين الفروع',()=>{
  const farm={professional:[order,receipt].map(code=>({code,kind,version:1,
    ...stockCustomDefinition({code,values:nestedSchema},{role:'owner'})}))};
  const values={lines:[{item:'F01'}],customFields:nestedValues};
  const save=input=>stockCustomFields(farm,order,input);
  const draft=save(values),saved=draft.customFields;
  assert.equal(saved.custom_lots[0].custom_checks[0].custom_private[0].custom_locked,21);
  assert.equal(saved.items[0].custom_lots[0].custom_checks[0].custom_readings[0].custom_lab,'جنوب');
  assert.equal(saved.custom_lots[1].custom_checks,undefined);
  const valid=structuredClone(values);
  const row=valid.customFields.custom_lots[0].custom_checks[0];
  row.custom_quality='تحت الفحص';
  assert.equal(save(valid).customFields.custom_lots[0].custom_checks[0].custom_readings[0].custom_score,undefined);
  row.custom_readings.push({custom_lab:'إعادة'});
  assert.throws(()=>save(valid));
  row.custom_review='فني';
  assert.equal(save(valid).customFields.custom_lots[0].custom_checks[0].custom_review,'فني');
  row.custom_readings[1].extra=true;
  assert.throws(()=>save(valid));
  const linked=stockCustomFields(farm,receipt,{lines:[{item:'F01',orderLine:0}]},{sources:[draft]});
  for (const v of [linked.customFields,linked.customFields.items[0]]) {
    const record=v.custom_lots[0].custom_checks[0];
    assert.equal(record.custom_readings[0].custom_secret,'');
    assert.deepEqual(record.custom_private,[]);
  }
  const restored=stockCustomFields(farm,order,{lines:[{}]},{previous:draft});
  assert.deepEqual(restored.customFields,saved);
  const detail=renderCustomFields({tr:s=>s,E:String},draft);
  assert.match(detail,/المختبر/);
  assert.match(detail,/شمال/);
  assert.match(detail,/جنوب/);
  assert.match(detail,/class="stock-custom-private">سري/);
  assert.doesNotMatch(detail,/\[object Object\]/);
});

test('حدود عمق الجداول وإجمالي الصفوف والخلايا والبايتات تشمل الرأس وجميع البنود',()=>{
  const define=fields=>definition(order,fields);
  const chain=n=>n?[child('box'+n,chain(n-1))]:[grade];
  assert.doesNotThrow(()=>define(chain(4)));
  assert.throws(()=>define(chain(5)));
  const columns=Array.from({length:12},(_,i)=>({...marker,fieldname:'custom_n'+i}));
  assert.throws(()=>define(Array.from({length:13},(_,i)=>child('group'+i,columns))));
  const group=child('group',[child('values',columns)]);
  const repeated=(count,fn)=>Array.from({length:count},fn);
  const rows=(outer,inner)=>repeated(outer,()=>({custom_values:repeated(inner,()=>({}))}));
  const schema={...define([group]),items:repeated(20,(_,i)=>({...marker,fieldname:'custom_x'+i}))};
  const save=(values,lines=[])=>stockCustomFields({professional:[schema]},order,{lines,customFields:{custom_group:values}});
  assert.doesNotThrow(()=>save(rows(9,30)));
  assert.throws(()=>save(rows(10,30)));
  assert.throws(()=>save(rows(1,31)));
  assert.throws(()=>save(rows(24,11),repeated(50,()=>({}))));
  const text={...itemField,fieldtype:'Text',default:'x'.repeat(2000)};
  const large=define([child('group',[child('values',[text])])]);
  assert.throws(()=>stockCustomFields({professional:[large]},order,{customFields:{custom_group:rows(10,25)}}));
});

test('تنتقل جداول البنود المتداخلة من المسودة إلى الإشعار ثم الفاتورة مع حجب بيانات المزرعة',async t=>{
  await isolate(t);
  await runMigrations();
  const {command,state,staff}=await stockFixture('custom-nested');
  await staff('warehouse');
  for (const target of [order,receipt,'purchase']) await command(kind,target,0,nestedSchema);
  const item={...feed,qty:4,price:10},party='مورد';
  const doc={date,party,dueDate:date,action:'draft',lines:[item]};
  const draft=await command(order,'ORD',0,{...doc,customFields:nestedValues});
  const submitted=await command(order,'ORD',1,{...doc,action:'submit'});
  assert.deepEqual(submitted.customFields,draft.customFields);
  const note=await command(receipt,'R',0,{date,party,action:'submit',order:'ORD',orderVersion:2,
    lines:[{...item,orderLine:0}]});
  assert.equal(note.customFields.custom_lots[0].custom_checks[0].custom_readings[0].custom_secret,'');
  await command(receipt,'R',1,{date,action:'bill',lines:[{index:0,qty:1}],ref:'INV'});
  await command(kind,'purchase',1,{fields:[],items:[]});
  const invoice=(await state()).invoices.find(i=>i.ref==='INV');
  assert.equal(invoice.customFields.items[0].custom_lots[0].custom_checks[0].custom_readings[0].custom_lab,'جنوب');
  assert.equal(invoice.customFields.custom_lots[0].custom_checks[0].custom_readings[0].custom_score,87);
  assert.doesNotMatch(JSON.stringify(await state('warehouse')),/custom_readings|custom_lots|سري|جنوب/);
});
