// Manual check against an already running local ERPNext backend. Use only
// synthetic in-memory documents. Suppress Frappe formatting/notifications
// so no site or database connection is required for the calculation.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {invoiceSchedule} from '../public/stock-payment-terms.js';
import {settlementAmounts} from '../public/invoice-currency.js';
import {installmentSettlement,discountedBill} from '../public/installment-settlement.js';

const reference=String.raw`
import json, sys
from datetime import date
from unittest.mock import patch
import frappe
from erpnext.accounts.services.payment_schedule import get_due_date, get_discount_date
from erpnext.accounts.doctype.payment_entry.payment_entry import apply_early_payment_discount

basis = {"invoice":"Day(s) after invoice date",
         "month-end":"Day(s) after the end of the invoice month",
         "months":"Month(s) after the end of the invoice month"}
rows = []
with patch.object(frappe.utils, "fmt_money", return_value=""), patch.object(frappe,"msgprint"), patch("erpnext.accounts.doctype.payment_entry.payment_entry._",side_effect=lambda x:x):
    for case in json.load(sys.stdin):
        term = frappe._dict(due_date_based_on=basis[case["basis"]],credit_days=3,credit_months=3,
            discount_validity_based_on=basis[case["basis"]],discount_validity=1,
            discount_type=case["type"].title(),discount=case["discount"],discounted_amount=case["used"],outstanding=60)
        origin = date.fromisoformat(case["date"])
        bill = date.fromisoformat(case["bill"]) if case.get("bill") else None
        due = get_due_date(term,origin,bill)
        term.discount_date = get_discount_date(term,origin,bill)
        company_rate = 3.75 if case["currency"]=="USD" else 1
        doc = frappe._dict(doctype=case["kind"]+" Invoice",company_currency="SAR",currency=case["currency"],
            grand_total=100,base_grand_total=100*company_rate,payment_schedule=[term])
        receive = case["kind"]=="Sales"
        paid, received, discount, _ = apply_early_payment_discount(60 if receive else 60*company_rate,
            60*company_rate if receive else 60,doc,case["currency"],
            date.fromisoformat(case["reference"]), "Receive" if receive else "Pay","SAR",company_rate)
        rows.append([str(due),str(term.discount_date),round(discount*100),round(paid*100),round(received*100)])
print(json.dumps(rows))
`;

