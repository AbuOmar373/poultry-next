import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,feed,date} from './fixtures/stock-api.mjs';
import {runMigrations} from '../lib/database.mjs';
import {stockCustomFields,stockCustomDefinition} from '../lib/stock-custom-fields.mjs';
import {customAccess,projectCustomFields,projectFieldDefinition} from '../public/stock-field-access.js';
import {formSetters} from '../public/stock-field-properties.js';

const kind='stock-custom-fields',order='stock-purchase-order',receipt='stock-purchase-receipt';
const define=(values,code=order)=>({kind,code,version:1,...stockCustomDefinition({code,values},{role:'owner'})});
const field=(name,properties={})=>({fieldname:'custom_'+name,label:name,fieldtype:'Data',...properties});
const privateField=field('confidential',{permlevel:1,default:'private-default'});
const shared=field('grade');
const stamp=field('stamp',{permlevel:5,accountant_access:'read',default:'stamp-default'});
const table=field('samples',{fieldtype:'Table',options:'Sample',fields:[privateField,shared,stamp]});
const nested=field('lots',{fieldtype:'Table',options:'Lot',fields:[table,shared]});
const schema={fields:[shared,privateField,stamp,nested],items:[privateField,table,shared]};
const values={custom_grade:'old',custom_confidential:'secret-a',custom_stamp:'owner stamp',
  custom_lots:[{custom_samples:[{custom_confidential:'secret-b',custom_stamp:'owner seal',custom_grade:'95'}],custom_grade:'B'}],
  items:[{custom_confidential:'secret-c',custom_samples:[{custom_confidential:'secret-d',custom_grade:'80'}]}]};
const edits={custom_grade:'new',custom_lots:[{custom_samples:[{custom_grade:'96'}]}],
  items:[{custom_grade:'A',custom_samples:[{custom_grade:'81'}]}]};
const item={...feed,qty:4,price:10};
const doc={date,dueDate:date,party:'مورد',lines:[item],action:'draft'};
function noSecrets(data) {
  assert.doesNotMatch(JSON.stringify(data),/custom_confidential|secret-[abcd]|private-default/);
}
const denied=/صلاحية/;

test('تدعم خصائص Frappe مستويات الصلاحية وأذونات النوع وتحجب الأدوار المشروطة والحقول المقنّعة',()=>{
  const row={parent:'Purchase Order',role:'Accounts User',read:1,write:1,permlevel:0};
  const input={custom_fields:[shared,privateField,stamp,table],custom_perms:[row,
    {...row,permlevel:1,write:0},{...row,permlevel:5,if_owner:1}]};
  const saved=define(input);
  assert.deepEqual(saved.fields.map(f=>customAccess(f,'accountant')),['write','read','none','write']);
  assert.equal(saved.fields[3].fields[0].accountant_access,'read');
  assert.equal(define({...input,custom_fields:[{...shared,mask:1}]}).fields[0].accountant_access,'none');
  assert.equal(define({...input,custom_fields:[{...shared,mask:1}],custom_perms:[{...row,mask:1}]}).fields[0].accountant_access,'write');
  assert.deepEqual(define({fields:saved.fields,property_setters:formSetters(order,saved)}),saved);
  for (const bad of [{permlevel:-1},{permlevel:'abc'},{permlevel:'1.1'},{permlevel:2147483648},
    {permlevel:{}},{accountant_access:'owner'},{accountant_access:0}]) assert.throws(()=>define({fields:[{...shared,...bad}]}));
  assert.equal(define({fields:[{...shared,permlevel:'2147483647'}]}).fields[0].permlevel,2147483647);
  assert.throws(()=>define({...input,custom_perms:[{...row,parent:'Sales Order'}]}));
  assert.equal(define({...input,custom_perms:[{...row,permlevel:1}]}).fields[1].accountant_access,'none');
  assert.throws(()=>define({fields:[privateField,{...shared,depends_on:'custom_confidential'}]}));
  assert.throws(()=>define({fields:[privateField],items:[{...shared,mandatory_depends_on:'eval:parent.custom_confidential'}]}));
  assert.throws(()=>define({fields:[{...table,fields:[privateField]},{...shared,depends_on:'custom_samples'}]}));
});

