import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { normalizeBudget, snapshotAllocation, assertCenterUnused } from '../lib/professional-budget.mjs';
import { splitEntry } from '../public/center-allocation.js';
import { bookView } from '../public/accounting-books.js';
import { exportAccountingReport } from '../public/accounting-reports.js';

const start = '2026-01-01';
const farm = () => ({
  start, closedThrough: '', items: [], barns: [], locations: [], professional: [], budgets: [],
  events: ['MAIN', 'A', 'B'].map(ref => ({ type: 'cost_center', ref, name: ref, date: start })),
});
const allocation = { source: 'MAIN', from: start, name: 'Farm',
  targets: [{ center: 'A', percent: '65.01' }, { center: 'B', percent: '34.99' }] };
function save(data, kind, code, values) {
  const { fields } = normalizeBudget({ kind, code, values }, data);
  data.professional.push({ kind, code, version: 1, ...fields });
}
const percentages = Array(11).fill('8').concat('12');
const targets = { account: '406', amount: '329.01', from: '2026-01', to: '2026-12',
  distribution: 'D', distributionVersion: 1, versions: Array(12).fill(0) };
const annual = (data, values) => normalizeBudget({ kind: 'annual-budget', code: 'AN', values }, data);

test('Monthly weights preserve every halala and existing targets, including across a non-calendar fiscal year', () => {
  const data = farm();
  save(data, 'distribution', 'D', { name: 'Cycle', percentages });
  data.professional.push({ kind: 'fiscal-year', code: 'FY26', from: '2026-04', to: '2027-03' });
  data.budgets.push({ code: '2026-04', version: 3, lines: [{ account:'501', amount: 2200 }] });
  const values = { ...targets, from: '2026-04', to: '2027-03', versions: [3,...Array(11).fill(0)] };
  const { fields, plans } = annual(data, values);
  assert.equal(plans.length, 12);
  assert.equal(plans[0].version, 4);
  assert.deepEqual(plans[0].lines[0], { account:'501', amount:2200 });
  assert.equal(plans[11].code, '2027-03');
  assert.equal(plans[8].lines[0].amount, 3949);
  assert.equal(fields.amounts.reduce((a,b) => a+b,0), 32901);
  assert.throws(() => annual(data,{ ...values, versions:targets.versions }), FarmError);
  assert.throws(() => annual(data,targets), FarmError);
  assert.throws(() => annual(data,{ ...values, distributionVersion:2 }), FarmError);
  assert.equal(data.budgets[0].lines.length, 1);
});

test('Budget validation protects closed months, existing monthly data and concurrent edits', () => {
  const data = farm();
  assert.throws(() => save(data, 'distribution', 'D', { name:'Cycle', percentages:Array(12).fill('8.33') }), FarmError);
  data.closedThrough = '2026-09-30';
  data.budgets.push({code:'2026-10', version:1, lines:[{ account:'406', amount:3000 }]});
  const values = { ...targets, amount: '0.02', distribution:'', distributionVersion:0, from:'2026-10', versions:[1,0,0] };
  assert.throws(() => annual(data, values), FarmError);
  const { fields, plans } = annual(data,{ ...values, replace:true });
  assert.deepEqual(fields.amounts, [1,1,0]);
  assert.deepEqual(plans.map(p => p.lines[0].amount), fields.amounts);
  assert.throws(() => annual(data, { ...values, from:'2026-09', versions:[0,1,0,0], replace:true }), FarmError);
  assert.throws(() => annual(data, { ...values, account:'111' }), FarmError);
  assert.throws(() => annual(data, { ...values, versions:[1,0,1], replace:true }), FarmError);
});

test('Reapplying an annual plan requires confirmation for edited and deleted targets, plus current monthly versions', () => {
  const data = farm();
  save(data, 'distribution', 'D', { name: 'Cycle', percentages });
  const { fields, plans } = annual(data, targets);
  data.professional.push({ kind:'annual-budget', code:'AN', ...fields });
  data.budgets = plans;
  const versions = plans.map(row => row.version);
  const changed = { ...targets, amount:'246.01', versions };
  assert.equal(annual(data, changed).fields.amount, 24601);
  for (const lines of [[{ account:'406', amount:0 }], []]) {
    plans[2].lines = lines;
    plans[2].version++;
    assert.throws(() => annual(data, { ...changed, replace:true }), FarmError);
    versions[2]++;
    assert.throws(() => annual(data, changed), /أكّد استبدال/);
    assert.throws(() => annual(data, { ...changed, replace:'true' }), FarmError);
    assert.equal(annual(data, { ...changed, replace:true }).plans[2].version, versions[2]+1);
  }
});

