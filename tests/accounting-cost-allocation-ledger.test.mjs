import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {allocationAmounts,splitEntry} from '../public/center-allocation.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';

const date='2026-01-02';
const targets=(...parts)=>parts.map((ppm,i)=>({center:'ABC'[i],ppm,bps:ppm/10000}));
const half=targets(50_000_000,50_000_000);
const debit=(account,debit,scope)=>({account,debit,credit:0,...scope});
const credit=(account,credit,scope)=>({account,debit:0,credit,...scope});
const setup=['MAIN','X','A','B','C'].map(ref=>({type:'cost_center',ref,date,name:ref}));
const sum=(rows,field)=>rows.reduce((n,r)=>n+r[field],0);
const report=(state,options={})=>generalLedger({state,tr:String,ledgerDetails:true,
  params:new URLSearchParams({groupBy:'none',...options})},state.month);

test('التوزيع التراكمي حسب ترتيب البنود يحفظ كامل المبلغ والكسور والمرتجعات',()=>{
  const rows=targets(50_000_000,30_000_000,20_000_000);
  assert.deepEqual(allocationAmounts(10001,rows),[5001,3000,2000]);
  assert.deepEqual(allocationAmounts(-10001,rows),[-5001,-3000,-2000]);
  assert.deepEqual(allocationAmounts(1,rows),[1,0,0]);
  assert.deepEqual(allocationAmounts(1,targets(40_000_000,20_000_000,40_000_000)),[0,1,0]);
  assert.deepEqual(allocationAmounts(0,rows),[0,0,0]);
  const exact=targets(33_333_333,33_333_334,33_333_333);
  assert.deepEqual(allocationAmounts(100_000_000,exact),[33_333_333,33_333_334,33_333_333]);
  const amounts=allocationAmounts(Number.MAX_SAFE_INTEGER,exact);
  assert.equal(amounts.reduce((total,n)=>total+n,0),Number.MAX_SAFE_INTEGER);
});

test('كل بند يوزّع مستقلاً، وتحتفظ القيود السابقة بالتقريب الأصلي',()=>{
  const entry={center:'MAIN',centerAllocation:half,lines:[
    debit('111',1,{lineNo:1}),debit('111',1,{lineNo:2}),credit('406',2),
  ]};
  const parts=splitEntry(entry);
  assert.deepEqual(parts.map(p=>[p.allocationSource,p.center,sum(p.lines,'debit'),sum(p.lines,'credit')]),
    [['MAIN','A',2,1],['MAIN','B',0,1]]);
  assert.deepEqual(parts[0].lines.map(l=>l.lineNo),[1,2,undefined]);
  const legacy=splitEntry({...entry,centerAllocation:half.map(({center,bps})=>({center,bps}))});
  assert.deepEqual(legacy.map(p=>[p.center,sum(p.lines,'debit'),sum(p.lines,'credit')]),[['A',1,1],['B',1,1]]);
  assert.ok(legacy.every(p=>!Object.hasOwn(p,'allocationSource')));
});

test('تسجّل فروق التقريب في أول مركز وتبقى تخصيصات المشروع والبعد على سطرها',()=>{
  const centerAllocation=[{...half[0],roundOffAccounts:['522']},half[1]];
  const parts=splitEntry({center:'MAIN',centerAllocation,project:'P',lines:[
    debit('522',10),debit('513',30,{center:'X',centerAllocation:targets(60_000_000,40_000_000),
      dimensions:{D:'East'},project:'P2'}),credit('111',40),
  ]});
  const lines=parts.flatMap(p=>p.lines.map(l=>[p.allocationSource,p.center,l.account,l.debit,p.project,p.dimensions?.D]));
  assert.deepEqual(lines.filter(l=>l[2]==='522'),[['MAIN','A','522',10,'P',undefined]]);
  assert.deepEqual(lines.filter(l=>l[2]==='513'),[['X','A','513',18,'P2','East'],['X','B','513',12,'P2','East']]);
});

test('عملة القيد توزّع مستقلة عن الدفتر حتى عند تقريب حصة الدفتر إلى صفر',()=>{
  const state={start:date,month:'2026-01',baseCurrency:'SAR',setup,
    trial:[{account:'513',group:'expense'},{account:'301',group:'equity'}],
    journal:[{date,ref:'J',center:'MAIN',centerAllocation:half,lines:[debit('513',1),credit('301',1)]}],
    events:[{type:'journal',date,ref:'J'}],journalEntries:[{ref:'J',lines:[
      {debit:'0.010',currency:'KWD',precision:3,fxRate:'1'},
      {credit:'0.010',currency:'KWD',precision:3,fxRate:'1'},
    ]}],fx:{accounts:[{currency:'KWD',precision:3}],rates:[]}};
  for (const center of ['A','B']) {
    const base=report(state,{center});
    assert.equal(base.total.debit,center==='A'?1:0);
    assert.equal(base.total.debit,base.total.credit);
    const original=report(state,{center,glCurrency:'KWD'});
    assert.equal(original.error,'');
    assert.equal(original.total.debit,5);
    assert.equal(original.total.credit,5);
    assert.deepEqual(original.items.find(row=>row.debit===5).against,['301']);
  }
});

test('تطابق حصة الإيراد بعملة الفاتورة مع الإشعار الدائن والمرتجع وحفظ الرصيد الأصلي',()=>{
  for (const [currency,precision,price,allocation,expected] of [
    ['USD',2,'100.01',half,[5001,5000]],
    ['KWD',3,'1.001',targets(60_000_000,40_000_000),[601,400]],
    ['JPY',0,'1',targets(60_000_000,40_000_000),[1,0]],
  ]) for (const correction of [{type:'credit_note',amount:price},{type:'return_item',qty:1}]) {
    const events=[...setup,
      {type:'fx_account',date,ref:'W',currency,precision,fxName:currency},
      {type:'fx_rate',date,ref:'FX',currency,fxRate:'50',purpose:'market'},
      {type:'purchase',date,ref:'PO',party:'Vendor',location:'MAIN',item:'F',price:'1',qty:1},
      {type:'sale',date,ref:'SO',party:'Client',product:'item',location:'MAIN',item:'F',qty:1,price,invoiceRateRef:'FX',
        center:'MAIN',centerAllocation:allocation},
      {date:'2026-01-04',ref:'CN',invoice:'SO',note:'تصحيح',...correction},
    ];
    const data={events,start:date,mode:'live',barns:[],locations:[{code:'MAIN'}],
      items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}]};
    const state={...data,...compute(data,'2026-01')};
    const bill=state.invoices.find(entry=>entry.ref==='SO');
    assert.equal(bill.foreign.total,expected[0]+expected[1]);
    assert.equal(bill.foreign.balance,0);
    for (const [i,center] of ['A','B'].entries()) {
      const gl=report(state,{center,account:'405',glCurrency:currency});
      assert.equal(gl.error,'');
      assert.equal(gl.total.credit,expected[i]);
      assert.equal(gl.total.debit,expected[i]);
      assert.equal(gl.total.closing,0);
    }
  }
});
