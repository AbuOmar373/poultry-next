import test from 'node:test';
import assert from 'node:assert/strict';
import {FarmError} from '../lib/engine.mjs';
import {normalizeBudgetDocument} from '../lib/budget-document.mjs';
import {budgetCommand} from '../lib/budget-workflow.mjs';
import {budgetTemplates,budgetPeriodWeights} from '../public/budget-document.js';
import {open} from '../app/accounts/_components/ledger/budget-documents.js';
import {isolate} from './fixtures/isolate.mjs';

const scope={action:'save',against:'project',target:'P',account:'513',amount:'1000.01',
  from:'2025-10',to:'2026-09',distribution:'SEASON',distributionVersion:2};
const weights=[11,12,13,14,15,16,1,2,3,4,4,5].map(n=>n*1000000);
const farm=()=>({
  start:'2025-01-01',month:'2025-10',closedThrough:'',events:[],
  professional:[
    {kind:'fiscal-year',name:'2025/26',code:'FY25',from:'2025-10',to:'2026-09'},
    {kind:'distribution',code:'SEASON',version:2,fiscalYear:'FY25',weights:[...weights]},
    {kind:'distribution',code:'ALL',version:1,percentages:[10000,...Array(11).fill(0)]},
  ],
});
const save=(data,values={},code='PLAN')=>normalizeBudgetDocument({code,values:{...scope,...values}},data);
const sums=rows=>[rows.reduce((n,p)=>n+p.amount,0),rows.reduce((n,p)=>n+Math.round(p.percent*1000),0)];

test('يجمع القالب الأشهر عبر نهاية السنة حسب دورية الميزانية ويحفظ الكسور',()=>{
  const data=farm();
  const expected={monthly:[4,4,5,11,12,13,14,15,16,1,2,3],quarterly:[13,36,45,6],'half-yearly':[49,51],yearly:[100]};
  for (const [frequency,shares] of Object.entries(expected)) {
    const result=save(data,{frequency});
    assert.equal(result.distribution,'SEASON');
    assert.equal(result.distributionVersion,2);
    assert.equal(result.equal,false);
    assert.deepEqual(result.periods.map(row=>+row.percent),shares);
    assert.deepEqual(sums(result.periods),[100001,100000]);
  }
  data.baseCurrency='KWD';
  data.professional[1].weights=[33333333,66666667,...Array(10).fill(0)];
  const precise=save(data,{amount:'10000.000'});
  assert.deepEqual(precise.periods.slice(3,5).map(row=>row.amount),[3333333,6666667]);
  const doc={kind:'budget-document',code:'PLAN',version:1,...precise};
  let file;
  open({state:{...data,professional:[...data.professional,doc]},download:(_,content)=>{file=JSON.parse(content);}},'acc-bdoc-download','PLAN');
  assert(!file.distribution);
  assert.deepEqual(file.periods.map(p=>p.amount),doc.periods.map(p=>p.amount));
  const manual=normalizeBudgetDocument({code:'COPY',values:{action:'save',account:doc.account,amount:'10000.000',
    from:doc.from,to:doc.to,against:'project',target:'P',equal:false,periods:file.periods.map(row=>({...row,amount:(row.amount/1000).toFixed(3)}))}},data);
  assert.deepEqual(manual.periods,file.periods);
});

test('لا يمكن إدراج قالب معطل أو قديم أو خارج سنته أو بنسب لا تخص أشهر الميزانية',()=>{
  const data=farm();
  const template=data.professional[1];
  assert.deepEqual(budgetTemplates(data,scope.from,scope.to).map(row=>row.code),['SEASON','ALL']);
  assert.deepEqual(budgetTemplates(data,scope.from,'2027-12').map(row=>row.code),['ALL']);
  for (const change of [{to:'2026-12'},{distributionVersion:1},{distribution:'UNKNOWN'},{periods:[]},
    {equal:true},{distributionWeights:weights},{distributionVersion:'2'},{distributionVersion:undefined}])
    assert.throws(()=>save(data,change),FarmError);
  for (const field of ['disabled','deleted']) {
    template[field]=true;
    assert.throws(()=>save(data),FarmError);
    template[field]=false;
  }
  const global={distribution:'ALL',distributionVersion:1};
  assert.throws(()=>save(data,{...global,from:'2026-10',to:'2026-12'}),FarmError);
  assert.deepEqual(save(data,{...global,to:'2027-12',frequency:'yearly'}).periods.map(p=>p.amount),[50001,50000,0]);
  assert.deepEqual(budgetPeriodWeights('2026-10','2027-02','quarterly',weights),[13000000,23000000]);
});

test('تبقى نسخة القالب في المسودة وعند اعتماد الميزانية ومراجعتها بعد تحديث القالب',()=>{
  const data=farm();
  const original={kind:'budget-document',code:'PLAN',version:1,...save(data,{frequency:'quarterly'})};
  data.professional.push(original);
  const template=data.professional[1];
  template.version++;
  template.weights.fill(0);
  template.weights[0]=100000000;
  const updated=save(data,{frequency:'quarterly',distributionVersion:3});
  assert.deepEqual(updated.periods.map(p=>p.amount),[0,100001,0,0]);
  template.disabled=true;
  const approved=save(data,{action:'submit',frequency:'quarterly',amount:'100.00'});
  assert.deepEqual(approved.distributionWeights,weights);
  assert.deepEqual(approved.periods.map(p=>p.amount),[1300,3600,4500,600]);
  Object.assign(original,approved);
  const {record}=budgetCommand({kind:original.kind,code:original.code,version:1,values:{action:'revise'}},data);
  assert.equal(record.status,'draft');
  assert.equal(record.distribution,'SEASON');
  assert.equal(record.distributionVersion,2);
  assert.deepEqual(record.distributionWeights,weights);
  assert.deepEqual(record.periods,approved.periods);
});

test('الرقابة على المصروف الحقيقي تتبع نسخة نسب التوزيع وقت الاعتماد',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000',start='2025-01-01';
  let cookie='';
  async function post(path,body,status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:'POST',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result).slice(0,300));
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return result;
  }
  await post('register',{tenant:'season-docs',username:'owner',name:'مالك',farmName:'بيّاض',
    email:'season-docs@example.test',password:'Temporary-owner-123'},201);
  await post('settings',{start,name:'المزرعة'});
  await post('event',{event:{type:'cost_center',date:start,ref:'CC',name:'الإدارة'}},201);
  const save=(kind,values,prior={},status=200)=>post('accounting/professional',
    {kind,values,code:prior.code ?? '',version:prior.version ?? 0},status);
  const template=(jan,feb)=>({action:'save',name:'شتاء',percentages:[jan,feb,...Array(10).fill(0)]});
  const source=await save('distribution',template(1,99));
  const values={action:'submit',against:'center',target:'CC',from:'2025-01',to:'2025-12',account:'513',amount:'100',
    controls:{actual:{annual:'stop',period:'stop'}},distribution:source.code,distributionVersion:source.version};
  const approved=await save('budget-document',values);
  assert.equal(approved.periods[0].amount,100);
  const edited=await save('distribution',template(50,50),source);
  await save('distribution',{action:'delete'},edited,400);
  await save('budget-document',{...values,account:'515'}, {},400);
  const expense=(ref,date,amount,status)=>post('event',{event:{type:'expense',admin:'yes',party:'الفني',
    costItemId:'electricity',center:'CC',ref,date,amount}},status);
  await expense('JAN',start,'1.01',400);
  await expense('JAN-OK',start,'1.00',201);
  await expense('FEB','2025-02-01','99.00',201);
});
