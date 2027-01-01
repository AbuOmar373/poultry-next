import test from 'node:test';
import assert from 'node:assert/strict';
import {compute} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {trialYears} from '../public/trial-filters.js';
import {profitPeriod} from '../public/profit-filters.js';
import {trialBalance} from '../app/accounts/_components/reports/trial-report.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';
import {profitReport} from '../app/accounts/_components/reports/profit-report.js';
import {balanceReport} from '../app/accounts/_components/reports/balance-report.js';
import {cashReport} from '../app/accounts/_components/reports/cash-report.js';
import {exportAccountingReport} from '../app/accounts/_components/reports/financial.js';

const year=(name,startDate,endDate)=>({kind:'fiscal-year',from:startDate.slice(0,7),to:endDate.slice(0,7),
  startDate,endDate,name,code:name,isShortYear:true});
const first=year('A','2024-12-01','2025-01-09');
const second=year('B','2025-01-10','2025-01-20');
const third=year('C','2025-01-21','2025-03-03');
const month='2025-02';
const data={mode:'live',name:'Farm',start:'2024-12-01',barns:[],locations:[],items:[],
  professional:[third,first,{...second,disabled:true}],events:[9,10,20,21].map((d,i)=>({
    type:'journal',date:'2025-01-'+String(d).padStart(2,'0'),ref:'J'+i,note:'Income',
    lines:[{account:'111',debit:String(2**i)},{account:'406',credit:String(2**i)}],
  }))};
const state={...data,...compute(data,month)};
const ctx=(path,fields={})=>({state,tr:String,params:farmRoute('/accounts/'+path+'?'+new URLSearchParams(fields)).params});
const row=(report,code)=>report.rows.find(r=>r.code===code);
const dates={plStart:second.startDate,plEnd:second.startDate};

test('تتشارك سنوات مالية الشهر دون اختلاط أرصدتها وتحتفظ روابط الميزان والأستاذ بحدود اليوم',()=>{
  const params={tbYear:second.startDate};
  const scope=ctx('trial-balance',params);
  const trial=trialBalance({...scope,trialDetails:true},month);
  assert.equal(trial.error,'');
  assert.equal(trial.year.code,'B');
  assert.deepEqual([trial.first,trial.last],[second.startDate,second.endDate]);
  assert.deepEqual(row(trial,'406').values,[0,0,0,600,0,600]);
  assert.deepEqual(row(trial,'111').values,[100,0,600,0,700,0]);
  const gl=generalLedger(ctx('general-ledger',{...trial.gl,account:'406'}),month);
  assert.equal(gl.total.opening,0);
  assert.equal(gl.total.credit,600);
  assert(trialBalance(ctx('trial-balance',{...params,tbTo:third.startDate}),month).error);
  const partial=trialBalance(ctx('trial-balance',{tbFrom:'2025-01-15',tbTo:second.endDate}),month);
  assert.deepEqual(row(partial,'406').values,[0,200,0,400,0,600]);
  assert.equal(ctx('trial-balance',{tbYear:'2025-02-29'}).params.has('tbYear'),false);
});

test('تتطابق الأرباح والمركز المالي والتدفقات حتى آخر يوم من السنة القصيرة المعطلة',()=>{
  const pl=profitReport(ctx('profit-and-loss',dates),month);
  assert.equal(pl.error,'');
  assert.equal(row(pl,'net').total,600);
  const balance=balanceReport(ctx('balance-sheet',dates),month);
  assert.equal(row(balance,'total-asset').total,700);
  const cash=cashReport(ctx('cash-flow',{...dates,plFlags:'balances'}),month);
  assert.equal(row(cash,'opening').total,100);
  assert.equal(row(cash,'net').total,600);
  assert.equal(row(cash,'closing').total,700);
  const grouped=cashReport(ctx('cash-flow',{plFrom:'2025-01-09',plTo:'2025-01-21',
    plFreq:'monthly',plFlags:'balances,accumulate'}),month);
  assert.deepEqual(row(grouped,'net').values,[100,600,800]);
  assert.deepEqual(row(grouped,'opening').values,[0,100,700]);
  assert.equal(new Set(grouped.columns.map(c=>c.label)).size,3);
  assert.equal(ctx('profit-and-loss',{plStart:'2025-01-32'}).params.has('plStart'),false);
  const compact=exportAccountingReport('profit-and-loss',{...ctx('profit-and-loss'),csv:(_,heads,rows)=>rows});
  assert.equal(compact.at(-1)[1],8);
});

test('تتبع الأشهر المالية يوم البداية وتبقى الفجوات والتواريخ الصريحة مستقلة',()=>{
  const partial={...state,month:'2025-01'};
  const selected=profitPeriod({...ctx('profit-and-loss'),state:partial,today:()=> '2025-01-14'},month);
  assert.deepEqual([selected.first,selected.last],['2025-01-10','2025-01-14']);
  const periods=profitPeriod(ctx('profit-and-loss',{plFreq:'monthly'}),month);
  assert.deepEqual(periods.periods.map(p=>[p.first,p.last]),[
    ['2025-01-21','2025-02-20'],['2025-02-21','2025-02-28']]);
  const years=trialYears({...state,professional:[first,third,{...second,deleted:true}]});
  assert.deepEqual(years.map(y=>[y.startDate,y.endDate]),[
    ['2024-12-01','2025-01-09'],['2025-01-10','2025-01-20'],
    ['2025-01-21','2025-03-03'],['2025-03-04','2025-12-31']]);
  assert.equal(years.length,new Set(years.map(y=>y.key)).size);
});
