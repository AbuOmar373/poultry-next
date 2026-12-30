import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {projectedCommitments} from '../public/budget-commitments.js';
import {budgetUsage} from '../public/budget-controls.js';

test.before(async t=>{await isolate(t);});

async function setup(tenant) {
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000', start='2025-01-01';
  let cookie='';
  async function api(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,300));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  const state=(month='2025-06')=>api('state?month='+month);
  const post=(event,status=201)=>api('event',{event:{date:start,...event}},status);
  const save=(kind,values,code='',version=0,status=200)=>
    api('accounting/professional',{kind,values,code,version},status);
  const create=(values,status=200)=>save('budget-commitment',values,'',0,status);
  const individual={annual:'ignore',period:'stop'};
  const cumulative={annual:'stop',period:'ignore'};
  const controls={actual:{annual:'ignore',period:'ignore'},request:individual,order:individual,cumulative};
  const plan={action:'submit',against:'center',target:'CC',from:'2025-01',to:'2025-12',amount:'1200',controls};

  await api('register',{tenant,username:'owner',name:'مالك',farmName:'بيّاض',
    email:tenant+'@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start,name:'المزرعة'});
  await post({type:'cost_center',ref:'CC',name:'الإدارة'});
  return {api,start,state,post,save,create,plan};
}

test('ارتباط التزامات الميزانية بطلبات المواد والأوامر والفواتير والمصروفات من خلال واجهة المحاسبة',async t=>{
  const {api,start,state,post,save,create,plan}=await setup('budget-orders');
  const close=(code,date,status=200)=>save('budget-commitment',{action:'close',date},code,1,status);
  const balance=(data,code)=>projectedCommitments(data).find(r=>r.kind==='budget-commitment' && r.code===code);
  const doc=await save('budget-document',{...plan,account:'513'});
  const req={budget:doc.code,type:'request',date:'2025-01-03',amount:'95',reference:'REQ'};
  const po={budget:doc.code,type:'order',date:'2025-02-05',amount:'75',reference:'SERVICE'};

  await t.test('تنفذ حدود الطلب والأمر المستقلة وترفض إعادة استخدام المرجع أو تزوير الأرصدة',async()=>{
    for (const values of [req,po]) {
      const error=await create({...values,date:'2025-01-05',amount:'100.01'},400);
      assert.match(error.error,/100\.01/);
    }
    for (const extra of [{date:'2024-12-31'},{amount:'0'},{fulfilled:100},{account:'519'},{closed:true}])
      await create({...req,...extra},400);
    assert.equal((await state()).professional.filter(row=>row.kind==='budget-commitment').length,0);
  });

  const request=await create(req);
  const linked={...po,request:request.code};
  await create(req,400);
  await create({...linked,date:'2025-01-02'},400);
  await create({...linked,amount:'95.01'},400);
  const order=await create(linked);
  await create({...linked,reference:'EXCESS',amount:'20.01'},400);
  await close(request.code,'2025-02-01',400);
  const expense={type:'expense',date:'2025-03-03',admin:'yes',party:'الفني',costItemId:'electricity',
    center:'CC',ref:po.reference,amount:'60'};
  await post(expense);

  await t.test('تحل المصروفات الفعلية محل الجزء المنفذ من الأمر وتطبق الرقابة الإجمالية ذريًا',async()=>{
    const data=await state();
    assert.equal(balance(data,request.code).remaining,2000);
    assert.equal(balance(data,order.code).remaining,1500);
    assert.deepEqual(budgetUsage(data,doc,data.month),{
      actual:6000,requested:2000,ordered:1500,combined:9500,allocated:60000});
    await post({...expense,ref:'EXTRA',amount:'1105.01'},400);
    assert(!(await state()).events.some(e=>e.ref==='EXTRA'));
    await post({...expense,ref:'EXTRA',amount:'1105'});
    assert.equal(budgetUsage(await state(),doc).combined,120000);
    await api('void',{ref:'EXTRA',reason:'تصحيح'});
  });

  await t.test('تحرير الرصيد المتبقي عند الإغلاق يحافظ على الأشهر السابقة ويمنع الطلب المغلق',async()=>{
    await close(order.code,'2025-03-02',400);
    await close(order.code,'2025-04-01');
    await close(request.code,'2025-05-01');
    await create({...linked,reference:'AFTER',date:'2025-05-02',amount:'10'},400);
    assert.equal(balance(await state('2025-01'),request.code).remaining,9500);
    assert.equal(balance(await state('2025-02'),order.code).remaining,7500);
    assert.equal(budgetUsage(await state('2025-03'),doc,'2025-03').combined,9500);
    assert.equal(budgetUsage(await state('2025-04'),doc,'2025-04').combined,8000);
    assert.equal(budgetUsage(await state(),doc).combined,6000);
  });

  await t.test('تُنفذ أوامر المواد بالفاتورة ذات رقم أمر الشراء وتعود أرصدتها عند إلغاء الفاتورة',async()=>{
    const settings=(await state()).accountingSettings;
    await api('accounting/settings',{...settings,periodicFrom:start});
    const materials=await save('budget-document',{...plan,account:'519'});
    const purchase=await create({...po,budget:materials.code,reference:'SUPPLIER-ORDER'});
    const invoice={type:'purchase',ref:'BILL',date:'2025-03-17',center:'CC',purchaseOrder:purchase.reference,
      item:'F01',location:'MAIN',price:'10',qty:'5',party:'مورد'};
    await post(invoice);
    const posted=await state();
    assert.equal(balance(posted,purchase.code).remaining,2500);
    assert.equal(budgetUsage(posted,materials).combined,7500);
    await api('void',{ref:invoice.ref,reason:'تصحيح الفاتورة'});
    const cancelled=await state();
    assert.equal(balance(cancelled,purchase.code).remaining,7500);
    assert.equal(budgetUsage(cancelled,materials).actual,0);
  });
});

test('يُحتسب طلب المواد بوحدة الشراء ويُفحص أمر الشراء بعد التحويل بسعر الصرف المتاح في تاريخه',async t=>{
  const {api,state,post,save,create,plan}=await setup('budget-order-units');
  const doc=await save('budget-document',{...plan,account:'513',amount:'12000'});
  const date='2025-01-15',budget=doc.code;
  const request=await create({budget,date,type:'request',qty:'1.25',amount:'800'});
  assert.equal(request.amount,100000);

  await post({type:'fx_account',ref:'USD-ACCOUNT',currency:'USD',precision:2,fxName:'دولار'});
  const rate={type:'fx_rate',currency:'USD',purpose:'market'};
  await post({...rate,ref:'USD-EARLY',date:'2025-01-05',fxRate:'4'});
  await post({...rate,ref:'USD-LATER',date:'2025-01-20',fxRate:'3.75'});
  const order={budget,date,type:'order',rateRef:'USD-EARLY'};
  await create({...order,rateRef:'USD-LATER',amount:'10'},400);
  const excess=await create({...order,amount:'250.01'},400);
  assert.match(excess.error,/1000\.04/);
  const accepted=await create({...order,qty:'1.25',amount:'200',request:request.code});
  assert.equal(accepted.amount,100000);
  assert.equal(accepted.originalAmount,25000);
  await api('void',{ref:order.rateRef,reason:'سعر مستخدم'},400);
  const data=await state('2025-01');
  assert.equal(data.professional.filter(r=>r.kind==='budget-commitment').length,2);
  assert.deepEqual(budgetUsage(data,doc,data.month),{
    allocated:100000,requested:0,ordered:100000,actual:0,combined:100000});
});
