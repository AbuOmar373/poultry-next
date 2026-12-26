import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, TYPES } from '../lib/engine.mjs';
import { applySetup, normalizeSetup, snapshotCompany } from '../lib/professional-setup.mjs';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { farmRoute } from '../public/farm-routes.js';
import { exportAccountingReport, periodStart } from '../app/accounts/_components/reports/financial.js';
import { invoicePrint } from '../app/accounts/_components/invoices/print.js';
import { setupFields, render as setupView } from '../app/accounts/_components/ledger/templates.js';
import { open, payload } from '../app/accounts/_components/ledger/professional-setup.js';

const farm = () => ({ events: [], professional: [], customAccounts: [], closedThrough: '' });
const record = (kind, code, values, data = farm()) => ({
  kind, code, version: 1, ...normalizeSetup({kind, code, values}, data),
});

test('السنة المالية القصيرة وغير الميلادية تقود فترات التقارير وتحترم التواريخ الصريحة والتعطيل', () => {
  const data = farm();
  const year = (code, from, to, disabled = false) => record('fiscal-year', code, { name: code, from, to, disabled }, data);
  const first = year('FY26', '2026-04', '2027-03');
  data.professional.push(first);
  data.professional.push(year('S27', '2027-04', '2027-06', true));
  assert.equal(fiscalYearAt(data, '2027-03'), first);
  assert.equal(fiscalYearAt(data, '2027-07'), undefined);
  assert.throws(() => year('FY2', '2027-03', '2027-07'));
  assert.throws(() => year('FY3', '2024-01', '2025-01'));
  assert.throws(() => year('FY4', '2024-11', '2024-02'));
  assert.throws(() => year('FY5', '2026-13', '2026-14'));
  assert.throws(() => year('FY6', '2024-01', '2024-12', 'false'));
  const state = { ...data, month: '2027-01', history: ['2026-03','2026-04','2027-01'].map(month => ({month})) };
  assert.equal(periodStart({state, params: new URLSearchParams()}), '2026-04');
  assert.equal(periodStart({state, params: new URLSearchParams('from=2026-03')}), '2026-03');
  assert.throws(() => applySetup({type: 'sale', date: '2027-04-01'}, data), /معطّلة/);
  data.events.push({date: '2026-04-12'});
  assert.throws(() => year('FY26', '2026-05', '2027-03'));
  data.events.length = 0;
  data.professional.push({kind: 'annual-budget', from: '2026-06', to: '2027-03'});
  assert.throws(() => year('FY26', '2026-04', '2027-02'));
});

test('الأبعاد تطبّق قيمًا متاحة وقت القيد وتحافظ على المدخلات الصريحة وتُطابق النموذج', () => {
  const data = farm();
  data.events.push({type: 'cost_center', ref: 'C1', name: 'A', date: '2026-04-02'},
    {type: 'finance_book', ref: 'B', name: 'Book', date: '2026-04-01'});
  const rule = (code, defaultRef) => record('dimension', code, {name: code, defaultRef, required: true}, data);
  assert.throws(() => rule('center', 'B'));
  assert.throws(() => rule('book', 'C1'));
  const center = rule('center', 'C1');
  data.professional.push(center, rule('book','B'));
  const journal = {type: 'journal', date: '2026-04-02'};
  assert.deepEqual(applySetup(journal, data), {...journal, center: 'C1', book: 'B'});
  assert.equal(applySetup({...journal, center: 'C2'}, data).center, 'C2');
  assert.throws(() => applySetup({...journal, date: '2026-04-01'}, data));
  const sale = {type: 'sale', date: '2026-04-01'};
  assert.deepEqual(applySetup(sale, data), {...sale, book:'B'});
  assert.equal(applySetup({...sale, date: journal.date}, data).center, 'C1');
  const fields = setupFields('journal', { state: {...data, setup: data.events}, tr: String,
    sf: (name, label, options, selected, required) => [name, selected, required] });
  assert.deepEqual(fields, [['center','C1',true], ['book','B',true]]);
  center.disabled = true;
  assert.deepEqual(applySetup(journal, data), {...journal, book: 'B'});
});

test('تصنيف الحسابات يقبل الحسابات الفرعية المطابقة لنوع واحد ويحمي روابطها', () => {
  const data = farm();
  const group = (code, accounts, disabled = false) =>
    record('account-category', code, {name: code, group: 'asset', accounts, disabled}, data);
  data.professional.push(group('cash', ['111']));
  assert.throws(() => group('bank', ['111']));
  assert.throws(() => group('other', ['301']));
  assert.throws(() => group('other', ['999999999']));
  assert.throws(() => group('cash', ['111','111']));
  assert.deepEqual(group('bank', ['111'], true).accounts, ['111']);
  const form = { id: 'acc-pconfig-account-category', dataset: {group: 'asset', version: '1'},
    querySelectorAll: () => [{value:'111'}] };
  const [path, body] = payload(form, {name:'Cash', code:'cash', disabled:'no'});
  assert.equal(path, 'accounting/professional');
  assert.equal(body.version, 1);
  assert.deepEqual(normalizeSetup(body, data).accounts, ['111']);
});

