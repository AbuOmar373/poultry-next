import assert from 'node:assert/strict';
import test from 'node:test';
import {chart} from '../lib/engine.mjs';
import {cashTypes} from '../app/accounts/_components/reports/cash-types.js';
import {cashIfrs} from '../app/accounts/_components/reports/cash-ifrs.js';

const chartOfAccounts=chart([
  {code:'700',group:'asset',accountType:'Bank'},
  {code:'701',group:'liability',accountType:'Current Liability'},
  {code:'702',group:'liability'},
  {code:'703',group:'income',name:'Interest'},
  {code:'704',group:'income',name:'توزيعات الأرباح'},
  {code:'705',group:'equity',name:'Dividends Paid'},
  {code:'706',group:'expense'},
  {code:'707',group:'expense'},
  {code:'708',group:'asset',accountType:'Fixed Asset'},
  {code:'709',group:'asset'},
  {code:'710',group:'asset',accountType:'Accumulated Depreciation'},
]);
const trial=chartOfAccounts.map(({code,group,name})=>({account:code,group,name}));
const professional=[
  {code:'SHORT_TERM_BORROWINGS',accounts:['701']},
  {code:'LTD',name:'القروض طويلة الأجل',accounts:['702']},
  {code:'RETURN',name:'Investment Income',accounts:['703','704']},
  {code:'TAX_EXPENSE',accounts:['706']},
  {code:'FEE',name:'Tax Expense',accounts:['707'],disabled:true},
  {code:'INTANGIBLE-ASSETS',accounts:['708','710']},
  {code:'STI',name:'Short-term Investments',accounts:['709']},
].map(c=>({...c,kind:'account-category'}));
const state={trial,chartOfAccounts,professional};
const types=cashTypes(state);
const sections=cashIfrs(state,types,String);

function evaluate(movements) {
  const rows={};
  const totals=sections.map(section=>{
    let net=0;
    for (const {code,sum,accounts,sign} of section) {
      if (sum) rows[code]=sum.reduce((t,c)=>t+rows[c],0);
      else {
        rows[code]=accounts.reduce((t,id)=>t+sign*(movements[id] ?? 0),0);
        net+=rows[code];
      }
    }
    return net;
  });
  return {rows,totals};
}

test('تظهر القروض في التمويل مرة واحدة وتدخل المصروفات غير المصنفة ضمن الربح قبل الضريبة',()=>{
  const {rows,totals}=evaluate({LN1:1000,701:2000,702:-300,707:-100,706:-30});
  assert.equal(rows.CF_WC500,0);
  assert.equal(rows.CF_FIN200,2700);
  assert.equal(rows.CF_OP100,-100);
  assert.equal(rows.CF_OP300,-30);
  assert.deepEqual(totals,[-130,0,2700]);
});

test('يفصل القالب عوائد الاستثمار عن التشغيل ويعالج الإهلاك وتكاليف الاقتراض مرة واحدة',()=>{
  const {rows,totals}=evaluate({401:500,516:-50,139:50,LN2:-25,703:30,704:20,705:-60,708:-80,709:-10,112:-120});
  assert.equal(rows.CF_OP100,475);
  assert.equal(rows.CF_OP_BEFORE_WC,500);
  assert.equal(rows.CF_CASH_GEN,380);
  assert.equal(rows.CF_INV400,30);
  assert.equal(rows.CF_INV500,20);
  assert.equal(rows.CF_FIN300,-60);
  assert.deepEqual(totals,[355,-40,-60]);
});

test('يسهم كل حساب غير نقدي بمعامل واحد في صافي تغير النقدية مع استبعاد المجاميع الوسيطة',()=>{
  const rows=sections.flat();
  assert.equal(new Set(rows.map(r=>r.code)).size,rows.length);
  for (const [id,type] of types) {
    const {totals}=evaluate({[id]:1});
    const valuation=(id==='FX4' || id==='FX5')?1:0;
    assert.equal(totals.reduce((sum,n)=>sum+n)+valuation,type==='cash'?0:1,id);
  }
  assert.deepEqual(evaluate({710:100,516:-100}).totals,[0,0,0]);
});
