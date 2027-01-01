import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { checkDimensionPostings, snapshotDimensionOffsets } from '../lib/dimension-postings.mjs';
import { captureLedger } from '../lib/cancelled-ledger.mjs';
import { ledgerSource } from '../app/accounts/_components/reports/gl-source.js';
import { journalRows } from '../app/accounts/_components/journals/register.js';
import { dimensionEntries } from '../public/accounting-dimensions.js';
import { splitEntry } from '../public/center-allocation.js';

const date='2025-01-01';
const farm=(...professional)=>({events:[],mode:'live',start:date,professional,baseCurrency:'KWD',
  items:[{code:'F',group:'feed',name:'Feed',unit:'kg'}],locations:[{code:'M'}],barns:[],customAccounts:[]});
const rule=(code,settings={})=>({kind:'custom-dimension',code,name:code,
  options:[{code:'A',name:'First'},{code:'B',name:'Second'}],...settings});
const journal=(debit,credit)=>({type:'journal',date,ref:'J',note:'Test',lines:[
  {account:'111',debit:'1.001',dimensions:debit},{account:'406',credit:'1.001',dimensions:credit}]});
function post(data,event) {
  const normalized=normalizeEvent(event,'KWD');
  snapshotDimensionOffsets(normalized,data);
  data.events.push(normalized);
  return normalized;
}
const calculate=data=>compute(data,'2025-01');
const check=(data,refs=['J'])=>checkDimensionPostings(data,calculate(data),new Set(refs));
const net=lines=>lines.reduce((sum,l)=>sum+l.debit-l.credit,0);

test('الإلزام حسب نوع الحساب يشمل أسطر القيد الفعلية ويقبل القيمة الموروثة ولا يغيّر الماضي',()=>{
  const data=farm(rule('Sheet',{mandatoryForBS:true}),rule('Result',{mandatoryForPL:true}));
  post(data,journal({Sheet:'A'},{Result:'A'}));
  check(data);
  const entry=data.events[0];
  delete entry.lines[1].dimensions;
  assert.throws(()=>check(data),/Result.*406/);
  entry.dimensions={Result:'B'};
  check(data);
  delete entry.lines[0].dimensions;
  assert.throws(()=>check(data),/Sheet.*111/);
  check(data,[]);
  data.professional[0].disabled=true;
  check(data);
  data.professional[0].disabled=false;
  post(data,{type:'reverse_journal',ref:'R',journalRef:'J',date,note:'Reverse'});
  check(data,['R']);
});

test('الإلزام يفحص حسابات الفاتورة المتولدة ويترك البند المتوازن دون تعديل',()=>{
  const data=farm(rule('Unit',{mandatoryForPL:true,autoBalance:true,offsettingAccount:'213'}));
  const item={item:'F',location:'M',qty:1,price:'1.111'};
  const doc=post(data,{type:'purchase',date,ref:'PO',party:'Supplier',
    lines:[{...item,dimensions:{Unit:'A'}},item]});
  check(data,['PO']); // Inventory and payables are both balance sheet accounts.
  data.professional[0].mandatoryForBS=true;
  assert.throws(()=>check(data,['PO']),/Unit.*(121|211)/);
  doc.dimensions={Unit:'B'};
  check(data,['PO']);
  assert.equal(doc.postedDimensionOffsets,undefined);
  assert(calculate(data).journal.every(j=>j.lines.length===2 && !net(j.lines)));
});

