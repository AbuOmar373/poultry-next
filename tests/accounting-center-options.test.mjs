import assert from 'node:assert/strict';
import test from 'node:test';
import {enabledCenter, postingCenterOptions} from '../public/center-options.js';
import {validTargets} from '../public/bank-rules.js';
import {setupFields} from '../app/accounts/_components/ledger/templates.js';
import {branchFields, companyFields} from '../app/accounts/_components/ledger/company-fields.js';
import {rowDimensionFields, scopeLabel, updateRowDimensions} from '../app/accounts/_components/ledger/custom-dimensions.js';
import {open} from '../app/accounts/_components/ledger/professional-setup.js';
import {itemAccounting} from '../app/items/_components/item-accounting.js';

const center=(ref,props={})=>({type:'cost_center',name:ref,ref,...props});
const state={
  setup:[
    center('GROUP',{isGroup:true}),center('CC1',{name:'الإنتاج',centerNumber:'010'}),
    center('OLD',{disabled:true,name:'الفرع القديم'}),center('MERGED',{mergedInto:'CC1'}),
    center('VOID',{voided:true}),center('CC2',{name:'التعبئة'}),
    {type:'finance_book',name:'دفتر',ref:'BOOK'},
  ],
  professional:[
    {kind:'dimension',code:'center',defaultRef:'OLD',required:true},
    {kind:'company',branches:[{code:'A',name:'الفرع',center:'CC1'}],defaultBranch:'A'},
  ],
  chartOfAccounts:[{code:'510',manual:true}],items:[],locations:[],
};
const choices=[['CC1','010 - الإنتاج · CC1'],['CC2','التعبئة · CC2']];
const sf=(name,label,options,value,required)=>({name,label,options,value,required});
const ctx={tr:String,E:String,state,sf};

test('تُقبل المجموعة للميزانية دون الترحيل وتبقى أسماء المراكز السابقة متاحة لعرض القيود',()=>{
  assert.deepEqual(state.setup.filter(enabledCenter).map(c=>c.ref),['GROUP','CC1','CC2']);
  assert.deepEqual(postingCenterOptions(state),choices);
  assert.equal(scopeLabel(state,{center:'OLD'},{}),'الفرع القديم');
  for(const row of state.setup) {
    const rule={kind:'journal',lines:[{account:'510',center:row.ref}]};
    assert.equal(validTargets(rule,state),['CC1','CC2'].includes(row.ref));
  }
});

test('تستخدم الفواتير والسندات والقيود المركز المرجعي النشط في الرأس والبنود وتعرض رقمه',()=>{
  for (const type of ['sale','purchase','journal','expense','pay','receive','asset','asset_add','flock','dispose']) {
    const field=setupFields(type,ctx).find(f=>f.name==='center');
    assert.deepEqual(field.options,choices,type);
    assert.equal(field.value,['sale','purchase'].includes(type)?'CC1':'',type);
  }
  const fields=[];
  rowDimensionFields({...ctx,field:f=>fields.push(f)},3);
  assert.deepEqual(fields.find(f=>f.name==='row-3-center').options,choices);
  assert.deepEqual(fields.find(f=>f.name==='row-3-book').options,[['BOOK','دفتر · BOOK']]);
  const input={name:'row-3-center',options:[{}]};
  updateRowDimensions({id:'acc-journal',dataset:{},elements:{namedItem:()=>null},querySelectorAll:()=>[input]},ctx);
  assert.equal(input.required,true);
});

test('لا يعيد تحرير الشركة أو الفرع أو البعد مركزًا معطّلًا إلى قائمة الاختيار',()=>{
  const company={roundOffCostCenter:'OLD',depreciationCostCenter:'CC1'};
  const fields=companyFields(ctx,'accounts',company,true).flatMap(group=>group.fields);
  for (const name of ['costCenter','roundOffCostCenter','depreciationCostCenter']) {
    const field=fields.find(f=>f.name===name);
    assert.deepEqual(field.options,choices);
    assert.equal(field.value,name==='depreciationCostCenter'?'CC1':'');
  }
  assert.deepEqual(branchFields(ctx,{center:'OLD'}).find(f=>f.name==='center').options,choices);
  let dimension;
  open({...ctx,tf:sf,dialog:()=>{},formHTML:(_,fields)=>{dimension=fields.find(f=>f.name==='defaultRef');}},
    'acc-pconfig-dimension','center');
  assert.deepEqual(dimension.options,choices);
});

test('يختار الصنف من المراكز النشطة للبيع والشراء دون إعادة المركز المدمج',()=>{
  const fields=[];
  itemAccounting({itemDefaults:[{buyingCostCenter:'OLD',sellingCostCenter:'MERGED'}]},state,
    {...ctx,field:f=>fields.push(f),I:String,check:String,section:String});
  for (const name of ['buyingCostCenter','sellingCostCenter'])
    assert.deepEqual(fields.find(f=>f.name===name).options,choices);
});
