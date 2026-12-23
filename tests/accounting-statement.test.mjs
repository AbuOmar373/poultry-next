import assert from 'node:assert/strict';
import test from 'node:test';
import { openStatement, previewStatement, statementPayload } from '../public/accounting-statement.js';
import { render } from '../public/accounting-fx.js';

const header = '\uFEFF"date","transactionRef","amount"\r\n';
const transaction = (ref, account, amount) => ({
  ref, date: '2026-06-05', desc: '', lines: [
    { account, debit: Math.max(amount, 0), credit: Math.max(-amount, 0) },
  ],
});
const state = {
  month: '2026-06', mode: 'live', closedThrough: '2026-05-31',
  events: [{ type: 'open_cash', ref: 'OPEN' }],
  chartOfAccounts: [{ code: '111', cash: true }, { code: '119', cash: true }],
  journal: [
    transaction('OPEN', '111', 1200),
    transaction('قبض "أ", 5', '111', 1010),
    transaction('PAY-2', '111', -10025),
    transaction('DEPOSIT-3', '119', 1010),
    transaction('CLEARED', '111', 210),
    { ...transaction('OLD', '111', 1), date: '2026-05-01' },
  ],
  clearances: [{ cashAccount: '111', transactionRef: 'CLEARED', date: '2026-06-07', ref: 'C-1' }],
};
const ctx = { state, tr: (key) => key, today: () => '2026-06-22' };
const read = (...rows) => previewStatement(header + rows.join('\r\n'), ctx, '111');

test('CSV matches exact bank references and signed integer halalas only on the selected account', () => {
  const rows = read(
    '2026-06-05,"قبض ""أ"", 5",10.1', '2026-06-06,PAY-2,-100.25',
    '2026-06-06,DEPOSIT-3,10.10', '2026-06-09,CLEARED,2.1', '2026-06-06,pay-2,-100.25',
  );
  assert.deepEqual(rows.filter((r) => !r.error).map((r) => [r.transactionRef, r.amount]),
    [['قبض "أ", 5', 1010], ['PAY-2', -10025]]);
  for (const amount of ['100.25', '-100.24', '-100.250', '-1e2', '=100', '0.00', 'NaN', ''])
    assert.ok(read('2026-06-06,PAY-2,' + amount)[0].error);
  assert.equal(read('2026-06-01,OLD,0.01')[0].amount, 1);
  assert.equal(read('2026-06-01,OLD,0.01')[0].error, '');
  assert.ok(read('2026-06-07,OPEN,12.00')[0].error);
});

test('All occurrences of duplicate references are excluded, as are invalid and out-of-period dates', () => {
  const duplicate = read('2026-06-06,PAY-2,-100.25', '2026-06-07,"PAY-2",-100.25');
  assert.ok(duplicate.every((row) => row.error));
  for (const date of ['2026-06-04', '2026-06-23', '2026-06-31', '2026-05-31', '2026-6-6', ''])
    assert.ok(read(date + ',PAY-2,-100.25')[0].error);
  assert.ok(read('2026-05-31,OLD,0.01')[0].error);
  const demo = { ...ctx, state: { ...state, mode: 'demo' } };
  const preview = (date) => previewStatement(header + date + ',PAY-2,-100.25', demo, '111')[0];
  assert.equal(preview('2026-06-30').error, '');
  assert.ok(preview('2026-07-01').error);
  assert.ok(preview('2026-06-31').error);
});

test('CSV rejects spreadsheet references, broken quoting, extra columns and oversized batches', () => {
  for (const ref of ['=SUM(A1)', '  +10', '-1', '@A1', '\tformula', 'bad"quote', '"bad', 'A,B'])
    assert.throws(() => read('2026-06-07,' + ref + ',1'));
  assert.throws(() => read());
  assert.throws(() => previewStatement('ref,date,amount\nR,2026-06-07,1', ctx, '111'));
  const rows = Array.from({ length: 101 }, (_, i) => '2026-06-07,REF-' + i + ',5.00');
  assert.throws(() => read(...rows));
  assert.equal(read(...rows.slice(1)).length, 100);
});

