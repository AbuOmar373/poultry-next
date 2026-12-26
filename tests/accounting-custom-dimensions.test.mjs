import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { prepareProfessionalEvent, professionalRecord } from '../lib/professional-accounting.mjs';
import { dimensionTypes, collectDimensions } from '../public/accounting-dimensions.js';
import { farmRoute } from '../public/farm-routes.js';
import { setupFields } from '../app/accounts/_components/ledger/templates.js';
import { payload as dimensionPayload } from '../app/accounts/_components/ledger/professional-setup.js';
import { payload as invoicePayload } from '../app/accounts/_components/invoices/lines.js';
import { accountingPayload } from '../app/accounts/_api/ledger.js';
import { exportAccountingReport } from '../app/accounts/_components/reports/financial.js';
import { bookView } from '../app/accounts/_components/ledger/books.js';
import { createRecordDialogs } from '../app/audit/_components/record-dialogs.js';
import { isolate } from './fixtures/isolate.mjs';

const date = '2025-01-01';
const month = date.slice(0, 7);
const kind = 'custom-dimension';
const project = {name:'المشروع', options:[{ code:'A', name:'ألف' }, { code:'B', name:'باء' }]};
const branch = {name:'الفرع', options:[{ code:'N', name:'شمال' }, { code:'S', name:'جنوب' }], defaultRef:'N'};
const entry = (ref, debit, dimensions) => ({date,type:'journal',ref,note:'Test',dimensions,
  lines:[{account:'111', debit}, {account:'406', credit:debit}]});
const rule = (code, values, professional = []) => professionalRecord({
  kind,code,values,version:professional.find(r => r.code === code)?.version ?? 0,
},{professional}).record;

test('تمنع الأبعاد المخصصة التكرار وتغيير الرموز وتحدد القيم المتاحة لكل مستند', () => {
  const p = rule('P', {...project,required:true});
  const b = rule('B', branch);
  const professional = [p,b];
  const prepare = raw => prepareProfessionalEvent(raw,{professional,events:[]}).event;
  for (const code of ['__proto__','constructor','book','center','bad/key'])
    assert.throws(() => rule(code,project));
  assert.throws(() => rule('P2',project,professional));
  assert.throws(() => rule('P',{...project,options:[project.options[0]]},professional));
  assert.throws(() => rule('P',{...project,options:[...project.options, {code:'a', name:'جيم'}]}));
  assert.throws(() => rule('P',{...project,options:[]}));
  assert.throws(() => rule('P',{...project,defaultRef:'A',options:[{...project.options[0],disabled:true}]}));
  for (const dimensions of [null, [], {}, {P:1}, {P:'A',other:'A'}, {P:'X'}, {P:{}}, JSON.parse('{"__proto__":"A"}')])
    assert.throws(() => prepare(entry('BAD',1,dimensions)));
  assert.throws(() => prepare({type:'capital',date,dimensions:{P:'A'}}));
  assert.throws(() => prepareProfessionalEvent(entry('BAD',1,{P:'A'}),{professional:[], events:[]}));
  for (const type of dimensionTypes) {
    assert.throws(() => prepare({type,date}));
    assert.deepEqual(prepare({type,date,dimensions:{P:'A'}}).dimensions, {P:'A',B:'N'});
    const fields = setupFields(type,{state:{professional},tr:String,sf:(...args)=>args});
    assert.deepEqual(fields.map(([name,,,preset,required])=>[name,preset,required]),
      [['dimension-P','',true],['dimension-B','N',false]]);
  }
  p.options[0].disabled = true;
  assert.throws(() => prepare(entry('BAD',1,{P:'A'})));
  p.disabled = true;
  assert.throws(() => prepare(entry('BAD',1,{P:'B'})));
  assert.deepEqual(prepare(entry('OK',1)).dimensions,{B:'N'});
});

test('تحفظ النماذج القيم المحددة فقط وتفصل إعدادات البعد عن بيانات المستند', () => {
  const raw = { code:'P',name:'المشروع',required:'yes',disabled:'no',defaultRef:'A',
    optionCode1:'A',optionName1:'ألف',optionCode2:'B',optionName2:'باء',optionStatus2:'disabled',
    optionCode3:'',optionName3:'' };
  const [path,definition] = dimensionPayload({id:'acc-pconfig-custom-dimension',dataset:{version:'0'}},raw);
  assert.equal(path,'accounting/professional');
  const rule = professionalRecord(definition,{professional:[]}).record;
  assert.equal(rule.options.length,2);
  assert.equal(rule.options[1].disabled,true);
  assert.equal(rule.defaultRef,'A');
  const values = {date,ref:'J','dimension-P':'A','dimension-B':''};
  assert.deepEqual(collectDimensions(values),{ dimensions:{P:'A'} });
  const form = {dataset:{value:'',type:'purchase'},querySelectorAll:()=>[]};
  for (const id of ['acc-transfer','acc-journal','acc-lines-purchase','acc-lines-sale']) {
    const payload = id.startsWith('acc-lines') ? invoicePayload : accountingPayload;
    const [, {event}] = payload({...form,id},values);
    assert.deepEqual(event.dimensions,{P:'A'});
    assert.equal(event['dimension-P'],undefined);
  }
});