test('دليل مراكز التكلفة يجمع الفروع ويمنع الترحيل على المجموعات والتبعية الدائرية', () => {
  const date = '2026-04-01', month = '2026-04';
  const center = (ref, parentCenter, isGroup) => ({ type:'cost_center', date, name:ref, ref, parentCenter, isGroup });
  const entries = [center('ROOT', '', true), center('WEST','ROOT',true), center('A','WEST'), center('B','ROOT'), center('C')];
  const post = (ref, target, value) => ({type:'journal', date, ref, center:target, note:'Income',
    lines:[{account:'111', debit:value}, {account:'406', credit:value}]});
  const ledger = events => {
    const data = {...farm(), events, start:date, mode:'demo', locations:[], items:[], barns:[]};
    return {...data, ...compute(data, month)};
  };
  assert.throws(() => ledger([center('X','X',true)]));
  assert.throws(() => ledger([center('X','Y',true), center('Y','X',true)]));
  assert.throws(() => ledger([center('X'),center('Y','X')]));
  assert.throws(() => ledger([{...entries[0],date:'2026-04-02'}, entries[1]]));
  assert.throws(() => ledger([...entries,post('G','ROOT',10)]));
  assert.throws(() => record('dimension','center',{name:'D', defaultRef:'ROOT'}, {events:entries}));
  const state = ledger([...entries,post('JA','A',10),post('JB','B',20),post('JC','C',40)]);
  const ctx = {state, tr:String, csv:(_,__,rows)=>rows, periodRows:rows=>rows, view:'cost-centers'};
  const chart = setupView(ctx, true);
  assert.equal(chart.find(row => row[0] === 'ROOT').at(-1),30);
  assert.equal(chart.find(row => row[0] === 'WEST').at(-1),10);
  assert.equal(chart.find(row => row[0] === 'C').at(-1),40);
  const params = new URLSearchParams({ center:'ROOT' });
  const report = exportAccountingReport('general-ledger', {...ctx,params});
  assert.deepEqual(report.at(-1).slice(5,7),[30,30]);
  const options = setupFields('journal',{state,tr:String,sf:(_,__,opts)=>opts});
  assert.deepEqual(options[0].map(([code])=>code),['A','B','C']);
});

test('يحصر تصنيف دفتر الأستاذ القيود والأرصدة والتصدير في الحسابات المختارة', () => {
  const month = '2026-01';
  const event = { type:'capital', date: month + '-01', ref:'CAP', cashAccount:'111', amount:'128' };
  const category = record('account-category', 'cash', {name:'Cash',group:'asset',accounts:['111']});
  const data = {...farm(), start:event.date, events:[event], mode:'demo', items:[], barns:[], locations:[]};
  const state = {...data, ...compute(data, month), professional:[category]};
  const url = '/accounts/general-ledger?account=301&category=cash&desk=professional';
  const route = farmRoute(url);
  assert.equal(route.url, url);
  assert.equal(farmRoute('/accounts/general-ledger?category=bad/').url, '/accounts/general-ledger');
  assert.equal(farmRoute('/accounts/receivables?category=cash').url, '/accounts/receivables');
  const rows = exportAccountingReport('general-ledger', {state, params:route.params, tr:String, csv:(_,__,rows)=>rows});
  assert.equal(rows.length,2);
  assert.match(rows[0][4],/^111 /);
  assert.deepEqual(rows.at(-1).slice(-4),[128,0,128,0]);
  category.accounts = [];
  const empty = exportAccountingReport('general-ledger', {state, params:route.params, tr:String, csv:(_,__,rows)=>rows});
  assert.deepEqual(empty.at(-1).slice(-4),[0,0,0,0]);
});

test('تحفظ طباعة الفاتورة بيانات الشركة وقت الإصدار وتحمي المدخلات', () => {
  const data = { ...farm(), name:'Farm', start:'2026-01-01', mode:'demo', barns:[],
    locations:[{code:'MAIN', name:'Store'}], items:[{code:'F', group:'feed', unit:'kg', name:'Feed'}] };
  const values = {name:'Company <A>', abbr:'A', email:'test@example.test', registration:'R123', taxId:'T123'};
  data.professional.push(record('company', 'company', values));
  assert.throws(() => record('company', 'B', values));
  assert.throws(() => record('company', 'company', {...values, email:'invalid'}));
  assert.equal(record('company', 'company', {...values, currency:'USD'}).currency, 'USD');
  assert.throws(() => record('company', 'company', {...values, currency:'XXX'}));
  const invoice = {type:'purchase', ref:'P', date:data.start, party:'P1', item:'F', location:'MAIN', qty:'1', price:'1'};
  snapshotCompany(invoice, data);
  data.events.push(invoice);
  data.professional[0].name = 'New profile';
  const state = {...data, ...compute(data, '2026-01')};
  const ctx = { state, month: state.month, tr: String, TYPE: TYPES, today: () => data.start,
    E: v => String(v).replaceAll('<','&lt;'), M: String, F: String, list: String, pill: String, table: String };
  const html = invoicePrint(ctx, 'P');
  assert.match(html, /Company &lt;A>/);
  assert.match(html, /R123/);
  assert.doesNotMatch(html, /New profile|Company <A>/);
  open({...ctx, isOwner: false, dialog: () => assert.fail('owner only')}, 'acc-pconfig-company', 'company');
});
