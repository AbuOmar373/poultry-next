import assert from 'node:assert/strict';
import test from 'node:test';
import {createFormat} from '../app/_components/format.js';
import {varianceChart} from '../app/accounts/_components/reports/budget-variance-chart.js';

const state={baseCurrency:'KWD'};
const ctx={state,...createFormat({i18n:{locale:()=> 'en-US'},model:{state}}),tr:String};

test('يُظهر الرسم عمودين لكل فترة ويفصل القيم السالبة ويعرض دقة عملة الشركة',()=>{
  const html=varianceChart(ctx,['A <Q1>','B "Q2"'],[{budget:1000,actual:-1},{budget:0,actual:3}]);
  assert.match(html,/aria-label="A &lt;Q1&gt; · KWD · ميزانية 1.000 · المصروفات الفعلية -0.001 · الانحراف 1.001"/);
  assert.doesNotMatch(html,/NaN|Infinity|<Q1>/);
  assert.equal(html.match(/type="radio"/g).length,2);
  const bars=[...html.matchAll(/class="bv-bar .*?" style="bottom:([\d.]+)%;height:([\d.]+)%"/g)];
  assert.equal(bars.length,4);
  assert.equal(Number(bars[0][1]),Number(bars[1][1])+Number(bars[1][2]));
  assert.ok(Number(bars[1][2])>0);
  assert.equal(Number(bars[2][2]),0);
});

test('تبقى الفترات الصفرية متاحة وتُقسّم الفترات الطويلة للطباعة دون عمود إجمالي إضافي',()=>{
  assert.equal(varianceChart(ctx,[],[]),'');
  const labels=Array.from({length:25},(_,i)=>String(i+1));
  const html=varianceChart(ctx,labels,labels.map(()=>({budget:0,actual:0})));
  assert.doesNotMatch(html,/NaN|Infinity/);
  assert.equal(html.match(/class="bv-frame"/g).length,3);
  assert.equal(html.match(/class="bv-bar /g).length,50);
  assert.equal(html.match(/ checked/g).length,1);
});