test('مقارنة آجال الخصم وصافي القبض والصرف مع محرك ERPNext المحلي دون حفظ أي بيانات',()=>{
  const cases=[],actual=[];
  for (const basis of ['invoice','month-end','months'])
    for (const kind of ['Sales','Purchase'])
      for (const currency of ['SAR','USD']) for (const type of ['percentage','amount']) {
        const discount=type==='percentage'?2:3;
        const date='2024-01-29',bill=kind==='Purchase'?'2024-01-31':undefined;
        const term={installments:[{days:0,percent:40},{percent:60,days:3,basis,discountType:type,
          discountBasis:basis,discountValidity:1,discount}]};
        const invoice={date,billDate:bill,balance:10000,paid:0,total:10000};
        if (currency==='USD') Object.assign(invoice,{balance:37500,total:37500,
          foreign:{precision:2,currency,balance:10000,total:10000,paid:0}});
        const schedule=invoiceSchedule(invoice,{term});
        const row=schedule[1];
        for (const [offset,used] of [[0,0],[1,0],[0,2]]) {
          const reference=new Date(Date.parse(row.discountDate)+offset*86400000).toISOString().slice(0,10);
          cases.push({basis,kind,type,date,bill,reference,used,currency,discount});
          const paymentSchedule=[schedule[0],{...row,discounted:used*100,
            ...(row.foreign && {foreign:{...row.foreign,discounted:used*100}})}];
          const result=installmentSettlement({...invoice,paymentSchedule},{date:reference,installmentNo:2,amount:6000});
          const payable=discountedBill(invoice,6000,result.discounted);
          const baseNet=invoice.foreign?settlementAmounts(payable,result.net,3750000,3750000).value:result.net;
          actual.push([row.date,row.discountDate,result.discounted,...(kind==='Sales'?[result.net,baseNet]:[baseNet,result.net])]);
        }
      }
  const container=process.env.ERPNEXT_TEST_CONTAINER || 'erpnext-local-backend-1';
  assert.match(container,/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
  const expected=JSON.parse(execFileSync('docker',['exec','-i',container,'env/bin/python','-c',reference],
    {input:JSON.stringify(cases),encoding:'utf8',timeout:30000}));
  assert.equal(expected.length,cases.length);
  actual.forEach((row,i)=>assert.deepEqual(row,expected[i],JSON.stringify(cases[i])));
});


// Keep ERPNext's real duplicate key, discount rules and reference-date
// logic. Stand in for database lookups and writes with same-currency rows.
const voucherReference=String.raw`
import json, sys
from unittest.mock import patch
import frappe
from erpnext.accounts.doctype.payment_entry.payment_entry import PaymentEntry

class Duplicate(Exception):
    pass

def reject(*args, **kwargs):
    raise Duplicate()

def ignore(*args):
    pass

company = frappe._dict(default_discount_account="Discount",round_off_account="Round")
term = lambda no,kind,value,deadline: frappe._dict(payment_term=str(no),discount_type=kind,
    discount=value,discount_date=deadline,discounted_amount=0,precision=lambda field:2)
invoice = frappe._dict(grand_total=100,conversion_rate=1,taxes=[],payment_schedule=[
    term(1,"Amount",3,"2025-01-15"),term(2,"Percentage",2,"2025-01-17")])
results=[]
# No site is loaded. Use Frappe's default rounding method for this
# synthetic company; otherwise flt catches the site error and returns 0.
with (
    patch.object(frappe,"get_system_settings",return_value=None),
    patch.object(frappe,"get_cached_doc",return_value=company),
    patch.object(frappe,"get_doc",return_value=invoice),
    patch.object(frappe,"throw",side_effect=reject),
    patch("erpnext.accounts.doctype.payment_entry.payment_entry._",side_effect=lambda x:x)
):
    assert frappe.utils.flt(3, 2) == 3
    for case in json.load(sys.stdin):
        receive = case["type"] == "receive"
        refs=[frappe._dict(idx=i+1,reference_doctype="Sales Invoice" if receive else "Purchase Invoice",
            reference_name="INV",payment_term=str(row[0]),allocated_amount=row[1],db_set=ignore)
            for i,row in enumerate(case["entries"])]
        voucher=frappe._dict(company="Demo",references=refs,posting_date="2025-01-20",
            reference_date=case["reference"],payment_type="Receive" if receive else "Pay",
            deductions=[frappe._dict(name="D",account="Discount",amount=5 if receive else -5)],
            db_set=ignore,get_allocated_amount_in_transaction_currency=lambda amount,*keys:amount)
        PaymentEntry.validate_duplicate_entry(voucher)
        PaymentEntry.set_payment_term_discounts(voucher)
        voucher.references.append(refs[0])
        try:
            PaymentEntry.validate_duplicate_entry(voucher)
            raise AssertionError("duplicate term accepted")
        except Duplicate:
            pass
        results.append([round(row.payment_term_discount*100) for row in refs[:2]])
print(json.dumps(results))
`;

test('مطابقة خصومات قسطين من فاتورة واحدة وترتيب المرجع ومنع التكرار مع Payment Entry المحلي',()=>{
  const cases=[],actual=[];
  const start='2025-01-01',date='2025-01-10',party='طرف تجريبي';
  const info={item:'ITEM',location:'MAIN',party,date,qty:10,price:10,termRef:'TERMS',dueDate:'2025-02-09'};
  for (const type of ['pay','receive']) for (const reference of ['2025-01-15','2025-01-17','2025-01-20'])
    for (const partial of [false,true]) for (const reverse of [false,true]) {
      const entries=partial?[[1,25],[2,35]]:[[1,40],[2,60]];
      if (reverse) entries.reverse();
      const purchase=type==='pay';
      const events=[{type:'open_cash',date:start,ref:'OPEN',amount:1000},
        {type:'payment_term',date:start,ref:'TERMS',name:'دفعتان',installments:[
          {percent:40,days:10,discountType:'amount',discount:3,discountValidity:5},
          {percent:60,days:30,discountType:'percentage',discount:2,discountValidity:7}]},
        {type:'purchase',ref:purchase?'INV':'IN',...info},
        ...(!purchase?[{type:'sale',ref:'INV',product:'item',...info}]:[]),
        ...entries.map(([installmentNo,amount],index)=>({type,date:'2025-01-20',ref:'P'+index,
          paymentReferenceDate:reference,invoice:'INV',installmentNo,amount,cashAccount:'111'}))];
      const ledger=compute({start,mode:'live',events,barns:[],items:[{code:'ITEM',group:'feed',unit:'kg'}],
        locations:[{code:'MAIN',name:'مخزن'}]},'2025-01');
      actual.push(ledger.installmentPayments.map(row=>row.discounted ?? 0));
      cases.push({type,reference,entries});
    }
  const container=process.env.ERPNEXT_TEST_CONTAINER || 'erpnext-local-backend-1';
  assert.match(container,/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
  const expected=JSON.parse(execFileSync('docker',['exec','-i',container,'env/bin/python','-c',voucherReference],
    {input:JSON.stringify(cases),encoding:'utf8',timeout:30000}));
  assert.deepEqual(actual,expected);
});
