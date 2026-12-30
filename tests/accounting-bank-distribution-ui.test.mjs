import assert from 'node:assert/strict';
import test from 'node:test';
import { render, payload } from '../public/accounting-feed.js';
import { allocationLimits } from '../app/accounts/_components/banking/distribution.js';

const day = '2026-01-24';
const connection = {cashAccount:'111',sandbox:false,provider:'lean'};
const transaction = {id:'B1',cashAccount:'111',date:day,description:'Bank <memo>',amount:2345};
const part = {date:day,ref:'C1',transactionRef:'JV1',lineNo:3,allocatedAmount:1300};
const row = {...transaction,allocations:[part],allocatedAmount:1300,remainingAmount:1045};

function context() {
  const state = {mode:'live',baseCurrency:'KWD',start:'2026-01-01',closedThrough:'',events:[],
    accounts:{111:['Bank']},chartOfAccounts:[{code:'111',cash:true}],clearances:[{cashAccount:'111',...part}],
    journal:[{ref:'JV1',date:day,lines:[{account:'111',lineNo:1,debit:1045,credit:0},
      {account:'111',lineNo:3,debit:2000,credit:0}]}],
    bankFeed:{connections:[{...connection,baseCurrency:'KWD'}],rows:[row]}};
  const E = value=>String(value).replaceAll('<','&lt;');
  return {state,params:new URLSearchParams(),month:'2026-01',view:'bank-feed',today:()=>day,
    tr:String,E,link:(_,label)=>E(label),pill:E,btn:(_,action,id)=>action+'/'+id,M:n=>(n/1000).toFixed(3),
    table:(heads,rows)=>rows.flat().join(' '),panel:(_,__,body)=>body,
    csv:(_,heads,rows)=>rows.map(r=>{
      assert.equal(r.length,heads.length);
      return Object.fromEntries(heads.map((heading,i)=>[heading,r[i]]));
    }),
  };
}

test('توزيع السطور يحتسب المتبقي من السند ومن حركة البنك بعد كل تخصيص مستقل', () => {
  const voucher = {key:'["JV1",3]',movement:{remainingAmount:700}};
  const other = {key:'["JV1",1]',movement:{remainingAmount:1045}};
  const another = {...transaction,id:'B2',amount:500};
  const lines = [{...voucher,row,value:300},{...other,row,value:745},{...voucher,row:another,value:400}];
  const limits = allocationLimits(lines);
  assert.deepEqual(limits.map(l=>[l.bankLeft,l.voucherLeft,l.max,l.duplicate]),[
    [0,0,300,false],[0,300,745,false],[100,0,400,false],
  ]);
  assert.equal(allocationLimits([...lines,lines[0]])[3].duplicate,true);
  assert.equal(allocationLimits([...lines,{...other,row:another,value:301}])[3].bankLeft,-201);
  assert.equal(allocationLimits([...lines,{...other,row:another,value:301}])[3].voucherLeft,-1);
  assert.equal(allocationLimits([{row,value:0}])[0],null);
});

