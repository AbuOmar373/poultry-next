import test from 'node:test';
import assert from 'node:assert/strict';
import {budgetUsage, budgetUsageIndex, budgetLedger, budgetViolations} from '../public/budget-controls.js';
import {projectedCommitments} from '../public/budget-commitments.js';
import {budgetPeriods} from '../public/budget-document.js';

const scope={account:'501',against:'center',target:'ROOT'};
const limits={annual:'stop',period:'warn'};
const budget={...scope,kind:'budget-document',code:'FY',status:'submitted',from:'2026-04',to:'2027-03',
  amount:10000,periods:budgetPeriods('2026-04','2027-03','quarterly',10000),controls:{actual:limits}};
const date='2026-04-15';
const setup=['ROOT','REGION','FARM'].map((ref,i,refs)=>({type:'cost_center',ref,parentCenter:refs[i-1]}));
const state=(journal=[],professional=[budget])=>({setup,journal,professional,
  accounts:{501:['أعلاف','expense'],406:['مبيعات','income']}});
const entry=(amount,ref='E',day=date)=>({date:day,ref,center:'FARM',
  lines:[{account:'501',debit:Math.max(amount,0),credit:Math.max(-amount,0)}]});

test('المخصص متاح من بداية الفترة ويجمع المصروف الفعلي عبر الفروع دون الإقفالات',()=>{
  const data=state([entry(2000),entry(-350,'REV','2026-06-20'),entry(501,'NEXT','2026-07-01'),
    entry(1500,'PREV','2026-03-31'),entry(3800,'FUTURE','2027-04-01'),
    {...entry(9999,'CLOSING'),periodClosing:true},{...entry(9999,'VOID'),voided:true}]);
  const usage=budgetUsageIndex(data);
  assert.deepEqual(usage(budget,'2026-03'),{actual:0,requested:0,ordered:0,combined:0,allocated:0});
  assert.equal(usage(budget,'2026-04').allocated,2500);
  assert.equal(usage(budget,'2026-05').actual,2000);
  assert.deepEqual(usage(budget,'2026-06'),{actual:1650,requested:0,ordered:0,combined:1650,allocated:2500});
  assert.equal(usage(budget,'2026-07').allocated,5000);
  assert.deepEqual(usage(budget,'2028-01'),{actual:2151,requested:0,ordered:0,combined:2151,allocated:10000});
  assert.deepEqual(budgetLedger(data,budget,'2026-06').map(row=>row.amount),[2000,-350]);
});

test('تتطابق الحصص مع التقريب في الأستاذ وتحترم تخصيص كل سطر والمشروع والبعد المحاسبي',()=>{
  const data=state([{ref:'JE',date,center:'SRC',dimensions:{REG:'north',PROJECT:'P'},
    centerAllocation:[{center:'FARM',bps:5000},{center:'OTHER',bps:5000}],
    lines:[{account:'502',debit:1,credit:0},{account:'501',debit:9,credit:0},
      {account:'501',center:'REGION',debit:13,credit:0,project:'Q',dimensions:{REG:'south'}},
      {account:'406',credit:23,debit:0}]}]);
  const actual=extra=>budgetUsage(data,{...budget,...extra}).actual;
  assert.equal(actual({target:'SRC'}),0);
  assert.equal(actual({target:'FARM'}),4);
  assert.equal(actual({}),4+13);
  assert.equal(actual({against:'project',target:'Q'}),13);
  assert.equal(actual({against:'project',target:'P'}),9);
  assert.equal(actual({against:'dimension',dimension:'REG',target:'north'}),9);
  assert.equal(actual({against:'dimension',dimension:'REG',target:'south'}),13);
  assert.equal(actual({against:'dimension',dimension:'SITE',target:'south'}),0);
  assert.equal(actual({account:'406'}),12);
  assert.deepEqual(budgetLedger(data,budget),[{date,ref:'JE',source:'actual',amount:17}]);
});

