import test from 'node:test';
import assert from 'node:assert/strict';
import { professionalRecord, prepareProfessionalEvent } from '../lib/professional-accounting.mjs';
import { checkDimensionSourceChange } from '../lib/custom-dimensions.mjs';
import { applySetup } from '../lib/professional-setup.mjs';
import { dimensionFieldname, sourceOptions, resolveDimensionSources, dimensionSources } from '../public/dimension-sources.js';

const kind='custom-dimension';
const branches=[{code:'N',name:'North'},{code:'S',name:'South'},{code:'W',name:'West',disabled:true}];
const farm=()=>({professional:[{kind:'company',code:'company',version:1,defaultBranch:'S',branches:structuredClone(branches)}],
  events:[],items:[{code:'F01',name:'Feed',supplier:'Vendor'}],itemGroups:[{code:'feed',name:'Feeds'}],
  barns:[{code:'B',name:'Barn'}],locations:[{code:'MAIN',name:'Warehouse'}],
  units:[{code:'kg',name:'Kg',enabled:false}],costItems:[{code:'CI-0001',name:'Chicks',active:false}]});
const save=(farm,values,code,version=0)=>professionalRecord({kind,values,code,version},farm)?.record;
const zone={documentType:'Branch',name:'Farm - Region',defaultRef:'N'};
const invoice={type:'sale',date:'2026-01-01'};

test('تأتي قيم الأبعاد المرتبطة من أدلة المزرعة دون الحقول الحساسة أو المعرّفات غير الصالحة',()=>{
  const data=farm();
  data.professional.push({kind:'stock-manufacturer',code:'M1',name:'Maker'},{kind:'stock-brand',code:'B1',name:'Brand'});
  data.locations.push({code:'GROUP',isGroup:true},{code:'not/a/code'},{code:'old',deleted:true});
  for (const type of dimensionSources.filter(type=>type!=='Custom')) {
    const options=sourceOptions(data,type);
    assert.equal(options.length,type==='Branch'?3:1);
    assert.equal(options[0].disabled,['UOM','Cost Item'].includes(type));
    assert.deepEqual(Object.keys(options[0]),['code','name','disabled']);
    assert.deepEqual(save(data,{documentType:type,name:type},'D').options,options);
  }
  const empty={professional:[]};
  assert.deepEqual(save(empty,{...zone,defaultRef:''},'BR').options,[]);
  for (const required of ['required','mandatoryForBS','mandatoryForPL','autoBalance'])
    assert.throws(()=>save(empty,{...zone,defaultRef:'',[required]:true},'BR'),/قيمة نشطة/);
});

test('يحفظ البعد نوعه واسم حقله ويتحقق من الأسماء المتكررة والنسخ القديمة',()=>{
  const data=farm();
  assert.equal(dimensionFieldname(zone.name),'farm_region');
  const record=save(data,zone);
  assert.equal(record.code,'farm_region');
  assert.equal(record.fieldname,'farm_region');
  data.professional.push(record);
  assert.equal(save(data,zone,record.code,0),undefined);
  assert.equal(save(data,{action:'toggle',disabled:false},record.code,1),undefined);
  const renamed=save(data,{...zone,name:'المنطقة'},record.code,1);
  assert.equal(renamed.fieldname,record.fieldname);
  assert.equal(renamed.version,2);
  assert.throws(()=>save(data,{...zone,name:'Second'},'BR2'),/مستخدم/);
  assert.throws(()=>save(data,{name:'Farm Region',documentType:'Warehouse'},'WH'),/مستخدم/);
  assert.throws(()=>save(data,{...zone,documentType:'Item'},record.code,1),/لا يمكن تغيير/);
  for (const patch of [{fieldname:'changed'},{options:[{code:'X',name:'External'}]},{defaultRef:'W'},
      {defaultRef:'unlisted'},{mandatoryForBS:1},{company:'other'}])
    assert.throws(()=>save(data,{...zone,...patch},record.code,1));
  for (const type of ['Company','Finance Book','Account','Cost Center','Project','User','Accounting Dimension'])
    assert.throws(()=>save(data,{name:'X',documentType:type},'X'));
});

