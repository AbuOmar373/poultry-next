import assert from 'node:assert/strict';
import test from 'node:test';
import {runMigrations} from '../lib/database.mjs';
import {stockFixture,feed,date} from './fixtures/stock-api.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {customTargets} from '../public/stock-custom-fields.js';
import {stockForms,stockChildName} from '../public/stock-form-catalog.js';

const kind='stock-custom-fields',document='stock-request';
const grade={fieldname:'custom_grade',label:'Grade',fieldtype:'Data',reqd:1};
const header={custom_grade:'A'},lines=[{...feed,qty:2}];
const item={fieldname:'custom_cert',label:'Certificate',fieldtype:'Data',reqd:1};
const doc={purpose:'purchase',date,action:'submit',lines};
const customs={customFields:{...header,items:[{custom_cert:'C-10'}]},customFieldVersion:1};
async function setup(t,farm) {
  await isolate(t);
  await runMigrations();
  return stockFixture(farm);
}

test('تخضع طلبات المواد وبنودها للشروط والنسخ مع احتفاظ الإلغاء بقيم حقول الطلب',async t=>{
  const {state,staff,command,request}=await setup(t,'schema-request');
  await staff('warehouse');
  await command(kind,document,0,{fields:[grade],items:[item]});
  await request('A',0,doc,400);
  await request('A',0,{...doc,customFields:header},400);
  await request('A',0,{...doc,...customs,customFieldVersion:0},400);
  await request('A',0,{...doc,...customs},403,'warehouse');
  const draft=await request('A',0,{...doc,action:'draft'});
  assert.equal(draft.customFieldTarget,document);
  const posted=await request('A',1,{...doc,...customs});
  assert.deepEqual(posted.customFields,customs.customFields);
  assert.equal(posted.customFieldMeta.find(f=>f.fieldname==='items').fields[0].fieldname,'custom_cert');
  await request('A',2,{action:'cancel',reason:'تعديل',...customs},400);
  const cancelled=await request('A',2,{action:'cancel',reason:'تعديل'});
  assert.deepEqual(cancelled.customFields,posted.customFields);
  assert.doesNotMatch(JSON.stringify(await state('warehouse')),/custom_cert|C-10/);
});

test('تمييز قيد المخزون والجرد في رقم السند الواحد دون خلط تعريفات البنود',async t=>{
  const {command,post,state}=await setup(t,'schema-voucher');
  const save=(id,values,status)=>command('stock-voucher',id,0,values,status);
  await command(kind,'stock-voucher',0,{fields:[grade],items:[item]});
  await command(kind,'stock-reconciliation',0,{fields:[{...grade,fieldname:'custom_count'}]});
  await post({type:'purchase',...feed,qty:8,party:'مورد',price:10,ref:'SUPPLY'});
  const form={purpose:'transfer',action:'submit',date,location:'MAIN',to:'SILO',lines:[{item:'F01',qty:1}]};
  await save('M1',form,400);
  const posted=await save('M1',{...form,...customs});
  assert.equal(posted.customFieldTarget,'stock-voucher');
  assert.equal(posted.customFields.items[0].custom_cert,'C-10');
  const count={action:'draft',date,purpose:'adjust',location:'MAIN',note:'جرد',lines:[{item:'F01',qty:4}]};
  await save('COUNT',{...count,...customs},400);
  const draft=await save('COUNT',{...count,customFields:{custom_count:'Cycle'}});
  assert.equal(draft.customFieldTarget,'stock-reconciliation');
  assert.equal((await state()).stockRecords.find(r=>r.code==='COUNT').customFields.custom_count,'Cycle');
});

