import assert from 'node:assert/strict';
import test from 'node:test';
import {distributionTargetCommand} from '../lib/distribution-target.mjs';
import {distributionFields} from '../lib/monthly-distribution.mjs';
import {normalizeSetup} from '../lib/professional-setup.mjs';
import {FarmError} from '../lib/engine.mjs';
import {currencyLocked} from '../public/base-currency.js';
import {distributionLinks} from '../public/monthly-distribution.js';
import {targetLinks,targetPeriods,payload} from '../app/accounts/_components/ledger/distribution-target.js';

const kind='distribution-target';
const year={kind:'fiscal-year',code:'FY',from:'2025-11',to:'2026-10',name:'2025/2026'};
const template={kind:'distribution',code:'WINTER',version:2,fiscalYear:'FY',name:'شتاء',
  weights:[50,30,20,0,0,0,0,0,0,0,0,0].map(v=>v*1000000)};
const other={...template,code:'ALT',fiscalYear:'',version:1};
const data=()=>({baseCurrency:'KWD',professional:[year,template,other],itemGroups:[{code:'feed'}]});
const values={action:'save',distribution:template.code,distributionVersion:2,scope:'salesPerson',name:'Zaid',
  fiscalYear:year.code,itemGroup:'',amount:'12.345',quantity:'7.001'};
const save=(state,patch={},row={})=>distributionTargetCommand({kind,code:row.code ?? '',version:row.version ?? 0,
  values:{...values,...patch}},state);
const remove=(state,row)=>distributionTargetCommand({kind,code:row.code,version:row.version,values:{action:'delete'}},state);

test('تفرد أهداف المبيعات لكل اسم وسنة ومجموعة في جميع قوالب التوزيع',()=>{
  const state=data();
  for (const scope of ['salesPerson','salesPartner','territory']) {
    const {record}=save(state,{scope});
    assert.equal(record.amount,12345);
    assert.equal(record.quantity,7001);
    state.professional.push(record);
    assert.throws(()=>save(state,{scope,name:'  ZAID ',distribution:'ALT',distributionVersion:1}),FarmError);
    state.professional.push(save(state,{scope,itemGroup:'feed',quantity:''}).record);
    assert.throws(()=>save(state,{scope,itemGroup:'feed'}),FarmError);
  }
  assert.equal(distributionLinks(state,template.code).length,6);
  assert(currencyLocked(state));
  const html=targetLinks({state,tr:String,btn:(name,action,ref)=>[name,action,ref].join('/')},template);
  assert.equal(html.match(/ · 2\/acc-mdtarget-list-\w+\/WINTER/g).length,3);
});

test('الأهداف تقبل كمية أو مبلغًا وتمنع القيم السالبة والروابط غير الصالحة',()=>{
  const state=data();
  assert.equal(save(state,{amount:''}).record.amount,0);
  assert.equal(save(state,{quantity:''}).record.quantity,0);
  for (const patch of [{amount:-1},{quantity:-1},{quantity:'1.0012'},{amount:'2.0031'},
    {amount:'0',quantity:''},{scope:'other'},{name:' '},{name:'a//b'},{itemGroup:'missing'},
    {fiscalYear:'missing'},{distribution:'missing'},{deleted:true}]) {
    assert.throws(()=>save(state,patch),FarmError);
  }
  assert.equal(save(state,{distributionVersion:1}),null);
  const short={...year,code:'SHORT',from:'2026-07',to:'2026-09'};
  state.professional.push(short,{...template,code:'OFF',disabled:true});
  assert.throws(()=>save(state,{fiscalYear:'SHORT'}),FarmError);
  assert.throws(()=>save(state,{fiscalYear:'SHORT',distribution:'ALT',distributionVersion:1}),FarmError);
  assert.throws(()=>save(state,{distribution:'OFF'}),FarmError);
  assert.throws(()=>save({...state,baseCurrency:'SAR'}),FarmError);
});

test('تعديل هدف ونقله إلى توزيع آخر ثم حذفه مع منع الحفظ المتزامن',()=>{
  const state=data();
  const first=save(state).record;
  state.professional.push(first);
  const second=save(state,{distribution:'ALT',distributionVersion:1},first).record;
  state.professional[state.professional.indexOf(first)]=second;
  assert.equal(second.version,2);
  assert.equal(save(state,{},first),null);
  assert.equal(remove(state,first),null);
  assert.equal(distributionLinks(state,'WINTER').length,0);
  assert.equal(distributionLinks(state,'ALT').length,1);
  const [url,body]=payload({dataset:{code:second.code,version:'2'},id:'acc-mdtarget-delete'},{});
  assert.equal(url,'accounting/professional');
  state.professional[state.professional.indexOf(second)]=distributionTargetCommand(body,state).record;
  assert.equal(distributionLinks(state,'ALT').length,0);
  assert.equal(currencyLocked(state),false);
  assert.throws(()=>save(state,{},{...second,version:3}),FarmError);
  assert.equal(save(state).record.version,1);
});

test('التجميع عبر نهاية السنة يحافظ على دقة كمية الهدف وقيمته حتى مع القوالب السابقة',()=>{
  for (const doc of [template,{percentages:template.weights.map(w=>w/10000)}]) {
    const months=targetPeriods(doc,year,12345,7001,'monthly');
    assert.equal(months.length,12);
    assert.deepEqual(months[2],{from:'2026-01',to:'2026-01',amount:6173,quantity:3501});
    for (const [period,count] of [['quarterly',4],['half-yearly',2],['yearly',1]]) {
      const rows=targetPeriods(doc,year,12345,7001,period);
      assert.equal(rows.length,count);
      assert.equal(rows.reduce((n,r)=>n+r.amount,0),12345);
      assert.equal(rows.reduce((n,r)=>n+r.quantity,0),7001);
      if (period==='quarterly')
        assert.deepEqual(rows[0],{from:'2025-11',to:'2026-01',amount:6173,quantity:3501});
    }
  }
});

test('الهدف المرتبط بسنة قصيرة يمنع إلغاء نسب أشهره أو تغيير حدود السنة أو حذف القالب',()=>{
  const state=data();
  const short={...year,code:'SHORT',from:'2027-01',to:'2027-02'};
  state.professional.push(short);
  const row=save(state,{fiscalYear:short.code,distribution:other.code,distributionVersion:1,amount:''}).record;
  state.professional.push(row);
  assert.equal(currencyLocked(state),false);
  assert.throws(()=>distributionFields(other.code,{action:'delete'},state),FarmError);
  assert.throws(()=>distributionFields(other.code,{name:other.name,percentages:[0,0,100,0,0,0,0,0,0,0,0,0]},state),FarmError);
  assert.throws(()=>normalizeSetup({...short,values:{name:short.name,from:short.from,to:'2027-03'}},state),FarmError);
  assert.deepEqual(targetPeriods(other,short,0,7001,'yearly'),[{from:'2027-01',to:'2027-02',quantity:7001,amount:0}]);
});
