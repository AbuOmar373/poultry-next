import test from 'node:test';
import assert from 'node:assert/strict';
import { budgetAccounts, budgetPeriods, budgetYears } from '../public/budget-document.js';
import { FarmError, chart } from '../lib/engine.mjs';
import { normalizeBudgetDocument } from '../lib/budget-document.mjs';

const farm=()=>({
  start:'2025-03-01',month:'2025-06',closedThrough:'',
  professional:[
    {kind:'fiscal-year',name:'2025/26',code:'FY25',from:'2025-04',to:'2026-03'},
    {kind:'fiscal-year',name:'2026',code:'FY26',from:'2026-04',to:'2026-12'},
    {kind:'custom-dimension',code:'Site',options:[{code:'A'},{code:'B',disabled:true}]},
  ],
  events:[{type:'cost_center',ref:'ALL',isGroup:true,date:'2025-03-01'},{type:'cost_center',ref:'Farm',date:'2025-04-02'}],
});
const sample={action:'save',against:'center',target:'ALL',account:'513',amount:'500.01',from:'2025-04',to:'2026-03'};
const doc=(data,values={},code='PLAN')=>normalizeBudgetDocument({code,values:{...sample,...values}},data);
const sums=rows=>[rows.reduce((n,r)=>n+r.amount,0),rows.reduce((n,r)=>n+Math.round(Number(r.percent)*1000),0)];

test('الفترات المالية القصيرة والمتعددة وتوزيع الأجزاء المتبقية بأصغر وحدة للعملة',()=>{
  const data=farm();
  assert.deepEqual(budgetYears(data).slice(0,4).map(r=>[r.from,r.to]),
    [['2025-01','2025-03'],['2025-04','2026-03'],['2026-04','2026-12'],['2027-01','2027-12']]);
  for (const [frequency,count] of [['monthly',21],['quarterly',7],['half-yearly',4],['yearly',2]]) {
    const rows=doc(data,{frequency,to:'2026-12'}).periods;
    assert.equal(rows.length,count);
    assert.deepEqual(sums(rows),[50001,100000]);
    assert.equal(rows[0].from,'2025-04');
    assert.equal(rows.at(-1).to,'2026-12');
  }
  assert.deepEqual(doc(data,{frequency:'quarterly',amount:'0.03'}).periods.map(p=>p.amount),[1,1,1,0]);
  const max=Number.MAX_SAFE_INTEGER;
  assert.deepEqual(sums(budgetPeriods('2025-01','2027-06','yearly',max,[max,1,2])),[max,100000]);
  assert.deepEqual(budgetPeriods('2025-01','2025-12','x',100),[]);
  for (const fields of [{frequency:'x'},{from:'2025-05'},{to:'2026-06'},{from:'2027-01'},{amount:'0'},{amount:'0.015'}])
    assert.throws(()=>doc(data,fields),FarmError);
  data.professional[1].disabled=true;
  assert.throws(()=>doc(data,{to:'2028-12'}),FarmError);
  assert(!budgetYears(data).some(r=>r.code==='FY26'));
  data.closedThrough='2026-03-31';
  assert.throws(()=>doc(data),FarmError);
});

test('التعديل اليدوي بالنسب أو المبالغ وإعادة توزيع المسودة بعملة ثلاثية المنازل',()=>{
  const data={...farm(),baseCurrency:'KWD'};
  const values={frequency:'half-yearly',equal:false,amount:'5.001'};
  const periods=[{from:'2025-04',to:'2025-09',percent:'25'},{from:'2025-10',to:'2026-03',percent:'75'}];
  const fields=doc(data,{...values,periods});
  assert.deepEqual(fields.periods.map(p=>p.amount),[1250,3751]);
  const byAmount=periods.map(({from,to},i)=>({from,to,amount:['1','4.001'][i]}));
  assert.deepEqual(sums(doc(data,{...values,periods:byAmount}).periods),[5001,100000]);
  data.professional.push({...fields,kind:'budget-document',code:'PLAN',revisionOf:'OLD'});
  const updated=doc(data,{...values,amount:'10.001',action:'submit'});
  assert.equal(updated.revisionOf,'OLD');
  assert.equal(updated.status,'submitted');
  assert.deepEqual(updated.periods.map(p=>p.amount),[2500,7501]);
  for (const change of [{target:'Farm'},{amendedFrom:'XX'},{revisionOf:'XX'},{frequency:'monthly'},{periods:[]},
    {periods:[periods[1],periods[0]]},{periods:periods.map(p=>({...p,percent:'60'}))},
    {periods:byAmount.map(p=>({...p,amount:'3'}))},{periods:periods.map((p,i)=>({...p,amount:byAmount[i].amount}))}])
    assert.throws(()=>doc(data,{...values,...change}),FarmError);
});