test('تظهر المبالغ الجزئية وخيارات الإلغاء مع تصدير كل توزيع دون تكرار مبلغ الكشف', () => {
  const ctx = context();
  const html = render(ctx);
  assert.match(html,/مطابقة جزئية.*1\.045.*detail\/C1.*JV1 · رقم البند 3.*1\.300.*void\/C1.*acc-feed-allocate\/B1/);
  assert.match(html,/acc-feed-auto\/111/);
  assert.doesNotMatch(html,/acc-feed-match|<memo>/);
  const extra = {...part,ref:'C2',lineNo:1,allocatedAmount:1045};
  ctx.state.bankFeed.rows = [{...row,allocations:[part,extra],allocatedAmount:2345,remainingAmount:0,clearanceRef:'C2'}];
  ctx.state.clearances.push({...extra,cashAccount:'111'});
  const full = render(ctx);
  assert.match(full,/تمت المطابقة.*void\/C1.*void\/C2/);
  assert.doesNotMatch(full,/acc-feed-allocate|acc-feed-match|acc-feed-auto/);
  const exported = render(ctx,true);
  assert.deepEqual(exported.map(v=>[v['قبض'],v['مرجع المطابقة'],v['رقم البند'],v['مبلغ المطابقة'],v['متبقي الحركة']]),
    [[2.345,'C1',3,1.3,0],['','C2',1,1.045,'']]);
  ctx.state.closedThrough = day;
  assert.doesNotMatch(render(ctx),/void\//);
});

test('إرسال مخصصات جزئية بالوحدات الصحيحة يحفظ هويات البنود والحركات بعد حذف سطر', () => {
  const form = {id:'acc-feed-allocate',dataset:{precision:'3'},
    querySelectorAll:()=>[0,2,3].map(i=>({dataset:{bankPart:String(i),ref:'C'+i}}))};
  const raw = {cashAccount:'111',bankRow0:'B1',voucher0:'["JV1",1]',portion0:'1.001',
    bankRow2:'B1',voucher2:'["JV1",3]',portion2:'0.010',bankRow3:'B2',voucher3:'["JV1",3]',portion3:'0.571'};
  assert.deepEqual(payload(form,raw),['accounting/bank-match',{cashAccount:'111',allocations:[
    {id:'B1',ref:'C0',transactionRef:'JV1',lineNo:1,allocatedAmount:1001},
    {id:'B1',ref:'C2',transactionRef:'JV1',lineNo:3,allocatedAmount:10},
    {id:'B2',ref:'C3',transactionRef:'JV1',lineNo:3,allocatedAmount:571},
  ]}]);
  form.dataset.precision = '0';
  form.querySelectorAll = ()=>[{dataset:{bankPart:'2',ref:'JPY-C'}}];
  assert.deepEqual(payload(form,{fxAccount:'111',bankRow2:'B3',voucher2:'["FX"]',portion2:'165'})[1],
    {fxAccount:'111',allocations:[{id:'B3',ref:'JPY-C',transactionRef:'FX',allocatedAmount:165}]});
});

test('تستبعد الحافظة الأجنبية الحركات المبكرة وتعرض المتبقي بعد التوزيع بعملة الحساب', () => {
  const ctx = context();
  const account = {fxAccount:'111',precision:2,currency:'EUR'};
  ctx.F = (n,d)=>n.toFixed(d);
  ctx.state.bankFeed = {connections:[{...account,baseCurrency:'KWD',sandbox:false,provider:'lean'}],
    rows:[{...account,id:'FX',date:day,amount:-500,description:'bank'}]};
  ctx.state.fx = {accounts:[{ref:'111',precision:2,currency:'EUR',fxName:'foreign',date:ctx.state.start}],
    movements:[{ref:'P',fxAccount:'111',date:day,units:-10000,allocatedAmount:200,remainingAmount:800}]};
  ctx.state.banking = {cheques:[{paymentRef:'P',fxAccount:'111',chequeNo:'74',chequeDate:'2026-01-26'}]};
  ctx.today = ()=>'2026-01-26';
  assert.doesNotMatch(render(ctx),/acc-feed-allocate/);
  ctx.state.bankFeed.rows[0].date = '2026-01-26';
  Object.assign(ctx.state.bankFeed.rows[0],{allocations:[{ref:'FXC',date:day,allocatedAmount:200,transactionRef:'P'}],
    allocatedAmount:200,remainingAmount:300});
  const html = render(ctx);
  assert.match(html,/3\.00 EUR.*2\.00 EUR.*acc-feed-allocate\/FX/);
  assert.doesNotMatch(html,/acc-feed-match/);
  assert.equal(render(ctx,true)[0]['رمز العملة'],'EUR');
});

test('يتوافر الكشف المحلي دون مزود وتظل حركات الحساب المرتبط منفصلة عنه', () => {
  const ctx = context();
  ctx.panel = (_,__,body,tools='')=>body+tools;
  const local = {...transaction,id:'LOCAL',manual:true,amount:1045};
  ctx.state.bankFeed = {rows:[],connections:[]};
  assert.match(render(ctx),/acc-feed-statement/);
  ctx.state.bankFeed.rows = [local];
  const manual = render(ctx);
  assert.match(manual,/كشف البنك المحلي.*acc-feed-allocate\/LOCAL.*acc-feed-remove\/LOCAL/);
  assert.match(manual,/acc-feed-auto\/local:111/);
  assert.doesNotMatch(manual,/acc-feed-(match|sync|schedule)/);
  ctx.state.bankFeed.connections.push({...connection,baseCurrency:'KWD'});
  const both = render(ctx);
  assert.match(both,/acc-feed-sync\/111/);
  assert.match(both,/acc-feed-auto\/local:111/);
  assert.doesNotMatch(both,/acc-feed-auto\/111|acc-feed-match/);
  ctx.state.bankFeed.rows.push({...local,manual:undefined,id:'PROVIDER'});
  assert.match(render(ctx),/acc-feed-match\/PROVIDER/);
  assert.doesNotMatch(render(ctx),/acc-feed-remove\/PROVIDER|acc-feed-match\/LOCAL/);
  assert.match(render(ctx,true)[0]['الحساب'],/كشف البنك المحلي/);
  assert.doesNotMatch(render(ctx,true)[1]['الحساب'],/كشف البنك المحلي/);
  Object.assign(local,{allocatedAmount:100,remainingAmount:945,allocations:[{...part,allocatedAmount:100}]});
  assert.doesNotMatch(render(ctx),/acc-feed-remove/);
  ctx.state.closedThrough = '2026-01-31';
  assert.doesNotMatch(render(ctx),/acc-feed-(statement|remove|allocate|auto)/);
});

test('الكشف المحلي يرسل المبالغ بإشارة الحركة ويفصل أمر الحذف عن التخصيص', () => {
  const dataset = {precision:'3',currency:'KWD'};
  const form = {id:'acc-feed-statement',dataset,
    querySelectorAll:()=>[0,2].map(i=>({dataset:{statementRow:String(i)}}))};
  const raw = {account:'fx:111',direction0:'payment',date0:day,reference0:' a ',amount0:'1.005',
    direction2:'receipt',date2:day,reference2:'b',amount2:'0.001'};
  assert.deepEqual(payload(form,raw),['accounting/bank-statement',{fxAccount:'111',currency:'KWD',precision:3,rows:[
    {date:day,reference:'a',amount:-1005},{date:day,reference:'b',amount:1},
  ]}]);
  assert.deepEqual(payload({id:'acc-feed-remove',dataset:{...dataset,removeId:'B1'}},
    {account:'111',reason:'correct',confirm:'on'}),['accounting/bank-statement',
    {cashAccount:'111',currency:'KWD',precision:3,removeId:'B1',reason:'correct'}]);
  const distribution = {id:'acc-feed-allocate',dataset:{manual:'1',precision:'3'},
    querySelectorAll:()=>[{dataset:{bankPart:'0',ref:'CL'}}]};
  assert.deepEqual(payload(distribution,{cashAccount:'111',bankRow0:'B1',voucher0:'["R"]',portion0:'0.015'}),
    ['accounting/bank-match',{cashAccount:'111',manual:true,allocations:[
      {id:'B1',transactionRef:'R',allocatedAmount:15,ref:'CL'},
    ]}]);
});

test('معاينة كشف CSV المحلي تتحقق من دقة العملة والتاريخ والمرجع وترفض التكرار قبل الإرسال', async () => {
  const {localStatementRows} = await import('../app/accounts/_components/banking/local-statement.js');
  const parse = (text,precision=3)=>localStatementRows('\uFEFFdate,reference,amount\n'+text,precision,'2026-01-01',day,String);
  assert.deepEqual(parse(day+',"A,1",-0.003\r\n'+day+',B,+12.5110'),[
    {reference:'A,1',date:day,direction:'payment',amount:'0.003'},
    {reference:'B',date:day,direction:'receipt',amount:'12.511'},
  ]);
  assert.equal(parse(day+',A,-7.000',0)[0].amount,'7');
  for (const value of ['=7,1','B,0','B,-0.0001',' B,2\n'+day+',B,1','B,1,3','B,1e4','B,' ])
    assert.throws(()=>parse(day+','+value));
  assert.throws(()=>parse('2025-12-31,B,1'));
  assert.throws(()=>parse('2026-01-25,B,1'));
  assert.throws(()=>parse(day+',A,1.01',0));
  assert.throws(()=>parse(Array.from({length:101},(_,i)=>day+',R'+i+',1').join('\n')));
});
