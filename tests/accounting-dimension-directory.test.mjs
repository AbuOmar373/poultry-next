import assert from 'node:assert/strict';
import test from 'node:test';
import { dimensionList,dimensionUsage } from '../app/accounts/_components/ledger/dimension-directory.js';
import { farmRoute } from '../public/farm-routes.js';

const kind='custom-dimension', section='/accounts/settings?desk=professional&section=accounting-dimension';
const zone={kind,code:'AREA',name:'Area 10',options:[{code:'N',name:'شمال'},{code:'S',name:'جنوب'}]};
const state={professional:[zone,{kind:'company',name:'Farm'},
  {kind,name:'Area 2',code:'BR',documentType:'Branch',options:[],disabled:true,createdAt:'2026-06-01'},
  {kind,name:'Area 3',code:'LOC',documentType:'Warehouse',options:[],createdAt:'2026-07-01'}]};
const results=query=>dimensionList({state,tr:x=>x,params:new URLSearchParams(query)}).map(row=>row.code);

test('يجمع دليل الأبعاد فلاتر المصدر والحالة والبحث بالقيمة ويفرز الأسماء والتواريخ',()=>{
  assert.deepEqual(results({adSearch:'شمال',adType:'Custom'}),['AREA']);
  assert.deepEqual(results({adSearch:'شمال',adStatus:'disabled'}),[]);
  assert.deepEqual(results({adSearch:'الفرع',adStatus:'disabled'}),['BR']);
  assert.deepEqual(results({adOrder:'asc'}),['BR','LOC','AREA']);
  assert.deepEqual(results({adOrder:'desc',adStatus:'active'}),['AREA','LOC']);
  assert.deepEqual(results({adOrder:'newest'}),['LOC','BR','AREA']);
  assert.equal(state.professional[0],zone);
});

test('لا يكرر عدد السندات عند تناوب قيم البعد ويتبع حركة الشهر المحدد',()=>{
  const journal=[
    {ref:'A',dimensions:{AREA:'N'},lines:[{debit:107},{credit:77,dimensions:{AREA:'S'}},{credit:30}]},
    {ref:'B',dimensions:{AREA:'S'},lines:[{debit:10},{credit:10}]},
    {ref:'OLD',dimensions:{AREA:'N'},lines:[{debit:77},{credit:77}]},
  ];
  const usage=dimensionUsage({state:{journal},periodRows:rows=>rows.slice(0,2)},zone);
  assert.deepEqual(usage.get('N'),{refs:new Set(['A']),debit:107,credit:30});
  assert.deepEqual(usage.get('S'),{refs:new Set(['A','B']),debit:10,credit:87});
});

test('تستعيد روابط البعد الحقول المسموحة في قسمها فقط',()=>{
  const query='&adCode=AREA&adSearch=%20North%20&adType=Item+Group&adStatus=active&adOrder=newest';
  const params=farmRoute(section+query).params;
  assert.equal(params.get('adCode'),'AREA');
  assert.equal(params.get('adSearch'),'North');
  assert.equal(params.get('adType'),'Item Group');
  assert.equal(params.get('adStatus'),'active');
  assert.equal(params.get('adOrder'),'newest');
  for (const url of [section+'&adCode=../X&adSearch=a%0Ab&adType=Company&adStatus=deleted&adOrder=random',
    section.replace('accounting-dimension','company')+query,section+query+'&mode=training']) {
    assert.deepEqual([...farmRoute(url).params.keys()].filter(k=>k.startsWith('ad')),[]);
  }
});
