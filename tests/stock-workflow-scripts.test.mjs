import test from 'node:test';
import assert from 'node:assert/strict';
import {runMigrations} from '../lib/database.mjs';
import {workflowSource,workflowCondition,workflowDocument,runWorkflowScript} from '../lib/stock-workflow-scripts.mjs';
import {approvalTargets} from '../public/stock-approvals.js';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,date,feed} from './fixtures/stock-api.mjs';

const policy='stock-approval-rule',approval='stock-approval';
const route={from:0,to:'approved',role:'accountant',action:'موافقة'};
const config=(transition={},validate='',others=[])=>({action:'save',name:'تدقيق الطلب',target:'stock-request',
  operation:'submit',workflow:{states:['تدقيق'],validate,transitions:[{...route,...transition},...others]}});
const ask=qty=>({action:'submit',date,purpose:'purchase',lines:[{...feed,qty}]});
const go=(reason='')=>({action:'transition',transition:0,reason});
async function fixture(t,tenant) {
  await isolate(t);
  await runMigrations();
  const api=await stockFixture(tenant);
  await api.staff('accountant');
  const add=(values,status=200,role='owner')=>api.command(policy,'SCR',0,values,status,role);
  const decide=(request,values=go(),status=200,actor='accountant')=>
    api.command(approval,request.code,request.version,values,status,actor);
  return {...api,add,decide};
}

test('يتحقق النص من الطلب ثم ينفذ مهمة الانتقال ويسجل الرسائل دون تغيير بنود المستند',async t=>{
  const {add,request,decide,state}=await fixture(t,'script-request');
  const validate=`if doc.qty > 80:
    frappe.throw(_("راجع عدد الوحدات"))
elif doc.qty >= 10:
    doc.priority = "High"
else:
    doc.priority = "Low"
frappe.msgprint("تقديم " + doc.name)`;
  const script=`if not doc.reason:
    frappe.throw("اذكر مبرر الصرف")
if doc.priority == "High":
    doc.set("priority", "Urgent")
    doc.review_note = frappe.session.user + " " + doc.reason
    doc.add_comment("Comment", doc.previous_state + " - " + doc.workflow_state)
cost = doc.get("total_qty") * 0.125
frappe.msgprint(str(cost))`;
  const values=config({expression:'"F01" in doc.item_codes and doc.qty >= 10 and doc.owner == "owner"',script},
    validate,[{...route,action:'صغير'}]);
  await add(values,403,'accountant');
  await add(values);
  assert.match((await request('LARGE',0,ask(81),400)).error,/راجع عدد الوحدات/);
  assert(!(await state()).stockRecords.some(r=>r.document==='LARGE' || r.code==='LARGE'));
  const small=await request('SMALL',0,ask(5));
  assert.equal(small.workflowFields.priority,'Low');
  assert.equal(small.steps[0].transitions[0].action,'صغير');
  const high=await request('HIGH',0,ask(10));
  assert.deepEqual(high.history[0].tasks[0].messages,['تقديم HIGH']);
  assert.deepEqual(high.steps[0].transitions.map(t=>t.action),['موافقة']);
  await decide(high,{...go(),script:'frappe.msgprint("skip")'},400);
  assert.match((await decide(high,go(),400)).error,/اذكر مبرر/);
  const pending=(await state()).stockRecords.find(r=>r.code===high.code);
  assert.equal(pending.version,1);
  assert.deepEqual(pending.workflowFields,{priority:'High'});
  const result=await decide(high,go('تأكدت'));
  assert.equal(result.status,'approved');
  assert.deepEqual(result.workflowFields,{priority:'Urgent',review_note:'accountant تأكدت'});
  assert.deepEqual(result.history.at(-1).tasks[0].messages,['تدقيق - approved','1.25']);
  assert.equal((await state()).stockRecords.find(r=>r.code==='HIGH').lines[0].qty,'10');
  await decide(high,go('تأكدت'),409);
});

