import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { prepareProfessionalEvent, snapshotProfessional } from '../lib/professional-accounting.mjs';
import { splitEntry } from '../public/center-allocation.js';
import { dimensionEntries } from '../public/accounting-dimensions.js';
import { exportAccountingReport } from '../app/accounts/_components/reports/financial.js';
import { bookView } from '../app/accounts/_components/ledger/books.js';
import { render as templateView } from '../app/accounts/_components/ledger/templates.js';
import { accountingPayload } from '../app/accounts/_api/ledger.js';
import { isolate } from './fixtures/isolate.mjs';

const date = '2025-01-01', month = '2025-01';
const project = {kind:'custom-dimension', code:'WORK_1', name:'المشروع', required:true,
  options:[{code:'A',name:'ألف'},{code:'B',name:'باء'}]};
const branch = {kind:'custom-dimension', code:'BR', name:'الفرع', defaultRef:'N',
  options:[{code:'N',name:'الشمال'},{code:'S',name:'الجنوب'}]};
const centers = ['A1','B1','C1','D1'].map(ref => ({type:'cost_center',date,ref,name:ref}));
const books = ['MAIN1','EXTRA'].map(ref => ({type:'finance_book',date,ref,name:'دفتر '+ref}));
const bookRule = {kind:'dimension',code:'book',name:'الدفتر',defaultRef:'MAIN1',required:true};
const farm = () => ({events:[...centers],professional:[project,branch],baseCurrency:'KWD',mode:'live',
  start:date,items:[{code:'F01',group:'feed',name:'علف',unit:'kg'}],locations:[{code:'MAIN'}],barns:[]});
const purchase = {type:'purchase',ref:'PO',date,party:'المورد',center:'A1',dimensions:{WORK_1:'A'},lines:[
  {item:'F01',qty:2,price:'5.501',location:'MAIN'},
  {item:'F01',qty:2,price:'6.507',location:'MAIN',center:'B1',dimensions:{WORK_1:'B'}},
]};
const journal = {type:'journal',ref:'JV',note:'تحليل',date,lines:[
  {account:'111', debit:'4.002', dimensions:{WORK_1:'A'}},
  {account:'406', credit:'3.001', dimensions:{WORK_1:'A'}},
  {account:'406', credit:'1.001', dimensions:{WORK_1:'B',BR:'S'},center:'B1'},
]};
function submit(data,raw) {
  const {event,defaulted} = prepareProfessionalEvent(raw,data);
  const posted = normalizeEvent(event,data.baseCurrency);
  snapshotProfessional(posted,data,defaulted);
  data.events.push(posted);
  return posted;
}
const calculate = data => ({...data,...compute(data,month)});
const context = (state,params) => ({state,month,params:new URLSearchParams(params),tr:String,csv:(_,heads,rows)=>({heads,rows})});

test('يحل دفتر البند محل دفتر الفاتورة وينتقل إلى تكلفة المبيعات والمرتجع والإشعار', () => {
  const data = farm();
  data.events.push(...books);
  data.professional.push(bookRule);
  const lines = purchase.lines.map((row,i)=>i ? {...row,book:'EXTRA'} : row);
  const bill = submit(data,{...purchase,lines});
  assert.equal(bill.book,'MAIN1');
  assert.equal(bill.lines[0].book,undefined);
  assert.equal(bill.lines[1].book,'EXTRA');
  submit(data,{...purchase,ref:'SO',type:'sale',lines:lines.map(row=>({...row,price:10}))});
  const change = {date:'2025-01-02',note:'تعديل',lineNo:2};
  submit(data,{...change,ref:'CN',type:'credit_note',invoice:'SO',amount:'1.001'});
  submit(data,{...change,ref:'DN',type:'debit_note',invoice:'PO',amount:'2.003'});
  submit(data,{...change,ref:'RT',type:'return_item',invoice:'SO',qty:1});
  const state = calculate(data);
  const ledgerBooks = ref => state.journal.filter(j=>j.ref===ref).map(j=>j.book);
  assert.deepEqual(ledgerBooks('PO'),['MAIN1','EXTRA']);
  assert.deepEqual(ledgerBooks('SO'),['MAIN1','MAIN1','EXTRA','EXTRA']);
  for (const ref of ['CN','DN','RT']) assert.deepEqual([...new Set(ledgerBooks(ref))],['EXTRA']);
  const filters = {book:'EXTRA','dimension-WORK_1':'B',center:'B1'};
  const {heads,rows} = exportAccountingReport('general-ledger',context(state,filters));
  assert.deepEqual(new Set(rows.slice(0,-1).map(row=>row[heads.indexOf('الدفتر')])),new Set(['EXTRA']));
  assert.equal(rows.at(-1)[5],rows.at(-1)[6]);
  const none = exportAccountingReport('general-ledger',context(state,{...filters,book:'MAIN1'}));
  assert.deepEqual(none.rows.at(-1).slice(5,7),[0,0]);
});

