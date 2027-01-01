import assert from 'node:assert/strict';
import test from 'node:test';
import {
  customDimensionFields, dimensionPayload, dimensionSourceLabel, updateRowDimensions,
} from '../app/accounts/_components/ledger/custom-dimensions.js';
import { applyCustomDimensions, normalizeDimension } from '../lib/custom-dimensions.mjs';
import { dimensionSources } from '../public/dimension-sources.js';

const branches=[{code:'N',name:'شمال'},{code:'S',name:'جنوب'},{code:'X',name:'مغلق',disabled:true}];
const branch={kind:'custom-dimension',documentType:'Branch',code:'AREA',name:'المنطقة',
  options:branches,required:true,defaultRef:'N'};
const company={kind:'company',branches,defaultBranch:'S'};
const state={professional:[company,branch]};
const sf=(name,label,options,value,required)=>({name,label,options,value,required});

test('يتيح محرر البعد القيم المخصصة ويبقي رمز المشروع المحفوظ ويستبعد الحقول غير النشطة',()=>{
  const payload=dimensionPayload({name:'Project Code',required:'yes',optionCode1:' A ',optionName1:' East ',
    optionCode2:'B',optionName2:'West',optionStatus2:'disabled',optionCode3:'',optionName3:'',
    defaultRef:'A',mandatoryForBS:'yes',mandatoryForPL:'no',autoBalance:'no',offsettingAccount:'213'});
  assert.deepEqual(payload,{name:'Project Code',required:true,disabled:false,
    options:[{code:'A',name:'East',disabled:false},{code:'B',name:'West',disabled:true}],
    documentType:'Custom',defaultRef:'A',mandatoryForBS:true,mandatoryForPL:false,
    autoBalance:false,offsettingAccount:''});
  assert.equal(normalizeDimension('PROJECT',payload,{professional:[]}).fieldname,'project_code');
});

test('تُستمد القيم المرجعية من الدليل وحده، ويبقى المصدر المحفوظ ثابتًا عند تعديل الإعدادات',()=>{
  for (const type of dimensionSources) assert.notEqual(dimensionSourceLabel(String,type),type);
  const payload=dimensionPayload({name:'المنطقة',savedDocumentType:'Branch',documentType:'Custom',
    optionCode1:'W',optionName1:'غرب',defaultRef:'S',mandatoryForPL:'yes',
    autoBalance:'yes',offsettingAccount:'113'});
  assert.equal(payload.documentType,'Branch');
  assert(!('options' in payload));
  assert(payload.autoBalance && payload.mandatoryForPL);
  assert.equal(payload.offsettingAccount,'113');
  assert.deepEqual(normalizeDimension('AREA',payload,state).options,branches.map(r=>({...r,disabled:!!r.disabled})));
});

test('يرث بند الفاتورة الفرع ما لم يختر المستخدم قيمة أخرى، وتحتفظ القيود بقيمتها الافتراضية',()=>{
  for (const type of ['sale','purchase']) {
    const [dimension]=customDimensionFields(type,state,sf,String);
    assert.deepEqual(dimension.options.map(row=>row[0]),['N','S']);
    assert.equal(dimension.value,'');
    assert.equal(dimension.required,false);
    assert.match(dimension.emptyLabel,/فرع الفاتورة/);
    assert.equal(applyCustomDimensions({type,branch:'S'},state).dimensions.AREA,'S');
    assert.equal(applyCustomDimensions({type,branch:'S',dimensions:{AREA:'N'}},state).dimensions.AREA,'N');
  }
  const [journal]=customDimensionFields('journal',state,sf,String);
  assert.equal(journal.value,'N');
  assert.equal(journal.required,true);
  const input={name:'row-1-dimension-AREA',options:[{}]};
  const controls={branch:{value:'S'},'dimension-AREA':{value:''}};
  const form={dataset:{},elements:{namedItem:key=>controls[key]},querySelectorAll:()=>[input]};
  updateRowDimensions(form,{state,tr:String});
  assert.equal(input.required,false);
  assert.match(input.options[0].textContent,/جنوب/);
  controls['dimension-AREA']={value:'N',selectedOptions:[{textContent:'شمال'}]};
  updateRowDimensions(form,{state,tr:String});
  assert.match(input.options[0].textContent,/شمال/);
});
