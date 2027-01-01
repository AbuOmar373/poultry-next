import assert from 'node:assert/strict';
import test from 'node:test';
import {isolate} from './fixtures/isolate.mjs';
import {setupFields} from '../app/accounts/_components/ledger/templates.js';
import {invoicePrint} from '../app/accounts/_components/invoices/print.js';
import {branchWarehouse,suggestBranchCenter,suggestWarehouse} from '../public/invoice-branch.js';

const date='2025-01-01';
const branch={code:'WEST',name:'West',center:'C1',warehouse:'MAIN',address:'First address',email:'west@example.test',
  phone:'+966110001122',primary:true,disabled:false};

test('يعرض المحرر الفروع النشطة ويترك مركز التكلفة والمستودع المختارين يدويًا دون تغيير',()=>{
  const profile={kind:'company',defaultBranch:'WEST',defaultWarehouse:'SHOP',branches:[
    branch,{code:'NEW',name:'New',warehouse:'NEW_STORE',center:'C2'},{code:'OLD',disabled:true}]};
  const state={professional:[profile],setup:['C1','C2'].map(ref=>({type:'cost_center',ref,name:ref})),locations:[{code:'MAIN'}]};
  for(const type of ['sale','purchase']) {
    const fields=setupFields(type,{state,tr:String,sf:(name,label,options,value)=>({name,label,options,value,dataset:{}})});
    const map=Object.fromEntries(fields.map(f=>[f.name,f]));
    assert.equal(map.branch.value,'WEST');
    assert.deepEqual(map.branch.options.map(([ref])=>ref),['WEST','NEW']);
    assert.equal(map.center.value,'C1');
    const store={value:'',dataset:{}};
    map.center.options=map.center.options.map(([value])=>({value}));
    map.branch.value='NEW';
    suggestBranchCenter(state,map);
    suggestWarehouse(state,map.branch.value,store);
    assert.equal(map.center.value,'C2');
    assert.equal(store.value,'NEW_STORE');
    map.center.dataset.manualCenter=store.dataset.manualLocation='yes';
    map.branch.value='WEST';
    suggestBranchCenter(state,map);
    suggestWarehouse(state,map.branch.value,store);
    assert.equal(map.center.value,'C2');
    assert.equal(store.value,'NEW_STORE');
  }
  profile.defaultBranch='';
  assert.equal(branchWarehouse(state,''),'SHOP');
  assert.equal(branchWarehouse(state,'',{defaultLocation:'ITEM'}),'ITEM');
  assert.equal(branchWarehouse(state,'WEST',{defaultLocation:'ITEM'}),'MAIN');
});

test('تحفظ المسودات الفرع وترحّل بياناته المطبوعة ويبقى تكرار الفاتورة مطابقًا بعد تعطيله',async t=>{
  await isolate(t);
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  const api=async(path,body,status=200)=>{
    const response=await handle(new Request(origin+'/api/'+path,{method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'}}));
    const data=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data).slice(0,230));
    if(response.headers.has('set-cookie')) cookie=response.headers.get('set-cookie').split(';')[0];
    return data;
  };
  const configure=(version,values)=>api('accounting/professional',{kind:'company',code:'company',version,values});
  const post=(event,status=201)=>api('event',{event},status);
  const state=()=>api('state?month=2025-01');
  await api('register',{tenant:'company-branch',farmName:'Farm',username:'owner',name:'Owner',
    email:'company-branch@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{start:date,name:'Farm'});
  await post({date,type:'purchase',ref:'NO_PROFILE',branch:'UNKNOWN',party:'Supplier',item:'F01',location:'MAIN',qty:'1',price:'2'},400);
  await configure(0,{name:'Farm',abbr:'HQ',address:'Main address'});
  for(const ref of ['C1','C2']) await post({type:'cost_center',ref,name:ref,date});
  await configure(1,{...branch,action:'saveBranch'});
  const goods={item:'F01',location:'MAIN',qty:'1',price:'2'};
  const purchase={type:'purchase',date,ref:'AUTO',party:'Supplier',...goods,qty:'5',location:undefined};
  await post(purchase);
  const lines={type:'purchase',date,ref:'LINES',party:'Supplier',lines:[{...goods,location:undefined},goods]};
  await post(lines);
  for(const [kind,type] of [['purchase','purchase'],['sales','sale']]) {
    const path='accounting/'+kind+'-draft';
    const event={date,type,ref:type.toUpperCase(),party:'Party',branch:'WEST',center:'C2',lines:[{...goods,product:'item'}]};
    await api(path,{action:'save',event:{...event,branch:'OTHER'},version:0},400);
    const draft=await api(path,{action:'save',event,version:0},201);
    assert.equal(draft.branch,'WEST');
    const edited=await api(path,{action:'save',originalRef:draft.ref,version:draft.version,event:{...event,note:'Edit'}});
    await api(path,{action:'submit',originalRef:draft.ref,version:edited.version},201);
  }
  await configure(2,{...branch,action:'saveBranch',original:'WEST',name:'Renamed',address:'Second address',primary:false,disabled:true});
  await post({...purchase,ref:'NO',branch:'WEST'},400);
  await post({...purchase,ref:'MISSING',branch:'UNKNOWN'},400);
  const retry=await post(purchase);
  assert.equal(retry.alreadySaved,true);
  assert.equal((await post(lines)).alreadySaved,true);
  const data=await state();
  const docs=data.events.filter(e=>e.postedCompany);
  assert.equal(docs.length,4);
  for(const event of docs) {
    assert.equal(event.branch,'WEST');
    assert.equal(event.center,['AUTO','LINES'].includes(event.ref)?'C1':'C2');
    for (const line of event.lines || [event]) assert.equal(line.location,'MAIN');
    const printed=invoicePrint({month:data.month,state:data,TYPE:{sale:'Sale',purchase:'Purchase'},today:()=>date,tr:String,M:String,F:String,E:String,
      pill:String,table:()=>'',list:()=>''},event.ref);
    for(const value of [branch.name,branch.address,branch.phone,branch.email]) assert(printed.includes(value),value);
    assert(!printed.includes('Second address'));
  }
});