test('تُفحص الزيادة المستجدة بحدّي الفترة والمستند بما في ذلك الإلغاء والترحيل بأثر رجعي',()=>{
  const signs=(before,after)=>budgetViolations(state(before),state(after)).map(v=>[v.limit,v.action,v.month,v.allowed,v.amount]);
  assert.deepEqual(signs([],[entry(2500)]),[]);
  assert.deepEqual(signs([],[entry(2501)]),[['period','warn','2026-04',2500,2501]]);
  assert.deepEqual(signs([],[entry(10001)]),[
    ['period','warn','2026-04',2500,10001],['annual','stop','2027-03',10000,10001]]);
  const credit=entry(-2000,'REV');
  assert.deepEqual(signs([entry(12001)],[entry(12001),credit]),[]);
  assert.deepEqual(signs([entry(3500),credit],[entry(3500)]),[['period','warn','2026-04',2500,3500]]);
  const later=entry(4700,'LATER','2026-08-12');
  assert.deepEqual(signs([later],[later,entry(301)]),[['period','warn','2026-08',5000,5001]]);
  assert.deepEqual(signs([later],[later]),[]);
  for (const doc of [{status:'draft'},{status:'cancelled'},{deleted:true},
      {controls:{actual:{annual:'ignore',period:'ignore'}}}]) {
    assert.deepEqual(budgetViolations(state(),state([entry(20000)],[{...budget,...doc}])),[]);
  }
});

test('تقيس ميزانية الإيرادات صافي الدائن دون منع تجاوز إيراداتها المستهدفة',()=>{
  const income={...budget,account:'406'};
  const posted=state([{ref:'S',date,center:'FARM',lines:[{account:'406',credit:12345,debit:0}]}],[income]);
  assert.equal(budgetUsage(posted,income).actual,12345);
  assert.deepEqual(budgetViolations(state(),posted),[]);
});

const request={...scope,kind:'budget-commitment',type:'request',code:'R',date,amount:2000,budget:'OLD'};
const order={...request,type:'order',code:'O',target:'REGION',date:'2026-05-02',request:'R',amount:1500,reference:'PO'};
const invoice={type:'purchase',ref:'B',purchaseOrder:'PO',date:'2026-06-02'};
const bill=entry(1200,invoice.ref,invoice.date);
const balances=(state,through)=>projectedCommitments(state,through)
  .filter(r=>r.kind==='budget-commitment').map(r=>[r.fulfilled,r.remaining]);

test('تتحول طلبات المواد إلى أوامر ثم إلى مصروفات دون مضاعفة أو تغيير أرصدة الأشهر السابقة',()=>{
  const rows=[budget,{...request,closed:true,closedDate:'2026-08-15'},{...order,closed:true,closedDate:'2026-07-10'}];
  const data={...state([bill],rows),events:[invoice],month:'2026-06'};
  const snapshot=structuredClone(data);
  const usage=budgetUsageIndex(data);
  assert.deepEqual(balances(data,'2026-04'),[[0,2000],[0,0]]);
  assert.deepEqual(balances(data,'2026-05-02'),[[1500,500],[0,1500]]);
  assert.deepEqual(balances(data),[[1500,500],[1200,300]]);
  assert.deepEqual(balances(data,'2026-07-09'),[[1500,500],[1200,300]]);
  assert.deepEqual(balances(data,'2026-07-10'),[[1500,500],[1200,0]]);
  assert.deepEqual(balances(data,'2026-08'),[[1500,0],[1200,0]]);
  assert.deepEqual(usage(budget,'2026-04'),{actual:0,requested:2000,ordered:0,combined:2000,allocated:2500});
  assert.deepEqual(usage(budget,'2026-05'),{actual:0,requested:500,ordered:1500,combined:2000,allocated:2500});
  assert.deepEqual(usage(budget,'2026-06'),{actual:1200,requested:500,ordered:300,combined:2000,allocated:2500});
  assert.equal(usage(budget,'2026-07').combined,1700);
  assert.equal(usage(budget,'2026-08').combined,1200);
  assert.deepEqual(budgetLedger(data,budget,'2026-06'),[
    {source:'request',date,ref:'R',amount:500},
    {source:'order',date:order.date,ref:'O',amount:300},
    {source:'actual',date:invoice.date,ref:'B',amount:1200},
  ]);
  assert.equal(budgetLedger(data,budget,'2026-08').length,1);
  assert.deepEqual(data,snapshot);
});

