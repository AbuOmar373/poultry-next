import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {journalWithholding,withholdingRows} from '../public/journal-withholding.js';
import {withholdingOptions} from '../app/accounts/_components/journals/withholding.js';

const party='مؤسسة الواحة';
const date='2025-03-25';
const rate={fromDate:'2025-01-01',toDate:'2025-12-31',group:'محلي',rate:'5',singleThreshold:'125',cumulativeThreshold:'150'};
const category={kind:'tax-withholding-category',code:'LOCAL',version:1,account:'2901',basis:'gross',rates:[rate]};
const withholding={category:'LOCAL',group:'محلي',side:'supplier'};
const event=ref=>({ref,date,type:'journal',voucherType:'cash',party,withholding,
  lines:[{account:'519',debit:'100'},{account:'113',debit:'15'},{account:'111',credit:'115'}]});

test('يميز محرر القيد فئة الاستقطاع ومجموعتها عن القالب القديم حتى عند تطابق الرمز',()=>{
  const raw={voucherType:'cash',jeTaxSide:'supplier',jeTaxGroup:'محلي',jeTaxTemplate:'@LOCAL',jeTaxRate:'5'};
  assert.deepEqual(withholdingOptions(raw,[]),withholding);
  assert.deepEqual(withholdingOptions({...raw,jeTaxTemplate:'LOCAL'},[]),{side:'supplier',template:'LOCAL'});
  assert.deepEqual(withholdingOptions({...raw,jeTaxTemplate:'@@LOCAL'},[]),{side:'supplier',template:'@LOCAL'});
});

test('يراعي القيد حسابات الضريبة المخصصة عند حساب الوعاء ويحتفظ بشروط الفئة عند إعادة التشغيل',()=>{
  const state={professional:[category],chartOfAccounts:[{code:'181',accountType:'Tax'}]};
  const doc=event('NEW');
  doc.lines[1].account='181';
  const rows=doc.lines.map(line=>({...line,debit:Number(line.debit || 0)*1000,credit:Number(line.credit || 0)*1000}));
  const calc=options=>journalWithholding({...doc,withholding:options},rows,3,undefined,state);
  assert.equal(calc({...withholding,group:''}),undefined);
  assert.equal(calc(withholding).tax,0);
  const w=calc({...withholding,ignoreThreshold:true});
  assert.deepEqual([w.gross,w.base,w.tax,w.net],[115000,100000,5000,110000]);
  assert.deepEqual(withholdingRows(rows,w).at(-1),{account:'2901',credit:5000,debit:0});
  assert.deepEqual(journalWithholding({...doc,withholding:w,postedWithholding:w},rows,3),w);
});

test('يجمّع الاستقطاع القيود دون الحد ويحفظ حساب الفئة عند تغييرها والتوريد والعكس',async t=>{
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
  const submit=(entry,status=201)=>api('accounting/journal-entry',{action:'submit',version:0,event:entry},status);
  const save=(values,version=0,status)=>api('accounting/professional',{kind:category.kind,code:category.code,version,values},status);
  await api('register',{tenant:'journal-group',username:'owner',name:'مالك',farmName:'بيّاض',
    email:'journal-group@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:'2025-01-01',name:'المزرعة'});
  await api('accounts',{code:category.account,name:'استقطاع محلي',group:'liability',accountType:'Tax'},201);
  await api('event',{event:{date,type:'capital',ref:'START',cashAccount:'111',amount:'1000'}},201);
  const values={name:'استقطاع',account:category.account,basis:category.basis,rates:[rate]};
  await save(values);
  for (const invalid of [{group:'أخرى'},{rate:'1'},{template:'LOCAL'}])
    await submit({...event('BAD'),withholding:{...withholding,...invalid}},400);
  await submit(event('FIRST'));
  await submit(event('SECOND'));
  const posted=await state();
  const [first,second]=['FIRST','SECOND'].map(ref=>posted.events.find(e=>e.ref===ref).postedWithholding);
  assert.deepEqual([first.tax,first.base,second.prior,second.tax,second.net],[0,10000,10000,1000,10500]);
  assert.equal(posted.balances['2901'],-1000);
  assert.equal(posted.balances.WH1,0);
  await save({deleted:true},1,400);
  await save({...values,account:'WH1',rates:[{...rate,rate:'3'}]},1);
  await submit(event('SECOND'));
  const remittance={date,type:'remit_tax',ref:'REMIT',transactionRef:'SECOND',amount:'4',cashAccount:'111'};
  await api('event',{event:remittance},201);
  assert.equal((await state()).balances['2901'],-600);
  await api('void',{ref:'REMIT',reason:'تصحيح'});
  await api('event',{event:{date,type:'reverse_journal',ref:'REV',journalRef:'SECOND',note:'تصحيح'}},201);
  const reversed=await state();
  assert.equal(reversed.balances['2901'],0);
  await submit(event('REPLACEMENT'));
  const final=await state();
  assert.equal(final.balances.WH1,-600);
});