test('تُطبّق صلاحية الجدول على فروعه وتحفظ تعديلات المحاسب البيانات المحمية في الرأس والبنود',()=>{
  const definition=define(schema);
  const farm={stockRecords:[definition],stockRole:'accountant'};
  const previous={...doc,...stockCustomFields({...farm,stockRole:'owner'},order,{...doc,customFields:values})};
  const projected=projectFieldDefinition(definition,'accountant');
  noSecrets(projected);
  assert.equal(projected.role_fixed_items,1);
  assert.equal(projected.fields[1].role_read_only,1);
  assert.equal(projected.fields[2].role_fixed_rows,1);
  assert.equal(projected.fields[2].fields[0].role_fixed_rows,1);
  const edit=customFields=>stockCustomFields(farm,order,{...doc,customFields},{previous});
  const updated=edit(edits);
  const {customFields:attrs}=updated;
  assert.equal(attrs.custom_confidential,'secret-a');
  assert.equal(attrs.custom_stamp,'owner stamp');
  assert.equal(attrs.custom_lots[0].custom_samples[0].custom_grade,'96');
  assert.equal(attrs.custom_lots[0].custom_samples[0].custom_confidential,'secret-b');
  assert.equal(attrs.items[0].custom_confidential,'secret-c');
  assert.equal(attrs.items[0].custom_samples[0].custom_confidential,'secret-d');
  const visible=projectCustomFields(updated,definition,'accountant');
  noSecrets(visible);
  assert.equal(visible.customFields.custom_lots[0].custom_samples[0].custom_stamp,'owner seal');
  for (const bad of [{custom_confidential:'try'},{custom_stamp:'owner stamp'},
    {custom_lots:[]},{custom_lots:[{custom_samples:[{custom_confidential:'try'}]}]},
    {items:[{custom_samples:[]}]},{items:[{custom_confidential:'try'}]}]) assert.throws(()=>edit(bad),denied);
  assert.throws(()=>stockCustomFields(farm,order,{...doc,lines:[item,item]},{previous}),denied);
  assert.throws(()=>stockCustomFields(farm,order,{...doc,lines:[{...item,item:'other'}]},{previous}),denied);
  const parent=define({fields:[{...table,accountant_access:'read'}]});
  const child=projectFieldDefinition(parent,'accountant').fields[0].fields;
  assert(child.every(f=>f.role_read_only===1));
  assert.throws(()=>stockCustomFields({stockRole:'accountant',stockRecords:[parent]},order,{customFields:{custom_samples:[]}}),denied);
  const destination=define(schema,receipt);
  const copy=stockCustomFields({...farm,stockRecords:[definition,destination]},receipt,
    {...doc,customFields:edits},{sources:[previous]});
  assert.equal(copy.customFields.custom_lots[0].custom_samples[0].custom_stamp,'owner seal');
  assert.equal(copy.customFields.custom_confidential,'private-default');
});

test('تأخذ صلاحية العرض بالأشد بين تعريف اليوم ولقطة المستند ولا تنتقل الأسرار عبر النسخ',()=>{
  const owner=define({fields:[privateField]});
  const unrestricted=define({fields:[field('confidential')]});
  const posted=def=>stockCustomFields({stockRecords:[def]},order,{customFields:{custom_confidential:'secret-a'}});
  for (const [old,now] of [[owner,unrestricted],[unrestricted,owner],[unrestricted,define({fields:[]})],
    [unrestricted,define({fields:[field('confidential',{fieldtype:'Text'})]})]]) {
    const record=posted(old);
    noSecrets(projectCustomFields({...record,customSignature:'secret-b'},now,'accountant'));
    noSecrets(projectCustomFields(record,now,'warehouse'));
    noSecrets(projectCustomFields(record,undefined,'accountant'));
    assert.equal(projectCustomFields(record,now,'owner').customFields.custom_confidential,'secret-a');
    const destination=define({fields:[field('confidential')]},receipt);
    const copy=stockCustomFields({stockRole:'accountant',stockRecords:[now,destination]},receipt,{}, {sources:[record]});
    assert.equal(copy.customFields.custom_confidential,'');
  }
});

test('لا ينشر النسخ التلقائي عند إدخال المالك بيانات حقل خاص إلى وجهة أقل تقييدًا',()=>{
  const unprotect=rows=>rows.map(f=>({...f,permlevel:0,accountant_access:'write',default:'',
    ...(f.fields && {fields:unprotect(f.fields)})}));
  const open={fields:unprotect(schema.fields),items:unprotect(schema.items)};
  const target=define(open,receipt);
  const source=def=>stockCustomFields({stockRecords:[def]},order,{...doc,customFields:values});
  const copy=(old,active,destination=target)=>stockCustomFields({stockRole:'owner',stockRecords:[active,destination]},
    receipt,{lines:[{...item,orderLine:0}]},{sources:[source(old)]}).customFields;
  const restricted=define(schema),publicSource=define(open);
  for (const output of [copy(restricted,publicSource),copy(publicSource,restricted),copy(restricted,restricted)]) {
    assert.equal(output.custom_grade,'old');
    assert.equal(output.custom_confidential,'');
    assert.equal(output.custom_lots[0].custom_samples[0].custom_confidential,'');
    assert.equal(output.custom_lots[0].custom_samples[0].custom_grade,'95');
    assert.equal(output.items[0].custom_samples[0].custom_confidential,'');
    assert.equal(output.items[0].custom_confidential,'');
  }
  const protectedCopy=copy(restricted,restricted,define(schema,receipt));
  assert.equal(protectedCopy.custom_confidential,'secret-a');
  assert.equal(protectedCopy.items[0].custom_samples[0].custom_confidential,'secret-d');
});