test('تنتقل الأبعاد إلى عكس القيد وتُرشح مجتمعة في اليومية والأستاذ والتقارير والتصدير', () => {
  const professional = [rule('P',project),rule('B',branch)];
  const events = [entry('J1',10,{P:'A',B:'N'}), entry('J2',20,{P:'A',B:'S'}),
    entry('J3',30,{P:'B',B:'N'}), entry('J4',40,{P:'A',B:'N'}),
    {type:'reverse_journal',date:'2025-01-02',note:'Reverse',ref:'R4',journalRef:'J4'}];
  const data = {name:'Farm',mode:'demo',start:date,events,professional,customAccounts:[],items:[],barns:[],locations:[]};
  const state = {...data,...compute(data,month)};
  assert.deepEqual(state.journal.find(j => j.ref === 'R4').dimensions,{P:'A',B:'N'});
  assert.deepEqual(normalizeEvent(events[0]).dimensions, normalizeEvent({...events[0],dimensions:{B:'N',P:'A'}}).dimensions);
  professional[0].disabled = true;
  const filters = '?dimension-P=A&dimension-B=N';
  const {params} = farmRoute('/accounts/general-ledger' + filters);
  assert.equal(params.get('dimension-P'),'A');
  for (const url of ['/accounts/general-ledger?dimension-P=bad/value','/accounts/general-ledger?dimension-__proto__=bad',
    '/accounts/settings?dimension-P=A']) assert.equal(farmRoute(url).params.size,0);
  const ctx = {state,month,params,tr:String,csv:(_,heads,rows)=>({heads,rows})};
  const general = exportAccountingReport('general-ledger',ctx);
  assert.deepEqual(general.heads.slice(-2),['المشروع','الفرع']);
  assert.deepEqual(general.rows[0].slice(-2),['A','N']);
  assert.deepEqual(general.rows.at(-1).slice(5,7),[90,90]);
  const journals = bookView({...ctx,view:'journal-entry'},true).rows;
  assert.deepEqual([...new Set(journals.map(row=>row[1]))],['R4','J4','J1']);
  let details;
  createRecordDialogs({model:{state,TYPE:{}}, widgets:{table:String}, assets:{}, i18n:{tr:String},
    fields:{dialog:(_,__,html)=>{details=html;}},format:{E:String,F:String,M:String,SR:String}}).detailDialog('R4');
  assert.match(details,/المشروع<\/span><strong>ألف · A/);
  assert.match(details,/الفرع<\/span><strong>شمال · N/);
  assert.deepEqual(exportAccountingReport('trial-balance',ctx).rows.at(-1).slice(-2),[10,10]);
  for (const view of ['profit-and-loss','balance-sheet','cash-flow'])
    assert.equal(exportAccountingReport(view,ctx).rows.at(-1).at(-1),10,view);
});

test('يحفظ المخزن قيم الأبعاد الأصلية عند إعادة الإرسال ويكشف لأمين المستودع الاختيارات الضرورية فقط', async t => {
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  async function api(cookie, path, body, status = 200) {
    const response = await handle(new Request(origin + '/api/' + path, {
      method:body ? 'POST' : 'GET', body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const data = await response.json();
    assert.equal(response.status,status,path + ' ' + JSON.stringify(data).slice(0,220));
    return response.headers.get('set-cookie')?.split(';')[0] ?? data;
  }
  const password = 'Temporary-owner-123', tenant = 'dimensions';
  const owner = await api('', 'register',{tenant,farmName:tenant,username:'owner',name:'مالك',email:'test@example.test',password},201);
  await api(owner,'settings',{name:'بياض',start:date});
  await api(owner,'users',{username:'worker',role:'warehouse',name:'مستودع',password},201);
  const worker = await api('','login',{tenant,username:'worker',password});
  const save = (code, values, version = 0) => api(owner,'accounting/professional',{kind,code,values,version});
  const state = cookie => api(cookie,'state?month='+month);
  await save('P',{...project,required:true});
  await save('B',branch);
  const limited = await state(worker);
  assert.equal(limited.professional,undefined);
  assert.deepEqual(limited.purchaseDimensions.map(row=>row.code),['P']);
  const fields = setupFields('purchase',{state:limited,tr:String,sf:(...args)=>args});
  assert.deepEqual(fields.map(([name])=>name),['dimension-P']);
  const event = {date,type:'purchase',ref:'PO',qty:'2',price:'10',location:'MAIN',item:'F01',party:'مورد',dimensions:{P:'A'}};
  await api(worker,'event',{event:{...event,dimensions:{P:'A',B:'S'}}},403);
  await api(worker,'event',{event},201);
  await save('B',{...branch,defaultRef:'S'},1);
  assert.equal((await api(worker,'event',{event},201)).alreadySaved,true);
  await api(owner,'event',{event:{...event,dimensions:{P:'B'}}},400);
  await api(owner,'event',{event:{...event,ref:'PO2'}},201);
  const ledger = await state(owner);
  assert.deepEqual(ledger.events.find(e=>e.ref==='PO').dimensions,{P:'A',B:'N'});
  assert.deepEqual(ledger.journal.find(e=>e.ref==='PO2').dimensions,{P:'A',B:'S'});
  assert.equal((await state(worker)).events.find(e=>e.ref==='PO').dimensions,undefined);
  assert.deepEqual((await api(owner,'state?mode=demo')).professional,[]);
});
