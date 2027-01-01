import test from 'node:test';
import assert from 'node:assert/strict';
import {runMigrations} from '../lib/database.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,date,feed} from './fixtures/stock-api.mjs';

const rule='stock-approval-rule',approval='stock-approval',target='stock-request';
const route={from:0,to:'approved',action:'اعتماد',role:'accountant'};
const submit=qty=>({action:'submit',date,purpose:'purchase',lines:[{...feed,qty}]});
const workflow=(validate='',transition={},others=[])=>({runtime:'python',states:['مراجعة'],
  validate,transitions:[{...route,...transition},...others]});
const decision=(reason='')=>({action:'transition',transition:0,reason});
async function setup(t,name) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(name);
  await farm.staff('accountant');
  const add=(workflow,status,role)=>farm.command(rule,'PY',0,{action:'save',target,name:'مراجعة Python',
    operation:'submit',workflow},status,role);
  const decide=(row,values=decision(),status,role='accountant')=>farm.command(approval,row.code,row.version,values,status,role);
  return {...farm,add,decide};
}

test('يتحقق Python من البنود ويختار المسار ويشغّل مهمة المراجع في معاملة الاعتماد',async t=>{
  const {add,request,state,decide}=await setup(t,'py-api');
  const validate=`from collections import Counter
def validate_rows(rows):
    totals = Counter()
    for line in rows:
        totals[line.item_code] += line.qty
    return totals
amount = validate_rows(doc.items)["F01"]
if amount > 8:
    frappe.throw(_("الكمية فوق الحد"))
if amount >= 3:
    doc.set("priority", "Urgent")
frappe.msgprint(f"طلب {doc.name} من {frappe.session.user}")`;
  const expression='sum(r.qty for r in doc.items if r.item_code == "F01") >= 3 and doc.workflow_state == "مراجعة"';
  const script=`from math import ceil
if not doc.reason:
    frappe.throw("بيّن سبب القرار")
doc.review_note = f"{frappe.session.user} {doc.reason} {ceil(doc.total_qty)}"
doc.add_comment("Comment", f"{doc.previous_state} {doc.workflow_state}")`;
  const config=workflow(validate,{expression,script},[{...route,role:'owner',allowSelf:true,action:'موافقة المالك'}]);
  await add(config,403,'accountant');
  await add(config,200);
  assert.match((await request('ABOVE',0,submit(9),400)).error,/الكمية فوق الحد/);
  const small=await request('LOW',0,submit(1));
  assert.equal(small.steps[0].transitions[0].role,'owner');
  const item=await request('MR',0,submit('3.5'));
  assert.equal(item.workflowFields.priority,'Urgent');
  assert.equal(item.history[0].tasks[0].runtime,'python');
  assert.deepEqual(item.history[0].tasks[0].messages,['طلب MR من owner']);
  assert(!('pythonChecks' in item));
  assert.equal(item.steps[0].transitions.length,1);
  assert.equal(item.steps[0].transitions[0].role,'accountant');
  assert(!JSON.stringify(item).includes('from math'));
  const own=(await state()).stockRecords.find(r=>r.kind===rule);
  assert.equal(own.workflow.runtime,'python');
  assert.equal(own.workflow.validate,validate);
  const visible=JSON.stringify((await state('accountant')).stockRecords);
  for (const source of ['validate_rows','from math','sum(r.qty','pythonChecks']) assert(!visible.includes(source));
  await decide(item,decision(),403,'owner');
  assert.match((await decide(item,decision(),400)).error,/بيّن سبب القرار/);
  await decide(item,{...decision(),pythonTask:1},400);
  assert(!(await state()).stockRecords.some(r=>r.kind===target));
  const approved=await decide(item,decision('سليم'));
  assert.equal(approved.status,'approved');
  assert.equal(approved.workflowFields.review_note,'accountant سليم 4');
  assert.deepEqual(approved.history.at(-1).tasks[0].messages,['مراجعة approved']);
  const requests=(await state()).stockRecords.filter(r=>r.kind===target);
  assert.deepEqual(requests.map(r=>[r.code,r.lines[0].qty]),[['MR','3.5']]);
});

