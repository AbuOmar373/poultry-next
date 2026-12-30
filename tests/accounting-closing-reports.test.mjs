import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {dashboardData} from '../app/accounts/_components/reports/dashboard-data.js';
import {render as performance} from '../app/accounts/_components/reports/performance.js';
import {analyticsView} from '../app/accounts/_components/reports/analytics.js';
import {exportAccountingReport} from '../app/accounts/_components/reports/financial.js';
import {bookView, budgetRows} from '../app/accounts/_components/ledger/books.js';
import {render as setup} from '../app/accounts/_components/ledger/templates.js';
import {snapshot, readSnapshot, consolidate} from '../app/accounts/_components/reports/consolidation.js';

function context(month) {
  const date = '2025-01-01', center = 'CC', book = 'BK';
  const events = [
    {type:'cost_center', ref:center, name:'Farm', date},
    {type:'finance_book', ref:book, name:'Main', date},
    {type:'journal', ref:'OPERATING', note:'Activity', date, center, book, lines:[
      {account:'111',debit:'6'}, {account:'513',debit:'4'}, {account:'406',credit:'10'},
    ]},
    {type:'journal', ref:'CLOSING', note:'Closing', date:'2025-01-31', center, book, postedClosing:true, lines:[
      {account:'406',debit:'10'}, {account:'513',credit:'4'}, {account:'301',credit:'6'},
    ]},
    {type:'reverse_journal', ref:'UNDO', journalRef:'CLOSING', date:'2025-02-01', note:'Reverse'},
  ];
  const data = {mode:'live', name:'Farm', events, start:date, barns:[], items:[], locations:[],
    budgets:[{code:month, lines:[{account:'513',amount:700}]}]};
  const state = {...data, ...compute(data, month)};
  for (const row of state.chartOfAccounts) if (['406','513'].includes(row.code)) row.includeInGross = true;
  return {state, month, today:()=>'2025-02-28', tenant:'farm-a', tr:String, params:new URLSearchParams({from:month}),
    periodRows:rows=>rows.filter(row=>row.date.startsWith(month)), csv:(_,heads,rows)=>rows};
}

test('تبقى نتائج التشغيل والموازنة والمراكز والدفاتر مستقلة عن الإقفال وعكسه في شهر لاحق', () => {
  for (const month of ['2025-01','2025-02']) {
    const ctx = context(month);
    const result = month==='2025-01' ? [10,4,6] : [0,0,0];
    assert.deepEqual(exportAccountingReport('profit-and-loss',ctx).at(-1).slice(1), [result[2],6]);
    assert.equal(exportAccountingReport('balance-sheet',ctx).at(-1).at(-1), 6);
    assert.deepEqual(performance({...ctx, view:'gross-net-profit'},true)[0].slice(1,4), result);
    assert.equal(dashboardData(ctx).history.at(-1).actual, result[1]*100);
    assert.equal(budgetRows(ctx.state).find(row=>row.account==='513').actual, result[1]*100);
    const params = new URLSearchParams({section:'cost-center-allocation'});
    assert.deepEqual(bookView({...ctx,view:'budget',params},true)[0].slice(1), result);
    for (const view of ['cost-centers','finance-books'])
      assert.deepEqual(setup({...ctx,view},true)[0].slice(-3), result);
    const checks = analyticsView({...ctx,view:'ledger-health'},true);
    assert.deepEqual(checks.find(row=>row[0]==='النتائج التراكمية').slice(1,4), [6,6,0]);
  }
});

test('يحفظ الملف المجمّع تحويلات حقوق الملكية مع بقاء الربح التشغيلي ويُرفض تعديل التحويلات غير المتوازن', () => {
  for (const month of ['2025-01','2025-02']) {
    const ctx = context(month);
    const closed = month==='2025-01';
    const file = snapshot(ctx);
    const source = readSnapshot(JSON.stringify(file),ctx);
    const {rows, combined, available} = consolidate([source], [], String);
    const income = rows.find(row=>row.account==='406');
    assert.deepEqual([income.debit,income.credit], closed ? [1000,1000] : [0,1000]);
    assert.equal(combined.capital, closed ? 600 : 0);
    assert.equal(combined.equity, 600);
    assert.equal(combined.result, closed ? 600 : 0);
    assert.equal(combined.cash, 600);
    assert.equal(available.get('farm-a:406')?.balance, closed ? -1000 : undefined);
    const altered = structuredClone(file);
    altered.rows.find(row=>row.account==='406').closingTransfer = 1001;
    assert.throws(()=>readSnapshot(JSON.stringify(altered),ctx));
    file.rows.find(row=>row.account==='406').closingTransfer = 0;
    assert.throws(()=>readSnapshot(JSON.stringify(file),ctx));
  }
});