test('Grouping centers cannot send or receive allocations and are omitted from the allocation report', () => {
  const data = farm();
  data.events.push({ type:'cost_center', ref:'GROUP', name:'Parent', isGroup:true, date:start });
  assert.throws(() => save(data, 'allocation', 'R', { ...allocation, source:'GROUP' }), FarmError);
  assert.throws(() => save(data, 'allocation', 'R', { ...allocation, targets:[{ center:'GROUP', percent:100 }] }), FarmError);
  save(data, 'allocation', 'R', allocation);
  const names = bookView({ view:'budget', params:new URLSearchParams({section:'cost-center-allocation'}),
    state:{ setup:data.events, journal:[] }, tr:String, csv:(_,__,rows) => rows.map(r => r[0]) }, true);
  assert.deepEqual(names, ['MAIN · MAIN','A · A','B · B','غير موزع']);
});

test('Each allocated amount stays exact at the safe integer boundary', () => {
  const max = Number.MAX_SAFE_INTEGER;
  const centerAllocation = [1, 3333, 6666].map((bps,i) => ({ center:String(i), bps }));
  const lines = [
    { account:'1', debit:1, credit:0 }, { account:'2', debit:max-1, credit:0 },
    { account:'3', debit:0, credit:max-7 }, { account:'4', debit:0, credit:7 },
  ];
  const parts = splitEntry({ lines, centerAllocation });
  for (const part of parts) {
    assert(part.lines.every(l => l.debit >= 0 && l.credit >= 0));
    assert.equal(part.lines.reduce((sum,l) => sum+BigInt(l.debit)-BigInt(l.credit),0n),0n);
  }
  for (const line of lines) {
    const own = parts.flatMap(p => p.lines).filter(l => l.account === line.account);
    assert.equal(own.reduce((sum,l) => sum+l.debit+l.credit,0),line.debit+line.credit);
  }
});

test('Allocations reject duplicate targets, self references, cycles, conflicting effective dates and history edits', () => {
  const data = farm();
  const create = (code, values) => save(data,'allocation',code,values);
  for (const targets of [
    [{ center:'MAIN', percent:100 }], [{ center:'A', percent:99 }],
    [{ center:'A', percent:60 }, { center:'A', percent:40 }], [{ center:'C', percent:100 }],
    [{ center:'A', percent:0 }, { center:'B', percent:100 }],
  ]) assert.throws(() => create('bad', { ...allocation, targets }), FarmError);
  create('R', allocation);
  assert.throws(() => create('duplicate', allocation), FarmError);
  assert.throws(() => create('cycle', { ...allocation, source:'B', targets:[{center:'MAIN',percent:100}] }), FarmError);
  assert.throws(() => assertCenterUnused(data,'A'), FarmError);
  const posting = { center:'MAIN', date:'2026-03-01' };
  snapshotAllocation(posting, data);
  data.events.push(posting);
  assert.throws(() => create('old', { ...allocation, from:'2026-02-01' }), FarmError);
  create('new', { ...allocation, from:'2026-04-01', targets:[{center:'B',percent:100}] });
  const later = { center:'MAIN', date:'2026-04-01' };
  snapshotAllocation(later, data);
  assert.deepEqual(later.centerAllocation, [{center:'B',bps:10000}]);
  assert.equal(posting.centerAllocation[0].bps,6501);
  data.professional = [];
  assert.throws(() => assertCenterUnused(data,'A'), FarmError);
});

test('Allocated entries balance per center across multiple lines and preserve reversals and the unfiltered ledger', () => {
  const data = farm();
  data.customAccounts = [{ code:'520', name:'Rent', group:'expense' }];
  save(data, 'allocation', 'R', allocation);
  const event = normalizeEvent({type:'journal',date:start,ref:'J',center:'MAIN',note:'Posting',lines:[
    { account:'111',debit:'90.01' }, { account:'520',debit:'9.99' }, { account:'406',credit:'100' },
  ]});
  snapshotAllocation(event,data);
  data.events.push(event, { type:'reverse_journal', date:'2026-02-01', ref:'REV', journalRef:'J',note:'Correction' });
  data.professional = [];
  const state = { ...data, ...compute(data, '2026-02') };
  const copies = state.journal.map(splitEntry);
  assert.deepEqual(copies[0].map(r => r.center), ['A','B']);
  for (const shares of copies) {
    for (const share of shares) assert.equal(share.lines.reduce((sum,l) => sum+l.debit-l.credit,0),0);
  }
  const trial = center => exportAccountingReport('trial-balance', {
    state, tr:String, params:new URLSearchParams({ from:'2026-01', center }), csv:(_,__,rows) => rows.at(-1),
  });
  assert.deepEqual(trial('A').slice(3), [130.02,130.02,0,0]);
  assert.deepEqual(trial('B').slice(3), [69.98,69.98,0,0]);
  assert.deepEqual(trial('').slice(3), [200,200,0,0]);
});