test('يتطلب Python اختيارًا صريحًا ويرفض أخطاء الصيغة والشرط دون سلوك المسار البديل',async t=>{
  const {add,request,state}=await setup(t,'py-syntax');
  await add({...workflow('import math'),runtime:undefined},400);
  await add({...workflow(),runtime:'external'},400);
  await add(workflow('x'.repeat(12001)),400);
  await add(workflow('',{expression:'1'.repeat(1001)}),400);
  await add(workflow('def incomplete('),400);
  await add(workflow('',{expression:'a = 1'}),400);
  await add(workflow('',{script:'if True:'}),400);
  const lots=Array.from({length:13},(_,i)=>({...route,expression:'doc.qty == '+i}));
  await add(workflow('',{},lots),400);
  assert(!(await state()).stockRecords.some(r=>r.kind===rule));
  await add(workflow('',{expression:'1 / (doc.qty - 4) > 0'},[{...route,action:'بديل'}]));
  await request('ERROR',0,submit(4),400);
  assert(!(await state()).stockRecords.some(r=>r.kind===target || r.kind===approval));
});

test('يلغي خطأ مهمة Python الموافقة الجماعية كاملة ويحافظ على النسخ والأرصدة',async t=>{
  const {add,request,state,decide}=await setup(t,'py-rollback');
  await add(workflow('',{script:`doc.priority = "High"
if doc.name.endswith("2"):
    frappe.throw("افصل الطلب")`}));
  const first=await request('MR1',0,submit(2));
  const second=await request('MR2',0,submit(3));
  const response=await decide(first,{action:'bulk',decisions:[first,second].map(({code,version})=>
    ({code,version,action:'transition',transition:0}))},400);
  assert.match(response.error,/افصل الطلب/);
  const rows=(await state()).stockRecords;
  assert(!rows.some(r=>r.kind===target));
  for (const row of rows.filter(r=>r.kind===approval)) {
    assert.equal(row.status,'pending');
    assert.equal(row.version,1);
    assert.equal(row.workflowFields,undefined);
  }
});

test('تراجع نصوص Python فاتورة أمر شراء قبل الاستلام وإلغاءها على البنود المفوترة فقط',async t=>{
  const {state,command,decide}=await setup(t,'py-order-invoice');
  const kind='stock-purchase-order',dueDate='2025-01-15',ref='INV';
  const order=version=>async (values,status)=>command(kind,'PO',version,{date,...values},status);
  const validate=`from decimal import Decimal
subtotal = sum(Decimal(str(i.qty)) * Decimal(str(i.rate)) for i in doc.items)
if subtotal != Decimal(str(doc.net_total)) or subtotal > 20:
    frappe.throw("راجع قيمة الفاتورة")
if doc.grand_total != 23 or doc.total_taxes_and_charges != 3:
    frappe.throw("راجع الضريبة")
if len(doc.items) != 1 or doc.items[0].schedule_date != "2025-01-15":
    frappe.throw("راجع البند وموعده")
doc.priority = "High"`;
  const script=`if not doc.reason:
    frappe.throw("سجّل سبب القرار")
doc.review_note = f"{doc.operation} {doc.supplier} {doc.total_qty} {frappe.session.user}"`;
  const expression='doc.doctype == "Purchase Order" and all(r.warehouse == "MAIN" for r in doc.items)';
  for (const operation of ['bill','cancel-bill']) await command(rule,operation,0,{
    action:'save',target:kind,name:operation,operation,workflow:workflow(validate,{expression,script})});
  await order(0)({action:'submit',party:'الواحة',dueDate:'2025-01-20',lines:[
    {...feed,qty:5,price:10,dueDate},{...feed,location:'SILO',qty:4,price:15}]});
  const bill=qty=>({action:'bill',ref,lines:[{index:0,qty,taxRate:15}]});
  assert.match((await order(1)(bill(3),400)).error,/راجع قيمة الفاتورة/);
  const pending=await order(1)(bill(2));
  assert.equal(pending.status,'pending');
  assert.equal(pending.effects[0].amount,'20');
  assert.equal(pending.effects[0].tax,'3');
  assert.equal(pending.effects[0].grandTotal,'23');
  assert.equal(pending.workflowFields.priority,'High');
  await decide(pending,decision(),400);
  const before=await state();
  assert(!before.invoices.some(i=>i.ref===ref));
  assert.equal(before.materialMoves.length,0);
  const approved=await decide(pending,decision('مراجعة'));
  assert.equal(approved.workflowFields.review_note,'bill الواحة 2 accountant');
  assert.equal(approved.status,'approved');
  const posted=await state();
  assert.equal(posted.invoices.find(i=>i.ref===ref).total,2300);
  assert.equal(posted.materialMoves.length,0);
  assert.equal(posted.stockRecords.find(r=>r.kind===kind).lines[0].billed,'2');
  const reversal=await order(2)({action:'cancel-bill',ref,reason:'تصحيح'});
  assert.equal(reversal.status,'pending');
  assert.equal((await state()).invoices.find(i=>i.ref===ref).balance,2300);
  const cancelled=await decide(reversal,decision('سحب'));
  assert.equal(cancelled.workflowFields.review_note,'cancel-bill الواحة 2 accountant');
  const after=await state();
  assert(!after.invoices.some(i=>i.ref===ref));
  assert.equal(after.stockRecords.find(r=>r.kind===kind).lines[0].billed,'0');
  assert.equal(after.materialMoves.length,0);
});