test('يقتصر تنفيذ أوامر الشراء على صافي السطور المرحّلة المطابقة دون تكرار أو تجاوز قيمة الأمر',()=>{
  const lines=[{account:'501',debit:1400},{account:'501',credit:200},{account:'502',debit:1200},
    {account:'501',debit:900,center:'OTHER'}];
  const data={...state([{...bill,lines}],[{...order,amount:1000},{...order,code:'O2'}]),events:[invoice]};
  assert.deepEqual(balances(data),[[1000,0],[200,1300]]);
  for (const event of [{...invoice,voided:true},{...invoice,type:'sale'},{...invoice,purchaseOrder:'OTHER'}])
    assert.deepEqual(balances({...data,events:[event]}),[[0,1000],[0,1500]]);
  for (const move of [{...bill,periodClosing:true},{...bill,date:'2026-05-01'},{...bill,voided:true}])
    assert.deepEqual(balances({...data,journal:[move]}),[[0,1000],[0,1500]]);
  const expense={...invoice,type:'expense',purchaseOrder:'',ref:'PO'};
  const payment={...bill,ref:'PO',lines:[{account:'501',debit:3000}]};
  assert.deepEqual(balances({...data,journal:[payment],events:[expense]}),[[1000,0],[1500,0]]);
});

test('تنفيذ الالتزام يحترم البُعد والمشروع وتوزيع المركز على مستوى السطر وتاريخ الميزانية',()=>{
  const move={...bill,centerAllocation:[{center:'FARM',bps:2500},{center:'OTHER',bps:7500}],
    dimensions:{REG:'north',PROJECT:'A'},lines:[
      {account:'501',debit:1000,credit:0},{account:'501',debit:200,credit:0,dimensions:{REG:'south',PROJECT:'B'}}]};
  const fulfilled=extra=>balances({...state([move],[{...order,...extra}]),events:[invoice]})[0][0];
  assert.equal(fulfilled({}),300);
  assert.equal(fulfilled({against:'project',target:'B'}),200);
  assert.equal(fulfilled({against:'dimension',dimension:'REG',target:'north'}),1000);
  assert.equal(fulfilled({against:'dimension',dimension:'SITE',target:'north'}),0);
  const prior={...order,date:'2026-03-31'};
  assert.equal(budgetUsage({...state([move],[prior]),events:[invoice]},budget).ordered,0);
});

test('تُختبر حدود طلبات المواد والأوامر والإجمالي كل على حدة وعند إلغاء الفواتير',()=>{
  const doc={...budget,controls:{actual:limits,request:limits,order:limits,cumulative:{annual:'stop',period:'stop'}}};
  const check=(before,after)=>budgetViolations(before,after).map(v=>[v.source,v.action,v.amount]);
  const start=state([],[doc]);
  const req=state([],[doc,{...request,amount:2600}]);
  const ordered=state([],[...req.professional,{...order,amount:2600}]);
  const billed={...ordered,journal:[bill],events:[invoice]};
  assert.deepEqual(check(start,req),[['request','warn',2600],['cumulative','stop',2600]]);
  assert.deepEqual(check(req,ordered),[['order','warn',2600]]);
  assert.deepEqual(check(ordered,billed),[]);
  assert.deepEqual(check(billed,ordered),[['order','warn',2600]]);
  assert.deepEqual(check(billed,{...billed,journal:[bill,entry(1,'NEW','2026-06-03')]}),[['cumulative','stop',2601]]);
});