test('أذونات الحقول القياسية تطبق على نوع المستودع وتمنع التغيير المباشر وتحتفظ بالقيمة المحجوبة',async t=>{
  const {state,staff,command}=await setup(t,'schema-master');
  const target='stock-warehouse-type';
  await staff('accountant');
  const schema={fields:[grade],standard:[{fieldname:'description',permlevel:1,accountant_access:'none'}]};
  await command(kind,target,0,schema);
  const master={name:'N',description:'owner-confidential',customFields:header};
  await command(target,'A',0,master);
  const other=await state('accountant');
  assert.doesNotMatch(JSON.stringify(other),/owner-confidential/);
  await command(target,'A',1,{...master,description:'change'},403,'accountant');
  const edit=await command(target,'A',1,{name:'N2',customFields:{custom_grade:'B'}},200,'accountant');
  assert.doesNotMatch(JSON.stringify(edit),/owner-confidential/);
  const visible=(await state()).stockRecords.find(r=>r.kind===target);
  assert.equal(visible.description,master.description);
  assert.equal(visible.customFields.custom_grade,'B');
  await command(kind,target,1,{standard:[{fieldname:'description',accountant_access:'read'}]});
  assert.doesNotMatch(JSON.stringify(await state('accountant')),/owner-confidential/);
});

test('إعدادات الخادم وحقول المستودع لا تتجاوزها المفاتيح المزورة ولا تؤثر في المزارع الأخرى',async t=>{
  const {command,state}=await setup(t,'schema-scope');
  await command(kind,'stock-warehouse',0,{fields:[grade]});
  const warehouse={name:'North',isGroup:true,customFields:header};
  await command('stock-warehouse','W',0,{...warehouse,customFieldMeta:[]},400);
  await command('stock-warehouse','W',0,warehouse);
  const other=await stockFixture('schema-other');
  await other.command('stock-warehouse','W',0,{name:'Other',isGroup:true});
  assert.equal((await other.state()).stockRecords.find(r=>r.code==='W').customFields,undefined);
  assert.deepEqual((await state()).stockRecords.find(r=>r.code==='W').customFields,header);
});

test('كل نوع في فهرس المخزون متاح مباشرة أو كبنود أصل ويمكن حفظ تخصيصاته',async t=>{
  const {command,state}=await setup(t,'schema-wide');
  const available=new Set();
  for (const [code,name] of Object.entries(customTargets)) {
    available.add(name);
    const child=stockChildName(code);
    if (child) available.add(child);
    await command(kind,code,0,{fields:[{...grade,dt:name}],...(child && {items:[{...item,dt:child}]})});
  }
  assert.deepEqual([...available].sort(),Object.values(stockForms).map(f=>f.name).sort());
  assert.equal((await state()).stockRecords.filter(r=>r.kind===kind).length,Object.keys(customTargets).length);
});

test('حماية بيانات اتصال المستودع في الشاشة والواجهة عند تعديل الاسم وإبقاء الملف المرفق',async t=>{
  const {api,command,state,staff}=await setup(t,'warehouse-phone');
  await staff('accountant');
  const target='stock-warehouse';
  const definition={standard:[
    {fieldname:'phone_no',accountant_access:'none'},
    {fieldname:'email_id',accountant_access:'read'},
  ],fields:[{fieldname:'custom_plan',fieldtype:'Attach',label:'مخطط',permlevel:1}]};
  await command(kind,target,0,definition);
  const file=await api('inventory/attachments',{name:'floor.pdf',data:Buffer.from('%PDF-1.4\n%%EOF').toString('base64'),
    target,field:'fields.custom_plan'},201);
  const source={name:'North',phone:'+966500001234',email:'north@example.test',customFields:{custom_plan:file.id}};
  await command(target,'W',0,source);
  const lookup=async role=>(await state(role)).stockRecords.find(r=>r.kind===target && r.code==='W');
  const visible=await lookup('accountant');
  assert.equal(visible.phone,undefined);
  assert.equal(visible.email,source.email);
  assert.ok(!JSON.stringify(visible).includes(file.id));
  await api('inventory/attachments?id='+file.id,undefined,400,'accountant');
  const change={name:'West',originalName:'North',email:source.email};
  await command(target,'W',1,{...change,phone:'123456'},403,'accountant');
  await command(target,'W',1,{...change,email:'alt@example.test'},403,'accountant');
  const updated=await command(target,'W',1,change,200,'accountant');
  assert.equal(updated.phone,undefined);
  assert.equal((await lookup()).phone,source.phone);
  assert.equal((await lookup()).customFields.custom_plan,file.id);
});