test('يعرّف كل مستند باسم Frappe ومفتاح بيّاض وتاريخ المعاملة نفسه',()=>{
  const names={
    'stock-request':'Material Request','stock-voucher':'Stock Entry',
    'stock-sales-order':'Sales Order','stock-purchase-order':'Purchase Order',
    'stock-purchase-receipt':'Purchase Receipt','stock-delivery-note':'Delivery Note',
    'stock-work-order':'Work Order','stock-bom':'BOM',
    'stock-subcontract-order':'Subcontracting Order','stock-subcontract-purchase':'Purchase Order',
    'stock-landed-cost':'Landed Cost Voucher','stock-standard-cost':'Item Standard Cost',
  };
  for (const kind of Object.keys(approvalTargets)) {
    const doc=workflowDocument([{kind,lines:[],locations:[],date}],'owner');
    assert.equal(doc.get('doctype'),names[kind],kind);
    assert.equal(doc.get('kind'),kind);
    assert.equal(doc.get('transaction_date'),date);
    assert.equal(doc.get('posting_date'),date);
  }
});

test('يطابق مثال أمر البيع المحلي فوق 200 وتحته ويتوقف عند غياب فرع للمساواة',async t=>{
  const {add,command,decide,state}=await fixture(t,'script-sale');
  const target='stock-sales-order';
  const values={...config({expression:'doc.grand_total < 200'},'',
    [{...route,role:'owner',allowSelf:true,expression:'doc.grand_total > 200',
      script:'doc.review_note = doc.customer + " " + doc.transaction_date'}]),target};
  values.workflow.validate=`if doc.doctype != "Sales Order" or doc.kind != "stock-sales-order":
    frappe.throw("راجع النوع")
if doc.transaction_date != doc.posting_date or doc.due_date <= doc.transaction_date:
    frappe.throw("راجع التواريخ")`;
  await add(values);
  const order=(id,price,status)=>command(target,id,0,{action:'submit',party:'الواحة',date,dueDate:'2025-01-15',
    lines:[{...feed,qty:1,price}]},status);
  await order('EQUAL',200,400);
  const low=await order('LOW','199.99');
  assert.equal(low.steps[0].transitions[0].role,'accountant');
  assert.equal((await decide(low)).status,'approved');
  const high=await order('HIGH','200.01');
  await decide(high,go(),403);
  assert.equal((await decide(high,go(),200,'owner')).workflowFields.review_note,'الواحة '+date);
  const stale=await order('LATE',201);
  await command(policy,'SECOND',0,{...config(),name:'إضافي',target});
  await decide(stale,go(),400,'owner');
  const rows=(await state()).stockRecords;
  assert(!rows.some(r=>r.kind===target && r.code==='LATE'));
  assert.equal(rows.find(r=>r.code===stale.code).workflowFields,undefined);
});

// Compare the sales order workflow's amount thresholds against the server-
// computed value, with a separate route for the equality boundary.
test('يفاضل بين المراجعين بالمبلغ المحسوب ويحمي الموافقة الذاتية وهوية المزرعة',async t=>{
  const {add,command,decide,state}=await fixture(t,'script-a');
  const other=await stockFixture('script-b');
  const target='stock-purchase-receipt';
  const values={...config({expression:'doc.grand_total < 200'},'',[
    {...route,expression:'doc.grand_total >= 200',role:'owner',script:'doc.review_note = frappe.session.user'},
  ]),target};
  await add(values);
  const payload={action:'submit',date,party:'المورد',lines:[{...feed,qty:'2',price:'100'}]};
  await command(target,'SELF',0,payload,400);
  const pending=await command(target,'AN',0,payload,200,'accountant');
  assert.equal(pending.steps[0].transitions[0].role,'owner');
  await decide(pending,go(),403);
  await other.command(approval,pending.code,pending.version,go(),409);
  const outside=await other.command(target,'AN',0,payload);
  assert.notEqual(outside.kind,approval);
  assert(!(await other.state()).stockRecords.some(r=>[approval,policy].includes(r.kind)));
  assert.equal((await state()).stockRecords.find(r=>r.code===pending.code).version,1);
  assert.equal((await decide(pending,go(),200,'owner')).workflowFields.review_note,'owner');
});