test('يثبت التوازن التلقائي بالحساب الأصلي عند العكس والإلغاء ويستبعد بيانات الطرف والعملات الأجنبية',()=>{
  const data=farm(rule('Unit',{autoBalance:true,offsettingAccount:'213'}));
  const event=post(data,{...journal(undefined,{Unit:'B'}),dimensions:{Unit:'A'}});
  assert.deepEqual(event.postedDimensionOffsets,[{code:'Unit',account:'213'}]);
  const before=calculate(data), [entry]=before.journal;
  assert.equal(entry.lines.length,4);
  assert.equal(before.balances['213'],0);
  assert.equal(before.report.income,1001);
  assert.equal(before.records.find(r=>r.ref==='J').value,1001);
  const [voucher]=journalRows({state:{...data,...before},tr:String});
  assert.equal(voucher.lines.length,2);
  assert.equal(voucher.debit,1001);
  assert.equal(voucher.credit,1001);
  const captured=captureLedger(before,[event]).get('J');
  assert.deepEqual(captured.entries[0].lines,entry.lines);
  const header={...event,party:'One',lines:event.lines.map(line=>({...line,currency:'EUR',fxRate:'4'}))};
  const source=ledgerSource({...data,...before,journalEntries:[header]});
  const offset=source(entry,entry.lines[2],2);
  assert.equal(offset.party,'');
  assert.equal(offset.againstVoucher,'');
  assert.equal(offset.transactionCurrency,'KWD');
  assert.match(offset.remarks,/Unit/);
  data.professional[0].offsettingAccount='113';
  data.professional[0].disabled=true;
  post(data,{type:'reverse_journal',date,ref:'R',journalRef:'J',note:'Reverse'});
  const after=calculate(data);
  assert.deepEqual(after.journal[0],entry);
  assert.deepEqual(after.journal[1].lines,
    entry.lines.map(({debit,credit,...line})=>({...line,debit:credit,credit:debit})));
  assert.equal(after.report.result,0);
  assert.equal(after.balances['213'],0);
});

test('يوزّع كسور الألف بين حسابات الأبعاد المتغيّرة ويحفظ توازن كل قيمة ومركز ودفتر',()=>{
  const data=farm(rule('Unit',{autoBalance:true,offsettingAccount:'113'}),
    rule('Channel',{autoBalance:true,offsettingAccount:'213'}),
    rule('Constant',{autoBalance:true,offsettingAccount:'113'}));
  post(data,{type:'finance_book',date,ref:'Extra',name:'Extra'});
  post(data,{type:'cost_center',date,ref:'North',name:'North'});
  const event=post(data,{type:'journal',date,ref:'J',note:'Test',dimensions:{Constant:'A'},lines:[
    {account:'111',debit:'1.003',dimensions:{Unit:'A',Channel:'B'},center:'North',book:'Extra'},
    {account:'406',credit:'0.001',dimensions:{Unit:'A',Channel:'A'}},
    {account:'406',credit:'1.002',dimensions:{Unit:'B',Channel:'B'}},
  ]});
  assert.equal(event.postedDimensionOffsets.length,2);
  const state=calculate(data), [entry]=state.journal;
  assert.equal(state.balances['113'],0);
  assert.equal(state.balances['213'],0);
  assert(entry.lines.every(l=>l.debit || l.credit));
  const parts=dimensionEntries(entry);
  for (const code of ['Unit','Channel']) for (const value of ['A','B'])
    assert.equal(net(parts.filter(p=>p.dimensions[code]===value).flatMap(p=>p.lines)),0);
  assert.equal(net(splitEntry(entry).filter(p=>p.book==='Extra' && p.center==='North').flatMap(p=>p.lines)),0);
  assert.deepEqual(entry.lines.filter(l=>l.offsetDimension).map(l=>l.debit || l.credit),[502,501,1,501,501]);
});

test('يتجاهل التوازن القيم المتطابقة والمعطلة ويرفض حسابًا نقديًا أو حساب نتائج في اللقطة',()=>{
  for (const account of ['111','406','301','120','121']) {
    const data=farm(rule('Unit',{autoBalance:true,offsettingAccount:account}));
    post(data,journal({Unit:'A'},{Unit:'B'}));
    assert.throws(()=>calculate(data),/تعريف غير صالح/);
  }
  const data=farm(rule('Unit',{autoBalance:true,offsettingAccount:'213'}));
  assert(!post(data,journal({Unit:'A'},{Unit:'A'})).postedDimensionOffsets);
  data.professional[0].disabled=true;
  assert(!post(data,{...journal({Unit:'A'},{Unit:'B'}),ref:'K'}).postedDimensionOffsets);
  data.professional[0].disabled=false;
  assert(calculate(data).journal.every(entry=>entry.lines.length===2));
});