test('تقرأ الموافقات أعمدة بنود الأمر وجدول العيّنات المخصص في كلا محرّكي النصوص',async t=>{
  const {command,decide}=await setup(t,'py-table-check');
  const kind='stock-purchase-order';
  await command('stock-custom-fields',kind,0,{
    items:[{fieldname:'custom_quality',fieldtype:'Data',label:'الجودة'}],
    itemStandard:[{fieldname:'description',label:'التفاصيل'}],
    fields:[{fieldname:'custom_samples',fieldtype:'Table',label:'العينات',options:'Sample',
      fields:[{fieldname:'custom_result',fieldtype:'Percent',label:'النتيجة'}]}]});
  const validate=`for row in doc.items:
    if row.custom_quality != "أ" or row.description != "عينة":
        frappe.throw("راجع الجودة")
for row in doc.custom_samples:
    if row.custom_result < 80:
        frappe.throw("راجع النتيجة")
doc.priority = "High"`;
  for (const [i,runtime] of ['python',null].entries()) {
    const config=workflow(validate,{expression:'len(doc.custom_samples) == 1'});
    if (!runtime) delete config.runtime;
    await command(rule,'CHECK'+i,0,{action:'save',target:kind,name:'العيّنات '+i,
      operation:'submit',workflow:config});
    const order=result=>({action:'submit',date,dueDate:date,party:'الواحة',lines:[{...feed,qty:5,price:10}],
      customFields:{items:[{custom_quality:'أ',description:'عينة'}],custom_samples:[{custom_result:result}]}});
    assert.match((await command(kind,'PO'+i,0,order(42),400)).error,/راجع النتيجة/);
    const pending=await command(kind,'PO'+i,0,order(90));
    assert.equal(pending.workflowFields.priority,'High');
    assert.equal(pending.status,'pending');
    if (!i) assert.equal((await decide(pending)).status,'approved');
  }
});


test('تقرأ الموافقة نتيجة الفحص من جدول تابع للبند وتحفظها بعد قبول الطلب',async t=>{
  const {command,decide,state}=await setup(t,'py-nested-approval');
  const kind='stock-purchase-order';
  await command('stock-custom-fields',kind,0,{fields:[],items:[{
    fieldname:'custom_batches',fieldtype:'Table',label:'دفعات الفحص',options:'Inspection Lot',
    fields:[{fieldname:'custom_tests',fieldtype:'Table',label:'الفحوص',options:'Inspection Test',
      fields:[{fieldname:'custom_score',fieldtype:'Percent',label:'النتيجة',reqd:1}]}]}]});
  const expression='all(len(batch.custom_tests) > 0 for row in doc.items for batch in row.custom_batches)';
  const validate=`for row in doc.items:
    for batch in row.custom_batches:
        if any(test.custom_score < 80 for test in batch.custom_tests):
            frappe.throw("نتائج غير مطابقة")`;
  const script='doc.review_note = str(doc.items[0].custom_batches[1].custom_tests[0].custom_score)';
  await command(rule,'TESTS',0,{action:'save',target:kind,name:'فحص الدفعات',
    operation:'submit',workflow:workflow(validate,{expression,script})});
  const batch=custom_score=>({custom_tests:[{custom_score}]});
  const order=score=>({action:'submit',date,dueDate:date,party:'الواحة',lines:[{...feed,qty:5,price:10}],
    customFields:{items:[{custom_batches:[batch(82),batch(score)]}]}});
  assert.match((await command(kind,'PO',0,order(79.5),400)).error,/نتائج غير مطابقة/);
  const pending=await command(kind,'PO',0,order(95.5));
  assert.equal(pending.status,'pending');
  assert.deepEqual(pending.effects[0].customFields,order(95.5).customFields);
  const approved=await decide(pending);
  assert.equal(approved.workflowFields.review_note,'95.5');
  assert.deepEqual((await state()).stockRecords.find(r=>r.kind===kind).customFields,order(95.5).customFields);
});
