import test from 'node:test';
import assert from 'node:assert/strict';
import { stockTrace } from '../public/stock-trace.js';
import { suggestTracking } from '../public/stock-tracking-suggest.js';
import { eventTracking } from '../lib/stock-tracking.mjs';
import { stockSetupRecord } from '../lib/stock-setup.mjs';

const product={code:'F01',hasBatchNo:true,hasSerialNo:true};
const setup={product,location:'MAIN',day:'2025-01-12',type:'sale',method:'FIFO',qty:3000};
const records=[],moves=[];
for (const [batch,date,expiry,serials] of [
  ['OLD','2025-01-01','2025-01-11',['X']],
  ['A','2025-01-02','2025-05-01',['A1','A2']],
  ['B','2025-01-03','2025-01-12',['B1','B2']],
  ['C','2025-01-04','',['C1','C2']],
]) {
  const line={item:'F01',date,ref:batch,qty:serials.length*1000};
  records.push({kind:'stock-batch',item:'F01',code:batch,manufactured:date,expiry},
    {kind:'stock-bundle',code:'S-'+batch,...line,batch,serials});
  moves.push({...line,type:'purchase',location:'MAIN'});
}
const trace=stockTrace(records,moves);
const select=changes=>suggestTracking(trace,{...setup,...changes});
const codes=changes=>select(changes).rows.flatMap(r=>r.serials);

test('لا تُقترح الدفعات المنتهية للصرف ولا أرقام المخزون السابق للاستلام',()=>{
  assert.deepEqual(codes({type:'stock_issue',qty:1000}),['A1']);
  assert.equal(select({type:'stock_receipt'}).error,'input');
  for (const type of ['stock_issue','stock_receipt']) {
    const row={item:'F01',batch:'A',qty:'1',serials:'A1'};
    assert.deepEqual(eventTracking({type,tracking:[row]}),[[row]]);
  }
  const expired={kind:'stock-bundle',batch:'OLD',ref:'OUT',code:'EX',item:'F01',
    date:setup.day,qty:1000,serials:['X']};
  const movement={ref:'OUT',item:'F01',date:setup.day,qty:-1000,location:'MAIN',type:'stock_issue'};
  assert.equal(stockTrace([...records,expired],[...moves,movement]).reason,'expired');
});

test('قوالب التحويل تسمح بالمستودع نفسه دون توسيع صلاحيات إعداد أنواع المخزون',()=>{
  const data={professional:[],locations:[{code:'MAIN'}]};
  const entry=(purpose,role='owner')=>stockSetupRecord({kind:'stock-entry-type',code:'TEST',
    values:{name:'قالب',location:'MAIN',to:'MAIN',purpose}},data,undefined,null,{role});
  assert.throws(()=>entry('transfer'));
  for (const purpose of ['stock_issue','stock_receipt','repack','disassemble']) {
    assert.throws(()=>entry(purpose,'warehouse'));
    assert.equal(entry(purpose).to,purpose.startsWith('stock_')?'':'MAIN');
    assert.equal(entry(purpose,'accountant').purpose,purpose);
  }
});

test('اقتراح الأرقام من الدفعات بالوارد أولًا والوارد أخيرًا والأقرب انتهاءً',()=>{
  assert.deepEqual(codes(),['A1','A2','B1']);
  assert.deepEqual(codes({method:'LIFO'}),['C1','C2','B1']);
  assert.deepEqual(codes({method:'FEFO'}),['B1','B2','A1']);
  assert.deepEqual(codes({method:'FEFO',type:'transfer',qty:1000}),['X']);
  assert.deepEqual(codes({type:'adjust',qty:5000}),['X','A1']);
  assert.equal(select({location:'OTHER'}).error,'shortage');
  assert.equal(select({type:'consume',qty:7000}).missing,1000);
  assert.equal(select({qty:2500}).error,'input');
  assert.equal(select({limit:1}).error,'limit');
});

test('تظل التخصيصات اليدوية محفوظة ولا يُقترح رقم استُخدم في سطر آخر',()=>{
  const current=[{batch:'A',qty:'1',serials:'A1'}],others=[{batch:'B',qty:'1',serials:'B1'}];
  assert.deepEqual(codes({current,others}),['A2','B2']);
  assert.equal(select({current,others:current.map(r=>({...r}))}).error,'manual');
  assert.equal(select({current,qty:1000}).error,'complete');
  assert.equal(select({current:[{batch:'A',qty:'1',serials:'B1'}]}).error,'manual');
  assert.equal(select({current:[{batch:'A',serials:'A1'}]}).error,'manual');
  assert.equal(trace.batches.get('A').bins.get('MAIN'),2000);
  assert.equal(trace.serials.size,7);
});

test('تتقيد الدفعات الكسرية بالمستودع المصدر بعد النقل وبحدود البطاقة',()=>{
  const day='2025-01-04',item='FEED';
  const records=[{kind:'stock-batch',code:'LOT',item,manufactured:day}];
  const moves=[{item,date:day,ref:'P',qty:3250,type:'purchase',location:'MAIN'},
    {item,date:day,ref:'T',qty:1500,type:'transfer',location:'MAIN',to:'SILO'}];
  for (const m of moves) records.push({...m,kind:'stock-bundle',code:m.ref,batch:'LOT',serials:[]});
  const trace=stockTrace(records,moves);
  const options={...setup,product:{code:item,hasBatchNo:true},qty:1500,others:[{batch:'LOT',qty:'0.25'}]};
  assert.equal(suggestTracking(trace,options).rows[0].qty,'1.5');
  assert.equal(suggestTracking(trace,{...options,location:'SILO'}).missing,250);
  assert.equal(suggestTracking(trace,{...options,product:{...options.product,wholeUnit:true}}).error,'input');
});

test('الأرقام بلا دفعات تتوزع تلقائيًا عند تجاوز 500 رقم للسطر',()=>{
  const serials=new Map(Array.from({length:501},(_,i)=>['N'+i,{item:'S',code:'N'+i,batch:'',location:'MAIN',first:setup.day}]));
  const result=suggestTracking({serials,batches:new Map(),history:[]},{...setup,product:{code:'S',hasSerialNo:true},qty:501000});
  assert.deepEqual(result.rows.map(r=>r.serials.length),[500,1]);
});