function wallets() {
  const date = '2026-06-05';
  const accounts = [
    {ref:'111',currency:'KWD',precision:3,fxName:'Kuwait',date},
    {ref:'JPY',currency:'JPY',precision:0,fxName:'Japan',date},
    {ref:'USD',currency:'USD',precision:2,fxName:'USA',date},
  ];
  const movements = [
    {ref:'DEPOSIT',type:'receive',fxAccount:'111',date,units:14789},
    {ref:'PAY-2',type:'pay',fxAccount:'111',date,units:-1234},
    {ref:'CLEARED',type:'fx_buy',fxAccount:'111',date,units:5000,clearance:{ref:'K',date}},
    {ref:'MARK',type:'fx_revalue',fxAccount:'111',date,units:0},
    {ref:'Y',type:'fx_sell',fxAccount:'JPY',date,units:-14000},
    {ref:'D',type:'receive',fxAccount:'USD',date,units:14780},
  ];
  const cheque = {ref:'CHEQUE',fxAccount:'111',paymentRef:'PAY-2',chequeNo:'909',payee:'Supplier',
    chequeDate:'2026-06-12',paymentNet:1234,paymentAmount:1300};
  return {...ctx,state:{...state,start:date,fx:{accounts,movements,rates:[]},banking:{cheques:[cheque]}}};
}

test('Wallet CSV uses transaction references, signed net units and cheque due dates without a bank connection', () => {
  const c = wallets();
  const preview = (line,ref='111') => previewStatement(header+line,c,'fx:'+ref)[0];
  assert.deepEqual(preview('2026-06-12,PAY-2,-1.234000'),{
    date:'2026-06-12',transactionRef:'PAY-2',amount:-1234,error:'',
  });
  assert.equal(preview('2026-06-05,DEPOSIT,+14.789').amount,14789);
  assert.equal(preview('2026-06-05,Y,-14.000','JPY').amount,-14);
  assert.equal(preview('2026-06-05,D,14.780','USD').amount,1478);
  assert.ok(preview('2026-06-05,Y,-14.001','JPY').error);
  assert.ok(preview('2026-06-05,D,14.781','USD').error);
  for (const line of [
    '2026-06-11,PAY-2,-1.234','2026-06-12,PAY-2,1.234','2026-06-12,PAY-2,-1.2341',
    '2026-06-12,PAY-2,-1.300','2026-06-12,CHEQUE,-1.234','2026-06-12,909,-1.234',
    '2026-06-07,CLEARED,5','2026-06-09,MARK,0','2026-06-12,PAY-2,-100.25',
    '2026-06-12,Y,-14','2026-06-04,DEPOSIT,14.789','2026-06-23,DEPOSIT,14.789',
  ]) assert.ok(preview(line).error,line);
  assert.ok(previewStatement(header+'2026-06-12,PAY-2,-1.234\n2026-06-15,PAY-2,-1.234',c,'fx:111')
    .every(row=>row.error));
  c.state.banking.cheques[0].clearance = {ref:'DONE',date:'2026-06-12'};
  assert.ok(preview('2026-06-12,PAY-2,-1.234').error);
  assert.equal(previewStatement(header+'2026-06-12,PAY-2,-100.25',c,'111')[0].amount,-10025);
});

test('Wallet import reviews the CSV locally and sends only checked rows with the currency snapshot', async t => {
  const previous = globalThis.document;
  t.after(()=>{ if (previous) globalThis.document=previous; else delete globalThis.document; });
  const boxes = [0,1].map(line=>({dataset:{line},checked:false}));
  const source = header+'2026-06-05,DEPOSIT,14.789\n2026-06-12,PAY-2,-1.234\n2026-06-12,MARK,1';
  const file = {files:[{size:source.length,text:async()=>source}]};
  const preview = {querySelectorAll:()=>boxes}, submit = {}, error = {};
  const elements = {'input[type=file]':file,'button[type=submit]':submit,'[data-preview]':preview,
    '.form-error':error,'[data-template]':{}};
  const form = {isConnected:true,querySelector:key=>elements[key]};
  globalThis.document = {getElementById:()=>form};
  let title;
  const c = {...wallets(),view:'currencies',E:String,M:String,F:(n,d)=>n.toFixed(d),refText:String,
    table:(_,rows)=>rows.flat().join(' '),btn:(_,action,value)=>action+'/'+value,link:String,
    panel:(_,sub,body)=>body,dialog:(_,subtitle)=>{title=subtitle;},newRef:()=> 'MATCH'};
  assert.match(render(c),/acc-statement\/fx:111/);
  openStatement(c,'fx:111');
  assert.match(title,/KWD/);
  await file.onchange();
  assert.equal(error.textContent,'');
  assert.match(preview.innerHTML,/-1\.234 KWD/);
  assert.equal((preview.innerHTML.match(/data-line=/g) ?? []).length,2);
  assert.ok(submit.disabled);
  assert.throws(()=>statementPayload(form));
  boxes[1].checked = true;
  preview.onchange();
  assert.equal(submit.disabled,false);
  assert.deepEqual(statementPayload(form),{fxAccount:'111',currency:'KWD',precision:3,
    entries:[{ref:'MATCH-1',date:'2026-06-12',transactionRef:'PAY-2',amount:-1234}]});
});
