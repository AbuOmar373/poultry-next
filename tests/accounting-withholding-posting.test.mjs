import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {withholdingHistory} from '../public/withholding-history.js';

test('مسار الفئات يحفظ فلاتر المجموعة والبحث والحالة',()=>{
  const {params}=farmRoute('/accounts/tax-templates?section=tax-withholding-category&stRef=W&stCategory=VIP&stStatus=upcoming&stTerm=test');
  assert.deepEqual(['desk','section','stRef','stCategory','stStatus','stTerm'].map(key=>params.get(key)),
    ['professional','tax-withholding-category','W','VIP','upcoming','test']);
});

test('جمع الفواتير والاستقطاع مرة واحدة على السداد مع حفظ الأثر السابق',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const res=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'}}));
    const result=await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,300));
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  const state=()=>api('state?month=2025-03');
  const date='2025-03-02';
  const submit=(event,status=201)=>api('event',{event:{date,...event}},status);
  const save=(values,version=0,status=200)=>api('accounting/professional',{kind:'tax-withholding-category',code:'WH',version,values},status);
  await api('register',{tenant:'wh-posting',username:'owner',name:'مالك',farmName:'بيّاض',
    email:'wh-posting@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:'2025-01-01',name:'المزرعة'});
  await api('accounts',{code:'2901',name:'استقطاع المشتريات',group:'liability',accountType:'Tax'},201);
  await submit({type:'capital',ref:'CASH',cashAccount:'111',amount:'2000'});
  const rate={group:'A',fromDate:'2025-01-01',toDate:'2025-12-31',rate:'5',cumulativeThreshold:'150'};
  const values={name:'استقطاع',account:'2901',basis:'net',disableTransactionThreshold:true,rates:[rate]};
  await save(values);
  const contract={withholdingCategory:'WH',withholdingGroup:'A'};
  const item={item:'F01',location:'MAIN',qty:'1',price:'100',taxRate:'15'};
  const po={type:'purchase',party:'عمر',...item};
  await submit({...po,ref:'INVALID',withholdingCategory:'WH'},400);
  await submit({...po,ref:'IN1',...contract});
  const second={type:'purchase',party:po.party,ref:'IN2',lines:[item],...contract};
  await submit(second);
  const pay={type:'pay',cashAccount:'111',amount:'105',invoice:'IN2'};
  await submit({...pay,ref:'DOUBLE',...contract},400);
  await submit({...pay,ref:'PAID'});
  await submit({...po,ref:'IN3'});
  await submit({...pay,ref:'PART',amount:'57.50',invoice:'IN3',...contract});
  const invoice=(s,ref)=>s.invoices.find(i=>i.ref===ref);
  const snapshot=(s,ref)=>s.events.find(e=>e.ref===ref).postedWithholding;
  const first=await state();
  assert.equal(snapshot(first,'IN1').tax,0);
  assert.equal(snapshot(first,'IN2').tax,1000);
  assert.equal(invoice(first,'IN2').total,10500);
  assert.equal(invoice(first,'IN2').balance,0);
  assert.equal(snapshot(first,'PART').tax,250);
  assert.equal(first.balances['2901'],-1250);
  assert.equal(first.balances.WH1,0);
  assert.deepEqual(withholdingHistory(first,first.professional.find(r=>r.code==='WH'),{date,side:'supplier',party:'عمر',group:'A'}),
    {prior:25000,priorTax:1250});
  await save({...values,account:'WH1',basis:'gross',rates:[{...rate,rate:'10',cumulativeThreshold:'0'}]},1);
  await submit({type:'remit_tax',ref:'REMIT',transactionRef:'IN2',cashAccount:'111',amount:'10'});
  await submit({...item,ref:'SALE',type:'sale',party:'متجر',product:'item',...contract});
  const final=await state();
  assert.equal(snapshot(final,'IN2').version,1);
  assert.equal(final.balances['2901'],-250);
  assert.equal(final.balances.WH1,-1150);
  assert.equal(invoice(final,'SALE').total,12650);
  assert.equal(invoice(final,'SALE').tax,1500);
  await save({deleted:true},2,400);
});

test('استقطاع الزيادة على فاتورة باليورو أو عند سدادها بالدولار يحفظ مبالغ العملتين',async()=>{
  const {compute}=await import('../lib/engine.mjs');
  const date='2025-01-01';
  const category={kind:'tax-withholding-category',code:'FOREIGN',version:1,name:'مستورد',account:'WH1',basis:'gross',
    disableTransactionThreshold:true,taxOnExcess:true,
    rates:[{fromDate:date,toDate:'2025-12-31',group:'',rate:'10',singleThreshold:'0',cumulativeThreshold:'37.50'}]};
  const e=(type,ref,data)=>({type,ref,date,...data});
  const invoice=e('purchase','IN',{party:'مورد',item:'F01',qty:'1',location:'MAIN',price:'100',invoiceRateRef:'EU'});
  const pay=e('pay','PAY',{invoice:'IN',fxAccount:'WALLET',paymentRateRef:'US',settlementRateRef:'EU',amount:'100'});
  const events=[e('open_cash','START',{amount:'2000'}),
    e('fx_account','WALLET',{fxName:'دولار',currency:'USD',precision:2}),
    e('fx_account','WALLET-EU',{fxName:'يورو',currency:'EUR',precision:2}),
    e('fx_rate','US',{currency:'USD',purpose:'market',fxRate:'3.75'}),
    e('fx_rate','EU',{currency:'EUR',purpose:'market',fxRate:'4.125'}),
    e('fx_buy','BUY',{fxAccount:'WALLET',units:'200',rateRef:'US',cashAccount:'111'})];
  const ledger=(...rows)=>compute({events:[...events,...rows],professional:[category],mode:'demo',start:date,barns:[],
    items:[{code:'F01',name:'علف',group:'feed'}],locations:[{code:'MAIN'}]},'2025-01');
  const charged=ledger({...invoice,withholdingCategory:'FOREIGN'});
  assert.equal(charged.invoices[0].total,37500);
  assert.equal(charged.invoices[0].foreign.total,9091);
  const paid=ledger(invoice,{...pay,withholdingCategory:'FOREIGN'});
  const [w]=paid.collections.withheld;
  assert.deepEqual([w.tax,w.paymentAmount,w.paymentTax,w.paymentNet],[3750,11000,1000,10000]);
  assert.equal(paid.balances.WH1,-3750);
  assert.equal(paid.invoices[0].balance,0);
});
