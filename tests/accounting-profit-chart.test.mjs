import assert from 'node:assert/strict';
import test from 'node:test';
import {createFormat} from '../app/_components/format.js';
import {profitChart} from '../app/accounts/_components/reports/profit-chart.js';

const ctx={...createFormat({i18n:{locale:()=> 'en-US'}}),tr:String};
const options={
  currency:'KWD',precision:3,
  columns:[{label:'A <X>',dimension:'A'},{label:'A & Y',dimension:'A'},{label:'B "Z"',dimension:'B'}],
  series:[
    {label:'Income',values:[2000,5000,1]},
    {label:'Expense',values:[3000,3000,2]},
    {label:'Net',values:[-1000,2000,-1]},
  ],
};

test('رسم النتائج يفصل الخسارة أسفل خط الصفر ويعرض القيمة بعملة التقرير',()=>{
  const html=profitChart(ctx,options);
  assert.match(html,/data-pl-chart="bar"/);
  assert.equal(html.match(/<rect /g).length,9);
  const zero=100-Number(html.match(/baseline" style="bottom:([\d.]+)%/)[1]);
  const bars=[...html.matchAll(/<rect .*?y="([\d.]+)%" height="([\d.]+)%"/g)];
  assert.ok(Number(bars[0][1])<zero);
  assert.equal(Number(bars[2][1]),zero);
  assert.ok(Number(bars[2][2])>0);
  assert.match(html,/aria-label="A &lt;X&gt; · KWD · Income 2.000 · Expense 3.000 · Net -1.000"/);
  assert.match(html,/B &quot;Z&quot; · KWD .*?Net -0.001/);
  assert.doesNotMatch(html,/NaN|Infinity|<X>/);
});

test('يتوقف الخط التراكمي عند حدود البعد ويخلو التقرير الصفري من الرسم',()=>{
  const html=profitChart(ctx,{...options,accumulate:true});
  assert.match(html,/data-pl-chart="line"/);
  assert.equal(html.match(/<circle /g).length,9);
  const paths=[...html.matchAll(/<path d="([^"]+)"/g)];
  assert.equal(paths.length,3);
  for (const path of paths) assert.deepEqual(path[1].match(/[ML]/g),['M','L','M']);
  const series=options.series.map(r=>({...r,values:[0,0,0]}));
  assert.equal(profitChart(ctx,{...options,series}),'');
});