test('يقبل القيد والقالب دفترًا مختلفًا للحساب نفسه وتعرض التقارير حركة كل دفتر بما فيها العكس', () => {
  const data = {...farm(),professional:[{...bookRule,defaultRef:''}]};
  data.events.push(...books);
  const lines = [
    {account:'111',book:'MAIN1',debit:'3.001'},
    {account:'406',book:'MAIN1',credit:'3.001'},
    {account:'111',book:'EXTRA',debit:'1.001'},
    {account:'406',book:'EXTRA',credit:'1.001'},
  ];
  const template = submit(data,{type:'journal_template',ref:'TMP',name:'نموذج',date,lines});
  submit(data,{...journal,journalTemplate:template.ref,lines:template.lines});
  const before = calculate(data);
  const {rows} = templateView({...context(before,{}),view:'finance-books',periodRows:entries=>entries},true);
  assert.deepEqual(rows.map(r=>r.at(-1)),[3.001,1.001]);
  submit(data,{type:'reverse_journal',date:'2025-01-02',ref:'RV',journalRef:'JV',note:'عكس'});
  const state = calculate(data);
  const ctx = context(state,{book:'EXTRA'});
  const csv = bookView({...ctx,view:'journal-entry'},true);
  assert.deepEqual(csv.rows.map(r=>r.slice(3,7)),[
    [0,1.001,'EXTRA','111'],[1.001,0,'EXTRA','406'],[1.001,0,'EXTRA','111'],[0,1.001,'EXTRA','406'],
  ]);
  assert.deepEqual(csv.rows.map(r=>r[csv.heads.indexOf('رقم البند')]),[3,'',3,'']);
  assert.deepEqual(exportAccountingReport('trial-balance',ctx).rows.at(-1).slice(3,5),[2.002,2.002]);
  assert.deepEqual(exportAccountingReport('general-ledger',ctx).rows.at(-1).slice(5,7),[2.002,2.002]);
  const [, {event}] = accountingPayload({id:'acc-journal',dataset:{value:'template'},
    querySelectorAll:()=>[{dataset:{line:'1'}},{dataset:{line:'4'}}]},
    {account1:'111',account4:'406',debit1:'3.001',credit4:'3.001','row-1-book':'MAIN1','row-4-book':'EXTRA'});
  assert.deepEqual(event.lines.map(l=>l.book),['MAIN1','EXTRA']);
});

test('يرفض الدفتر الإلزامي الناقص والمرجع الخطأ أو اللاحق وتكرار الحساب غير النقدي في الدفتر الفعلي ذاته', () => {
  const sample = () => ({...farm(),professional:[{...bookRule,defaultRef:''}],
    events:[...centers,books[0],{...books[1],date:'2025-01-03'}]});
  const lines = [{account:'111',debit:2,book:'MAIN1'},{account:'406',credit:1,book:'MAIN1'},{account:'406',credit:1}];
  assert.throws(()=>submit(sample(),{...journal,lines}),/البعد المحاسبي/);
  const repeated = sample();
  submit(repeated,{...journal,lines,book:'MAIN1'});
  assert.throws(()=>calculate(repeated),/تكرار الحساب/);
  for (const book of ['UNKNOWN','EXTRA','A1']) {
    const data = sample();
    submit(data,{...purchase,dimensions:undefined,lines:[{...purchase.lines[0],book}]});
    assert.throws(()=>calculate(data),/التعريف غير متاح/);
  }
});