test('تقييد كمية بند طلب المواد يترك الملاحظات قابلة للتعديل دون استبدال البند أو حذفه',async t=>{
  const {staff,command,request,state}=await setup(t,'request-qty');
  await staff('accountant');
  await command(kind,document,0,{itemStandard:[{fieldname:'qty',accountant_access:'read'}]});
  const draft={...doc,action:'draft'};
  await request('A',0,draft);
  await request('A',1,{...draft,lines:[{...feed,qty:3}]},403,'accountant');
  const other=(await state()).inventory.find(r=>r.code!==feed.item);
  await request('A',1,{...draft,lines:[{...feed,item:other.code,qty:2}]},403,'accountant');
  const updated=await request('A',1,{...draft,note:'صحيح'},200,'accountant');
  assert.equal(updated.note,'صحيح');
  assert.equal(Number(updated.lines[0].qty),2);
});

test('تحمي صلاحيات الوصف بطاقة الصنف ووحدة القياس عند الإدخال من شاشة البيانات الأساسية',async t=>{
  const {staff,command,state,api}=await setup(t,'master-desc');
  await staff('accountant');
  const access={standard:[{fieldname:'description',accountant_access:'none'}]};
  for (const code of ['stock-item','stock-uom']) await command(kind,code,0,access);
  const master=(type,value,status=201,role='owner',originalCode)=>api('master',{kind:type,value,originalCode},status,role);
  const unit=await master('unit',{name:'وحدة خاصة',description:'secret-UOM-A'});
  const item={code:'STK',name:'صنف خاص',group:'other',unit:unit.name};
  await master('item',{...item,description:'secret-SKU-A'});
  const accountant=await state('accountant');
  assert.ok(!JSON.stringify(accountant).includes('secret-SKU-A'));
  assert.ok(!JSON.stringify(accountant).includes('secret-UOM-A'));
  await master('item',{...item,code:'ATTEMPT',description:'forged'},403,'accountant');
  await master('item',{...item,description:'altered'},403,'accountant',item.code);
  const changed=await master('item',{...item,weightUom:unit.name},200,'accountant',item.code);
  assert.ok(!JSON.stringify(changed).includes('secret-SKU-A'));
  assert.equal((await state()).items.find(i=>i.code==='STK').description,'secret-SKU-A');
  const before=accountant.units.find(u=>u.code===unit.code);
  await master('unit',{...before,description:'altered'},403,'accountant',unit.code);
  const saved=await master('unit',{...before,symbol:'س'},200,'accountant',unit.code);
  assert.ok(!JSON.stringify(saved).includes('secret-UOM-A'));
  assert.equal((await state()).units.find(u=>u.code===unit.code).description,'secret-UOM-A');
});

test('تطبق صلاحية اسم المستودع على الدليل والترجمة والإدخال السريع',async t=>{
  const {staff,command,api}=await setup(t,'private-warehouse');
  await staff('accountant');
  await command(kind,'stock-warehouse',0,{standard:[{fieldname:'warehouse_name',accountant_access:'read'}]});
  await command('stock-warehouse','SILO',0,{name:'نقل',originalName:'الصومعة'},403,'accountant');
  await api('locations',{code:'STORE',name:'نقل'},403,'accountant');
  await api('input-text',{kind:'location',key:'SILO',fields:{name:'نقل'}},403,'accountant');
  await command('stock-warehouse','SILO',0,{name:'الصومعة',originalName:'الصومعة',city:'جدة'},200,'accountant');
});