test('يوقف خطأ المهمة المجموعة بأكملها ويمنع توجيه الطلب إلى مسار احتياطي عند فشل الحساب',async t=>{
  const {add,request,decide,state}=await fixture(t,'script-atomic');
  const script='doc.priority = "High"\nif doc.qty == 4:\n    frappe.throw("تحتاج مراجعة منفردة")';
  await add(config({script,expression:'doc.qty / (doc.qty - 5) != 0'},'',[{...route,action:'بديل'}]));
  await request('INVALID',0,ask(5),400);
  const one=await request('ONE',0,ask(3)),two=await request('TWO',0,ask(4));
  const result=await decide(one,{action:'bulk',decisions:[one,two].map(({code,version})=>({code,version,action:'transition',transition:0}))},400);
  assert.match(result.error,/تحتاج مراجعة منفردة/);
  const rows=(await state()).stockRecords;
  assert(!rows.some(r=>['ONE','TWO','INVALID'].includes(r.code)));
  for (const r of rows.filter(r=>r.kind===approval)) {
    assert.equal(r.version,1);
    assert.equal(r.workflowFields,undefined);
  }
});

test('يرفض صلاحيات النظام والحقول المالية والأوامر غير المدعومة حتى داخل فرع خامل',async t=>{
  const {add,state}=await fixture(t,'script-blocked');
  for (const script of ['doc.qty = 1','doc.set("owner", "owner")','if False:\n    import os',
    'frappe.db.get_value("User", "x")','while True:\n    frappe.msgprint("x")','doc.__class__ = 1',
    'x = __import__("os")','x = doc.get("constructor")','doc.command = "X"','x = process.env',
    'frappe.msgprint(doc.name); doc.priority = "Low"','if True:\n\tfrappe.throw("x")',
    'if True:\n    doc.priority = "Low"\n  doc.review_note = "bad"',' '.repeat(3001)]) {
    await add(config({script}),400);
  }
  for (const expression of ['doc.priority == "Low"','frappe.session.user == "owner"',
    'doc.get("command")','frappe.throw("x")','doc.name[0]','(doc.name).__proto__','not (',
    '('.repeat(40)+'True'+')'.repeat(40),'1+'.repeat(90)+'1',{},123]) await add(config({expression}),400);
  assert(!(await state()).stockRecords.some(r=>r.kind===policy));
});

test('يضبط الكسور والقسمة والاختصار والأطوال القصوى بلا تنفيذ ديناميكي',()=>{
  const doc=workflowDocument([{qty:'0.1',lines:[],locations:['AAA']}],'owner');
  for (const test of ['doc.qty + 0.2 == 0.3','-1 % 3 == 2','(1 / 3) == 0.333333',
    'doc.amount is None or 1 / 0','"BBB" not in doc.warehouses','len(doc.warehouses) == 1','doc.warehouse in ["AAA", "BBB"]',
    'abs(-doc.qty) == doc.qty and not False','doc.qty > 0 # note']) {
    assert(workflowCondition(workflowSource(test,true),doc,'start'),test);
  }
  for (const script of ['doc.priority = "hidden"','doc.review_note = 1','x = 1 / 0',
    'x = 1000000000000 * 1000000000000','frappe.msgprint("x")\n'.repeat(9),
    'x = "abc"\n'+'x = x + x\n'.repeat(10)]) {
    assert.throws(()=>runWorkflowScript(workflowSource(script),doc,{}, {actor:'a'},'P','A'));
  }
});

