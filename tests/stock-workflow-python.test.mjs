import test from 'node:test';
import assert from 'node:assert/strict';
import {pythonWorkflow} from '../lib/stock-workflow-python.mjs';

const actor='محاسب';
const doc={name:'INV-2026-1',priority:'Medium',review_note:'',total_qty:4,items:[
  {qty:3,rate:4.75,item_code:'F01'},{qty:1,rate:5.5,item_code:'F02'},
]};
const run=source=>pythonWorkflow({source,actor,doc,mode:'run'});
const condition=source=>pythonWorkflow({source,actor,doc,mode:'condition'});

test('يشغل CPython الاستيراد والتوابع والتكرار ومكتبة Python القياسية على نسخة بنود محلية',async()=>{
  const result=await run(`from decimal import Decimal
from statistics import mean

def value(row):
    return Decimal(str(row.rate)) * row.get("qty")

amount = sum(value(line) for line in doc.items)
if mean(row["qty"] for row in doc.get("items")) == 2:
    doc.priority = "Urgent"
doc.set("review_note", f"{doc.name} {frappe.session.user}")
doc.add_comment("Comment", f"القيمة {amount:.2f}")
frappe.msgprint(_("تمت المراجعة"))
print("هذه الرسالة لن تُنشر")`);
  assert.deepEqual(result,{
    updates:{priority:'Urgent',review_note:'INV-2026-1 محاسب'},
    messages:['القيمة 19.75','تمت المراجعة'],
  });
  assert.equal(doc.priority,'Medium');
  assert.equal((await condition('any(row.qty >= 3 for row in doc.items)')).result,true);
  assert.equal((await condition('doc.total_qty > 4')).result,false);
});

test('يمكن استيراد دوال Frappe للتواريخ والحساب بالتقويم نفسه وتُحجب قاعدة البيانات',async()=>{
  const result=await run(`import frappe
from frappe import _
from frappe.utils import cint, flt, cstr, today, getdate, date_diff, add_days
assert getdate().isoformat() == today() == frappe.utils.nowdate()
assert date_diff("2026-02-02", getdate("2026-01-30")) == 3
assert add_days("2026-01-31", 1) == "2026-02-01"
assert cint("12.9") == 12 and cint(None, 20) == 20
assert flt("10,500.5666", 2) == 10500.57 and flt("42.5", 0) == 42
assert not hasattr(frappe, "db")
frappe.msgprint(_("صنف ") + cstr(doc.items[0].item_code))`);
  assert.deepEqual(result.messages,['صنف F01']);
});

test('يفصل فحص الصيغة عن التنفيذ ويعيد رقم السطر ورسالة المنع مع حجب تفاصيل الاستثناءات',async()=>{
  const checks=[{mode:'check-condition',source:'doc.qty > 5'},{mode:'validate',source:'raise ValueError("hidden")'}];
  await pythonWorkflow({mode:'validate-all',checks});
  await assert.rejects(pythonWorkflow({mode:'validate-all',checks:[...checks,
    {mode:'validate',source:'if True:\n    bad syntax'}]}),/صيغة نص Python في السطر 2/);
  await assert.rejects(pythonWorkflow({mode:'check-condition',source:'x = 1'}),/صيغة نص Python/);
  await assert.rejects(run('def test():\n    raise ValueError("hidden")\ntest()'),err=>{
    assert.match(err.message,/تنفيذ نص Python في السطر 2/);
    assert.doesNotMatch(err.message,/hidden|Traceback/);
    return true;
  });
  await assert.rejects(run('frappe.throw("هذا الصنف موقوف")'),/هذا الصنف موقوف/);
});

test('لا يرث الضيف متغيرات الخادم أو ملفاته ولا يتصل بمقابس أو ينشئ عمليات',async()=>{
  const key='POULTRY_SCRIPT_TEST_ONLY';
  const original=process.env[key];
  process.env[key]='not-available-to-guest';
  try {
    const result=await run(`import os, sys, socket, subprocess
assert sys.platform == 'wasi'
assert set(os.environ) == {"PYTHONHOME"}
assert os.listdir("/") == ["lib"]
assert not os.path.exists("/app/package.json")
for operation in (
    lambda: open("/lib/test.txt", "w"),
    lambda: open("/lib/python315.zip", "wb"),
    lambda: socket.socket(),
    lambda: subprocess.run(["python", "--version"]),
):
    try:
        operation()
    except (OSError, RuntimeError, NotImplementedError):
        continue
    raise AssertionError("unavailable")
os.environ["LOCAL_ONLY"] = "first"
sys.modules["fake_module"] = "first"
frappe.msgprint("عزل")`);
    assert.deepEqual(result.messages,['عزل']);
    assert.equal((await condition('"LOCAL_ONLY" not in __import__("os").environ and "fake_module" not in __import__("sys").modules')).result,true);
    assert.equal(process.env[key],'not-available-to-guest');
  } finally {
    if (original===undefined) delete process.env[key];
    else process.env[key]=original;
  }
});

test('يراجع الخادم النتيجة مستقلا ويرفض الحقول الدخيلة والمخرجات المفرطة',async()=>{
  await assert.rejects(run('doc.items[0].qty = 9'),/تنفيذ نص Python/);
  await assert.rejects(run('doc.priority = "Owner"'),/نتيجة صالحة/);
  await assert.rejects(run('doc._updates["amount"] = 1'),/نتيجة صالحة/);
  await assert.rejects(run('doc.review_note = "a" * 501'),/نتيجة صالحة/);
  await assert.rejects(run('frappe.msgprint("b"*501)'),/نتيجة صالحة/);
  await assert.rejects(run('print("x" * 40000)'),/حدود/);
  await assert.rejects(run('x'.repeat(12001)),/حدود/);
  await assert.rejects(condition('x'.repeat(1001)),/حدود/);
  await assert.rejects(pythonWorkflow({source:'pass',mode:'run',doc:{oversized:'x'.repeat(1048576)}}),/حدود/);
});

test('يمنع تجاوز ذاكرة الضيف ويوقف الحلقة غير المنتهية ويحرر الخانة لطلب تالٍ',async()=>{
  await assert.rejects(run('blob = bytearray(160 * 1024 * 1024)'),/حدود/);
  const started=Date.now();
  const loop=assert.rejects(run('while True:\n    pass'),/حدود/);
  const other=condition('sum(x for x in range(5)) == 10');
  await assert.rejects(run('pass'),/مشغولة/);
  assert.equal((await other).result,true);
  await loop;
  assert(Date.now()-started<10000);
  assert.deepEqual(await run('doc["priority"] = "High"'),{updates:{priority:'High'},messages:[]});
});
