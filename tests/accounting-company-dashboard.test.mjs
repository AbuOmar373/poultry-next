import assert from 'node:assert/strict';
import test from 'node:test';
import {companyDashboard,companySales} from '../app/accounts/_components/ledger/company-dashboard.js';
import {createWidgets} from '../app/_components/controls.js';
import {createFormat} from '../app/_components/format.js';
import {accountingPageContext} from '../app/accounts/_components/workspace.js';

function companyContext() {
  const date='2025-02-28';
  const state={month:'2025-02',start:'2024-01-01',baseCurrency:'KWD',events:[
    {ref:'S1',date:'2025-01-18',type:'sale',customerOrder:'<ORDER>',party:'Client'},
    {ref:'S2',date,type:'sale',customerOrder:'<ORDER>',party:'Client'},
    {ref:'CN',date,type:'credit_note',invoice:'S1'},
    {ref:'RET',date,type:'return_item',invoice:'S1'},
    {ref:'DN',date,type:'debit_note',invoice:'S2'},
    {ref:'OTHER',date,type:'purchase'},
    {ref:'OPEN',date,type:'open_due'},
    {ref:'OLD',date:'2024-02-28',type:'sale'},
    {ref:'LEAP',date:'2024-02-29',type:'sale'},
    {ref:'FUTURE',date:'2025-03-01',type:'sale'},
  ],invoices:[
    {ref:'S1',total:115000,tax:15000,net:100000},
    {ref:'S2',total:45999,tax:5999,net:40000,foreign:{total:14850,currency:'USD'}},
    ...['OTHER','OPEN','OLD','LEAP','FUTURE'].map(ref=>({ref,total:900000})),
  ],notes:[{ref:'CN',invoice:'S1',total:2000},{ref:'DN',invoice:'S2',total:1000}],
  returns:[{ref:'RET',invoice:'S1',total:20000}],salesDeliveries:[{date,invoices:['S1','S2']}],
  salesDrafts:[{date},{date:'2025-03-01'}],cancelledSales:[{date}],
  journal:[{date,project:'P1',lines:[{project:'P2'},{}]}]};
  state.records=state.events;
  return {state,month:state.month,today:()=>date};
}

test('تعتمد لوحة الشركة الإجمالي بعملة الشركة وتطبّق أثر الإشعار والمرتجع بتاريخ كل منهما',()=>{
  const result=companySales(companyContext());
  assert.equal(result.months.length,12);
  assert.equal(result.current,24999);
  assert.deepEqual(result.months.slice(-2).map(row=>row.sales),[115000,24999]);
  assert.equal(result.since,'2024-02-29');
  assert.deepEqual(result.daily.map(day=>[day.date,day.total]),[['2025-02-28',7],['2025-01-18',1],['2024-02-29',1]]);
  assert.deepEqual(result.projects,['P1','P2']);
  assert.deepEqual(result.orders,[{customerOrder:'<ORDER>',party:'Client',refs:['S1','S2']}]);
});

test('يُعرض الهدف بدقة العملة مع فتح السندات المرتبطة ومنع ظهور المبيعات بعد تاريخ العرض',()=>{
  const ctx=companyContext();
  const ui={i18n:{locale:()=> 'en',tr:String},model:{state:ctx.state},permissions:{}};
  ui.format=createFormat(ui);
  const page=accountingPageContext({...ui.format,...createWidgets(ui),...ctx,withPeriod:href=>href,tr:String},
    '/accounts/settings?desk=professional&section=company');
  const html=companyDashboard(page,{monthlySalesTarget:50000});
  assert.match(html,/24\.999/);
  assert.match(html,/50\.000/);
  assert.match(html,/50\.0%/);
  assert.match(html,/&lt;ORDER&gt;/);
  assert(!html.includes('<ORDER>'));
  assert(html.includes('data-action="acc-invoice"'));
  for(const route of ['sales-invoices','chart-of-accounts','sales-tax-template','purchase-tax-template','cost-centers','general-ledger'])
    assert(html.includes(route),route);
  assert(!companyDashboard(page,{}).includes('<progress'));
  assert.equal(companySales({...ctx,today:()=> '2025-02-27'}).current,0);
});
