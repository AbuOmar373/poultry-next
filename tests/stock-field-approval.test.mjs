import assert from 'node:assert/strict';
import test from 'node:test';
import {runMigrations} from '../lib/database.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,date,feed} from './fixtures/stock-api.mjs';

test('يعتمد المحاسب أمر المالك دون أن يتلقى الحقول الخاصة أو ملفاتها في الطلب أو في نتيجة الترحيل',async t=>{
  await isolate(t);
  await runMigrations();
  const {api,staff,state,command}=await stockFixture('private-approval');
  await staff('accountant');
  const target='stock-purchase-order';
  await command('stock-custom-fields',target,0,{fields:[
    {fieldname:'custom_note',fieldtype:'Data',label:'ملاحظات المالك',permlevel:1},
    {fieldname:'custom_file',fieldtype:'Attach',label:'الشهادة',permlevel:1},
  ]});
  await command('stock-approval-rule','RULE',0,{action:'save',target,operation:'submit',name:'اعتماد التوريد',
    steps:[{name:'مراجعة الكمية',role:'accountant'}]});
  const file=await api('inventory/attachments',{name:'supplier.pdf',data:Buffer.from('%PDF-1.4\n%%EOF').toString('base64'),
    field:'fields.custom_file',target},201);
  const doc={date,dueDate:date,action:'submit',party:'مورد',lines:[{...feed,qty:2,price:10}],
    customFields:{custom_note:'confidential-owner-note',custom_file:file.id}};
  const pending=await command(target,'ORD',0,doc);
  assert.equal(pending.status,'pending');
  const restricted=record=>{
    assert.doesNotMatch(JSON.stringify(record),/confidential-owner-note|supplier\.pdf/);
    assert.ok(!JSON.stringify(record).includes(file.id));
  };
  restricted(await state('accountant'));
  await api('inventory/attachments?id='+file.id,undefined,400,'accountant');
  const approved=await command('stock-approval',pending.code,1,{action:'approve',reason:'مطابق'},200,'accountant');
  assert.equal(approved.status,'approved');
  restricted(approved);
  restricted(await state('accountant'));
  await api('inventory/attachments?id='+file.id,undefined,400,'accountant');
  const order=(await state()).stockRecords.find(row=>row.kind===target && row.code==='ORD');
  assert.deepEqual(order.customFields,doc.customFields);
});