test('تسري القراءة فقط الثابتة والمشروطة على الجدول وأعمدته كلها',()=>{
  const locked=define({fields:[{...table,read_only:1}]});
  const conditional=define({fields:[shared,{...table,read_only_depends_on:'eval:doc.custom_grade == "A"'}]});
  const save=(definition,grade,previous)=>stockCustomFields({stockRecords:[definition]},order,
    {customFields:{...(grade && {custom_grade:grade}),custom_samples:[{custom_grade:grade || 'forged'}]}},{previous});
  assert.deepEqual(save(locked).customFields.custom_samples,[]);
  assert.throws(()=>define({fields:[{...table,read_only:1,reqd:1}]}));
  const initial=save(conditional,'B');
  assert.equal(initial.customFields.custom_samples[0].custom_grade,'B');
  assert.deepEqual(save(conditional,'A',initial).customFields.custom_samples,initial.customFields.custom_samples);
});

test('لا يقبل حقل المرفق قيمة افتراضية أو ملفًا خارج المزرعة أو المسار',()=>{
  const id='12345678-1234-4123-8123-123456789abc';
  for (const fieldtype of ['Attach','Attach Image']) {
    const file=field('proof',{fieldtype});
    assert.throws(()=>define({fields:[{...file,default:id}]}));
    const def=define({items:[{...table,fields:[file]}]});
    const save=meta=>stockCustomFields({stockRecords:[def],stockAttachments:[meta],stockRole:'owner',stockActor:'A'},order,
      {...doc,customFields:{items:[{custom_samples:[{custom_proof:id}]}]}});
    const meta={id,type:'image/png',createdAt:new Date().toISOString(),actor:'A',target:order,field:'items.custom_samples.custom_proof'};
    assert.equal(save(meta).customFields.items[0].custom_samples[0].custom_proof,id);
    for (const bad of [{id:''},{actor:'B'},{target:receipt},{field:'fields.custom_proof'}]) assert.throws(()=>save({...meta,...bad}));
    if (fieldtype==='Attach Image') assert.throws(()=>save({...meta,type:'application/pdf'}));
  }
});

test('تفرض واجهات الأوامر والفواتير صلاحيات الحقول وتحمي المسودات عند تعديلات المحاسب',async t=>{
  await isolate(t);
  await runMigrations();
  const {command,state,staff,api,post}=await stockFixture('field-perms');
  await staff('accountant');
  for (const code of [order,'purchase']) await command(kind,code,0,schema);
  await command(order,'ORD',0,{...doc,customFields:values});
  noSecrets(await state('accountant'));
  for (const bad of [{custom_confidential:'try'},{custom_stamp:'X'},{items:[{custom_confidential:'try'}]}])
    await command(order,'ORD',1,{...doc,customFields:bad},403,'accountant');
  noSecrets(await command(order,'ORD',1,{...doc,customFields:edits},200,'accountant'));
  const owner=await state();
  assert.equal(owner.stockRecords.find(r=>r.kind===order).customFields.custom_confidential,'secret-a');
  const event={date,type:'purchase',party:doc.party,lines:doc.lines,ref:'PD',customFields:values};
  await post({...event,ref:'DENIED'},403,'accountant');
  const draft='accounting/purchase-draft';
  const first=await api(draft,{action:'save',event,version:0},201);
  const revise={action:'save',originalRef:event.ref,version:first.version};
  await api(draft,{...revise,event},403,'accountant');
  const edited=await api(draft,{...revise,event:{...event,customFields:edits}},200,'accountant');
  noSecrets(edited);
  await api(draft,{action:'submit',drafts:[{originalRef:event.ref,version:edited.version}]},200,'accountant');
  const result=await state();
  assert.equal(result.invoices.find(r=>r.ref==='PD').customFields.custom_confidential,'secret-a');
  noSecrets(await state('accountant'));
});
