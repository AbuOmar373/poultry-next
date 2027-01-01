import assert from 'node:assert/strict';
import test from 'node:test';
import { categoryRows, categoryExport } from '../app/accounts/_components/ledger/category-transfer.js';
import { categoryList } from '../app/accounts/_components/ledger/category-directory.js';
import { farmRoute } from '../public/farm-routes.js';
import standard from '../app/accounts/_components/ledger/erp-account-categories.json' with {type:'json'};
import { professionalRecord } from '../lib/professional-accounting.mjs';

const kind='account-category', section='/accounts/settings?desk=professional&section='+kind;
const state={chartOfAccounts:[{code:'111',name:'صندوق'}],professional:[
  {kind,code:'C',name:'نقد',group:'',aliases:['PREV'],accounts:['111'],createdAt:'2025-01-01'},
  {kind,code:'B',name:'الاحتياطيات',group:'equity',disabled:true,accounts:[],createdAt:'2025-02-01'},
  {kind,code:'A',name:'أصول',group:'asset',accounts:[]},
  {kind:'company',code:'company',name:'Company'}]};
const results=query=>categoryList({state,tr:String,params:new URLSearchParams(query)}).map(r=>r.code);

test('يبحث التصنيف في الحسابات المرتبطة والمعرفات القديمة ويصفّي الأنواع والروابط حسب تاريخ الإنشاء',()=>{
  assert.deepEqual(results({}),['B','C','A']);
  assert.deepEqual(results({acStatus:'empty',acOrder:'oldest'}),['A','B']);
  assert.deepEqual(results({acGroup:'any',acSearch:'صُنْدوق',acId:'prev'}),['C']);
  assert.deepEqual(results({acGroup:'asset',acStatus:'disabled'}),[]);
  assert.deepEqual(results({acStatus:'assigned'}),['C']);
  assert.equal(state.professional[0].code,'C');
});

test('يحافظ المسار على معاملات التصنيف في قسمه ويحذف القيم الدخيلة',()=>{
  const input={acCode:'علف-5',acGroup:'asset',acStatus:'active',acOrder:'group',acSearch:'نقد',acPage:'2',acId:'AB'};
  const route=farmRoute(section+'&'+new URLSearchParams(input));
  for (const [key,value] of Object.entries(input)) assert.equal(route.params.get(key),value);
  for (const path of [section+'&acCode=../test&acGroup=anywhere&acStatus=test&acOrder=random&acPage=-1&acSearch=a%0Ab',
    section.replace(kind,'company')+'&acCode=AB',section+'&mode=training&acCode=AB']) {
    assert(![...farmRoute(path).params.keys()].some(k=>k.startsWith('ac')));
  }
});

test('يتفق استيراد JSON وCSV مع قالب ERPNext ويمنع التكرار أو إدخال روابط من الملف',()=>{
  const result=categoryRows(JSON.stringify(standard));
  assert.equal(result.length,29);
  const setup=data=>professionalRecord({kind,code:'import',version:0,values:{action:'import',rows:result}},data);
  const {record,related,imported}=setup(state);
  assert.equal(imported,29);
  assert.equal(setup({professional:[record,...related]}).skipped,29);
  assert.deepEqual(categoryRows('Account Category Name,Root Type,Description\n"Sales, local",Income,"A ""quote"""'),
    [{account_category_name:'Sales, local',root_type:'Income',description:'A "quote"'}]);
  const csv=categoryExport({csv:(_,header,rows)=>[header,...rows].map(row=>row.join(',')).join('\n')},[state.professional[0]]);
  assert.equal(categoryRows(csv)[0].root_type,'');
  for (const data of ['[]','null','[{bad}]','[{"account_category_name":"N","accounts":["111"]}]',
    'account_category_name,root_type\nINVALID,unknown','account_category_name,root_type\nInvalid']) {
    assert.throws(()=>categoryRows(data),/راجع ملف/);
  }
});