test('يتقدم اختيار المستخدم على فرع الفاتورة وتبقى القيم التاريخية متاحة بعد التعطيل',()=>{
  const data=farm();
  data.professional.push(save(data,zone,'BR'));
  assert.deepEqual(applySetup(invoice,data).dimensions,{BR:'S'});
  assert.deepEqual(applySetup({...invoice,dimensions:{BR:'N'}},data).dimensions,{BR:'N'});
  assert.deepEqual(applySetup({...invoice,type:'journal'},data).dimensions,{BR:'N'});
  assert.throws(()=>applySetup({...invoice,dimensions:{BR:'W'}},data),/قيمة نشطة/);
  const {event,defaulted}=prepareProfessionalEvent(invoice,data);
  assert(defaulted.includes('dimensions:BR'));
  data.professional[0].defaultBranch='N';
  data.professional[0].branches=[{code:'N',name:'North 2'},{code:'E',name:'East'}];
  const [,record]=resolveDimensionSources(data);
  assert.equal(record.options.find(x=>x.code==='N').name,'North 2');
  assert(record.options.find(x=>x.code==='S').disabled);
  assert.deepEqual(prepareProfessionalEvent(invoice,data,{...event,defaulted}).event.dimensions,{BR:'S'});
  assert.throws(()=>applySetup({...invoice,dimensions:{BR:'S'}},data),/قيمة نشطة/);
  assert.deepEqual(applySetup({...invoice,branch:'E'},data).dimensions,{BR:'E'});
});

test('يقتصر الحساب المقابل على الأصول والالتزامات النشطة مع مراعاة حالة المجموعات',()=>{
  const data=farm();
  data.customAccounts=[{code:'1700',group:'asset',isGroup:true,disabled:true},
    {code:'1701',group:'asset',parent:'1700'}, {code:'1702',group:'asset',frozen:true},
    {code:'1703',group:'liability'}];
  const input={...zone,autoBalance:true,mandatoryForPL:true};
  for (const offsettingAccount of ['113','213','1703']) {
    const rec=save(data,{...input,offsettingAccount},'X');
    assert(rec.mandatoryForPL && !rec.mandatoryForBS && rec.autoBalance);
  }
  for (const offsettingAccount of ['','111','301','519','406','1700','1701','1702','9999'])
    assert.throws(()=>save(data,{...input,offsettingAccount},'X'),/حساب مقابلة/);
  assert.throws(()=>save(data,{...zone,offsettingAccount:'113'},'X'));
});

test('تصون أوامر التفعيل والتعطيل والحذف ارتباطات الموازنة والقيم الافتراضية والمسودات',()=>{
  const data=farm();
  data.professional.push(save(data,zone,'BR'));
  const remove=state=>save(state,{action:'delete'},'BR',1);
  assert(remove(data).deleted);
  const disabled=save(data,{action:'toggle',disabled:true},'BR',1);
  assert(disabled.disabled && disabled.defaultRef==='N' && disabled.version===2);
  assert.equal(save(data,{action:'toggle',disabled:true},'BR',0),undefined);
  assert.throws(()=>checkDimensionSourceChange(data,'Branch','N'),/افتراضية/);
  assert.throws(()=>professionalRecord({kind:'company',code:'company',version:1,
    values:{action:'saveBranch',code:'N',name:'North',original:'N',disabled:true}},data),/افتراضية/);
  for (const key of ['events','salesDrafts','journalDrafts','purchaseDrafts','paymentDrafts','journalEntries','paymentEntries'])
    assert.throws(()=>remove({...data,[key]:[{voided:true,lines:[{dimensions:{BR:'N'}}]}]}),/لا يمكن حذف/);
  const linked=record=>({...data,professional:[...data.professional,record]});
  assert.throws(()=>remove(linked({kind:'sales-tax-template',rows:[{dimensions:{BR:'N'}}]})),/لا يمكن حذف/);
  const plan=linked({kind:'budget-document',status:'submitted',dimension:'BR',target:'S'});
  assert.throws(()=>save(plan,{action:'toggle',disabled:true},'BR',1),/ميزانية/);
  assert.throws(()=>checkDimensionSourceChange(plan,'Branch','S'),/ميزانية/);
  assert.throws(()=>remove(plan),/لا يمكن حذف/);
});