test('تنتقل أبعاد بند الفاتورة إلى المبيعات وتكلفتها والإشعار والمرتجع المحدد', () => {
  const data = farm();
  submit(data,purchase);
  submit(data,{...purchase,type:'sale',ref:'SO',lines:purchase.lines.map(l=>({...l,price:10}))});
  const note = {date:'2025-01-02',invoice:'SO',note:'تصحيح',lineNo:2};
  submit(data,{...note,type:'credit_note',ref:'CN',amount:'1.001'});
  submit(data,{...note,type:'return_item',ref:'RET',qty:1});
  const state = calculate(data);
  const entries = ref => state.journal.filter(j=>j.ref===ref);
  assert.deepEqual(entries('PO').map(j=>j.center),['A1','B1']);
  assert.deepEqual(entries('SO').map(j=>j.dimensions.WORK_1),['A','A','B','B']);
  for (const ref of ['RET','CN']) {
    assert(entries(ref).length);
    for (const j of entries(ref)) {
      assert.deepEqual(j.dimensions,{BR:'N',WORK_1:'B'});
      assert.equal(j.center,'B1');
    }
  }
  const ledger = exportAccountingReport('general-ledger',context(state,{'dimension-WORK_1':'B',center:'B1'}));
  const totals = ledger.rows.at(-1);
  assert.equal(totals[5], totals[6]);
  assert(ledger.rows.slice(0,-1).every(row=>row.at(-2)==='B' && row.at(-1)==='N'));
  assert.equal(state.invoices.find(b=>b.ref==='PO').total,24016);
});

test('يفصل دفتر الأستاذ بين أسطر الحساب الواحد ويعكس اختياراتها ويحترم التوزيع المجمد', () => {
  const data = farm();
  data.professional.push({kind:'allocation',source:'B1',from:date,targets:[{center:'C1',bps:5000},{center:'D1',bps:5000}]});
  submit(data,journal);
  data.professional.pop();
  submit(data,{type:'reverse_journal',journalRef:'JV',ref:'RV',date:'2025-01-02',note:'عكس'});
  const state = calculate(data);
  for (const ref of ['JV','RV']) {
    const entry = state.journal.find(j=>j.ref===ref);
    assert.equal(entry.lines.length,3);
    assert.deepEqual(dimensionEntries(entry).map(j=>j.dimensions.WORK_1),['A','B']);
    const rows = splitEntry(entry).filter(j=>j.dimensions.WORK_1==='B');
    assert.deepEqual(rows.map(j=>j.center),['C1','D1']);
    assert.deepEqual(rows.map(j=>j.lines[0][ref==='JV'?'credit':'debit']),[501,500]);
  }
  const ctx = context(state,{'dimension-WORK_1':'B','dimension-BR':'S'});
  const rows = bookView({...ctx,view:'journal-entry'},true).rows;
  assert.deepEqual(rows.map(r=>r.slice(3)),[[1.001,0,'B','S','406'],[0,1.001,'B','S','406']]);
  assert.deepEqual(exportAccountingReport('general-ledger',ctx).rows.at(-1).slice(5,7),[1.001,1.001]);
  assert.deepEqual(exportAccountingReport('trial-balance',context(state,{center:'C1'})).rows.at(-1).slice(3,5),[0.501,0.501]);
});