test('يفحص كل بند بأسماء Frappe ويحتسب كمية صنف محدد من أمر الشراء المعتمد',async t=>{
  const {add,command,decide,state}=await fixture(t,'script-items');
  const validate=`total = 0
for row in doc.items:
    if row.schedule_date != doc.due_date or row.delivery_date is not None:
        frappe.throw("راجع موعد الاستلام")
    if row.item_code == "F01":
        if row.rate > 12:
            frappe.throw("راجع سعر السطر " + str(row.idx))
        total = total + row.qty
if total >= 5:
    doc.priority = "High"`;
  const script=`for it in doc.items:
    if it.warehouse == "SILO":
        doc.review_note = it.item_code + " " + str(it.qty)`;
  const target='stock-purchase-order';
  await add({...config({expression:'len(doc.items) == 2',script},validate),target});
  const order=(code,price,status)=>command(target,code,0,{action:'submit',party:'المورّد',date,dueDate:'2025-01-15',
    lines:[{...feed,qty:2,price:3},{...feed,location:'SILO',qty:3,price}]},status);
  assert.match((await order('HIGH',13,400)).error,/راجع سعر السطر 2/);
  const request=await order('PO',12);
  assert.equal(request.workflowFields.priority,'High');
  assert.equal((await decide(request)).workflowFields.review_note,'F01 3');
  const rows=(await state()).stockRecords.filter(r=>r.kind===target);
  assert.deepEqual(rows.map(r=>r.code),['PO']);
  assert.deepEqual(rows[0].lines.map(l=>l.price),['3','12']);
});

test('تقتصر قراءة البنود على الحقول المعتمدة وتُمنع الكتابة وإعادة التكرار على الجذر أو تجاوز حد الزيارات',()=>{
  const loop='for row in doc.items:\n    ';
  for (const source of [loop+'row.qty = 7',loop+'row.rate = 0',loop+'v = row.owner',
    loop+'v = row.__class__',loop+'row = 7',loop+'v = row.qty\nv = row.qty',
    'for doc in doc.items:\n    doc.priority = "High"',loop+'for other in doc.items:\n        n = other.idx',
    'for row in doc.item_codes:\n    v = row', 'x = doc.items']) {
    assert.throws(()=>workflowSource(source));
  }
  const doc=workflowDocument([{locations:[],lines:Array(501).fill({qty:'1'})}],'owner');
  const block=loop+'v = row.idx';
  assert.throws(()=>runWorkflowScript(block+'\n'+block,doc,{},{},'P','A'),/تجاوز/);
});

test('يقرأ محركا الموافقة الجداول التابعة لكل صف ويعيدان ترقيم أبنائه ويحجبان أي حقول أخرى',async()=>{
  const {runPythonTask}=await import('../lib/stock-workflow-scripts.mjs');
  const sample=(...values)=>({custom_tests:values.map(custom_score=>({custom_score,owner:'hidden'}))});
  const values={custom_boxes:[sample(3.5,4),sample(5)],items:[{custom_batches:[sample(1),sample(2)]}]};
  const effect={lines:[{item:'X'}],locations:[],customFields:values};
  const validation=`total = 0
for box in doc.custom_boxes:
    for part in box.custom_tests:
        total = total + part.custom_score * part.idx
for row in doc.items:
    for batch in row.custom_batches:
        for part in batch.custom_tests:
            total = total + part.custom_score * batch.idx
if total == 21.5:
    doc.priority = "High"`;
  for (const run of [runWorkflowScript,runPythonTask]) {
    const request={},doc=workflowDocument([effect],'owner');
    assert.equal(doc.get('custom_boxes')[0].custom_tests[0].owner,undefined);
    await run(validation,doc,request,{actor:'owner'},'P','A');
    assert.equal(request.workflowFields.priority,'High');
  }
  for (const source of ['doc.custom_boxes','box.custom_tests.owner','other.custom_tests','box.owner'])
    assert.throws(()=>workflowSource(`for box in doc.custom_boxes:
    for x in ${source}:
        n = x.idx`));
  assert.throws(()=>workflowSource(`for box in doc.custom_boxes:
    for box in box.custom_tests:
        n = box.idx`));
  assert.throws(()=>workflowSource(`for box in doc.custom_boxes:
    for x in box.custom_tests:
        x.custom_score = 3`));
  const huge=workflowDocument([{...effect,customFields:{custom_boxes:[sample(...Array(1000).fill(4))]}}],'owner');
  assert.throws(()=>runWorkflowScript(validation,huge,{},{},'P','A'),/تجاوز/);
});