test('منع تداخل الميزانيات والمراجع غير النشطة واحترام نطاق المركز والمشروع والبعد المخصص',()=>{
  const data=farm();
  const record={...doc(data),kind:'budget-document',code:'OLD'};
  data.professional.push(record);
  for (const values of [{},{to:'2026-12'},{action:'cancel'},{status:'submitted'},{against:'dimension',dimension:'Site',target:'B'},
    {target:'Missing'},{target:'Farm',account:'111'},{against:'project',target:' '},{company:'X'}])
    assert.throws(()=>doc(data,values),FarmError);
  assert.equal(doc(data,{against:'dimension',dimension:'Site',target:'A'}).dimension,'Site');
  assert.equal(doc(data,{against:'project',target:'مزرعة الرياض'}).against,'project');
  assert.equal(doc(data,{account:'406'}).account,'406');
  assert.equal(doc(data,{target:'Farm'}).target,'Farm');
  record.status='submitted';
  assert.throws(()=>doc(data,{},'OLD'),FarmError);
  record.status='cancelled';
  assert.equal(doc(data).status,'draft');
  const blocked=[{code:'GR',isGroup:true,frozen:true,group:'expense'},{code:'5001',parent:'GR',group:'expense'}];
  assert(!budgetAccounts(chart(blocked)).some(r=>['GR','5001'].includes(r.code)));
  assert.throws(()=>doc({...data,customAccounts:blocked},{account:'5001'}),FarmError);
});

test('تبقى مبالغ التوزيع المتساوي عند فتحه للتحرير اليدوي ويرفض اختلاف النسب عن المبالغ',()=>{
  const data=farm();
  const scheduled=doc(data,{amount:'12345.67'}).periods;
  const periods=scheduled.map(row=>({...row,amount:(row.amount/100).toFixed(2)}));
  const draft={equal:false,amount:'12345.67',periods};
  assert.deepEqual(doc(data,draft).periods,scheduled);
  periods[0].percent='8.335';
  periods[1].percent='8.333';
  assert.throws(()=>doc(data,draft),FarmError);
});

test('ترابط إجراءات طلب المواد وأمر الشراء والصرف الفعلي والتحقق من طرق المعالجة',()=>{
  const data=farm(),actual={annual:'stop',period:'warn'},order={annual:'ignore',period:'warn'};
  assert.deepEqual(doc(data).controls.actual,actual);
  for (const controls of [{request:actual},{order},{actual,request:order},{actual:{annual:'stop',period:'allow'}},{unexpected:true}])
    assert.throws(()=>doc(data,{controls}),FarmError);
  const controls={actual,request:order,order,cumulative:actual};
  assert.deepEqual(doc(data,{controls}).controls,controls);
});

test('تعديل إجراءات الرقابة بعد الاعتماد يحفظ أصل الميزانية وجدولها ونطاقها',()=>{
  const data=farm(),actual={annual:'stop',period:'warn'},order={annual:'ignore',period:'warn'};
  const source={...doc(data,{action:'submit',controls:{actual,order,cumulative:actual}}),
    revisionOf:'OLD',amendedFrom:'ORIGINAL'};
  const entry={...source,kind:'budget-document',code:'PLAN',version:2};
  data.professional.push(entry);
  const controls={...source.controls,actual:order,order:actual};
  const update=fields=>normalizeBudgetDocument({code:'PLAN',values:{action:'controls',controls,...fields}},data);
  assert.deepEqual(update({}),{...source,controls});
  for (const fields of [{amount:'1'},{target:'Farm'},{revisionOf:'A'},{controls:null},{controls:{...controls,order:null}},
    {controls:{...controls,request:actual}},{controls:{...controls,cumulative:order}},{controls:{...controls,actual:null}}])
    assert.throws(()=>update(fields),FarmError);
  for (const status of ['draft','cancelled']) {
    entry.status=status;
    assert.throws(()=>update({}),FarmError);
  }
});