test('تُرفض الأبعاد غير المعروفة أو الناقصة وتكرار الحساب لنفس القيم الفعلية', () => {
  for (const dimensions of [{}, {WORK_1:'X'}, {OTHER:'A'}, [], 'B', null]) {
    const lines = journal.lines.map((l,i)=>i===2 ? {...l,dimensions} : l);
    assert.throws(()=>submit(farm(),{...journal,lines}));
  }
  const duplicate = journal.lines.map((l,i)=>i===2 ? {...l,center:'',dimensions:{WORK_1:'A'}} : l);
  const repeated = farm();
  submit(repeated,{...journal,lines:duplicate});
  assert.throws(()=>calculate(repeated), /تكرار الحساب/);
  assert.throws(()=>submit({...farm(),professional:[]},{...purchase,dimensions:undefined}));
  const form = {id:'acc-journal',dataset:{value:''},querySelectorAll:()=>[{dataset:{line:'1'}},{dataset:{line:'4'}}]};
  const [, {event}] = accountingPayload(form,{account1:'111',account4:'406',debit1:'3.001',credit4:'3.001',
    'row-1-dimension-WORK_1':'A','row-4-center':'B1','row-4-dimension-WORK_1':'B','row-4-dimension-BR':''});
  assert.equal(event.dimensions,undefined);
  assert.equal(event.lines[1].center,'B1');
  assert.deepEqual(event.lines.map(l=>l.dimensions),[{WORK_1:'A'},{WORK_1:'B'}]);
});

test('تحتفظ إعادة الإرسال بأبعاد كل سطر ولا تعرضها للمستودع', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status = 200) {
    const response = await handle(new Request(origin+'/api/'+path, {
      method:body ? 'POST' : 'GET', body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},
    }));
    const value = await response.json();
    assert.equal(response.status,status,path+' '+(value.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? value;
  }
  const tenant = 'byline', password = 'Temporary-owner-123';
  const owner = await api('','register',{tenant,username:'owner',password,name:'مالك',farmName:'بياض',email:'byline@example.test'},201);
  await api(owner,'settings',{name:'بياض',start:date});
  await api(owner,'accounting/professional',{kind:'company',code:'company',version:0,values:{name:'بياض',abbr:'HQ',currency:'KWD'}});
  const save = ({kind,code,...values},version=0) => api(owner,'accounting/professional',{kind,code,version,values});
  await save(project);
  await save(branch);
  for (const event of [...centers,...books]) await api(owner,'event',{event},201);
  await save(bookRule);
  await save({kind:'allocation',code:'ALLOC',name:'توزيع',from:date,source:'B1',targets:[{center:'C1',percent:30},{center:'D1',percent:70}]});
  const invoice = {...purchase,lines:purchase.lines.map((row,i)=>i ? {...row,book:'EXTRA'} : row)};
  for (const event of [invoice,journal]) await api(owner,'event',{event},201);
  await save({...branch,defaultRef:'S'},1);
  await save({...bookRule,defaultRef:'EXTRA'},1);
  for (const event of [invoice,journal]) assert((await api(owner,'event',{event},201)).alreadySaved);
  const posted = (await api(owner,'state?month='+month)).events.find(e=>e.ref===invoice.ref);
  assert.equal(posted.book,'MAIN1');
  assert.equal(posted.lines[1].book,'EXTRA');
  await api(owner,'event',{event:purchase},400);
  await api(owner,'users',{username:'store',role:'warehouse',name:'المستودع',password},201);
  const worker = await api('','login',{tenant,username:'store',password});
  const state = await api(worker,'state?month='+month);
  const visible = state.events.find(e=>e.ref===purchase.ref);
  assert(!Object.hasOwn(visible,'book'));
  const [line] = visible.lines.slice(-1);
  for (const key of ['center','book','centerAllocation','dimensions','price','taxRate']) assert(!Object.hasOwn(line,key));
  const simple = {date,ref:'STORE',party:purchase.party,dimensions:purchase.dimensions,...purchase.lines[0]};
  await api(worker,'event',{event:{...simple,type:'purchase',book:'MAIN1'}},403);
  await api(worker,'purchases',{...simple,book:'MAIN1'},403);
  await api(worker,'purchases',{...simple,lines:[{...purchase.lines[0],book:'MAIN1'}]},403);
  await api(worker,'event',{event:{...invoice,ref:'BAD'}},403);
  await api(worker,'purchases',simple,201);
  const storeEntry = (await api(owner,'state?month='+month)).events.find(e=>e.ref===simple.ref);
  assert.equal(storeEntry.book,'EXTRA');
  await api(owner,'event',{event:{...purchase,lines:purchase.lines.toReversed()}},400);
});
