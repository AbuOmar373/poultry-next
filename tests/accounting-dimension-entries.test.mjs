import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

const date='2025-01-01';
const values={name:'القسم',options:[{code:'A',name:'تربية'},{code:'B',name:'إنتاج'}]};
const dimensions={Dept:'A'};
const voucher=(ref,dr,cr)=>({type:'journal',date,ref,note:'إيراد',
  lines:[{account:'111',debit:'1.03',dimensions:dr},{account:'406',credit:'1.03',dimensions:cr}]});

async function client(tenant) {
  const {handle}=await import('../lib/server.mjs');
  const origin='http://localhost:3000';
  let cookie='';
  async function api(path,body,status=200) {
    const res=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json','X-Farm-Language':'ar'},
    }));
    const data=await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(data).slice(0,200));
    if (res.headers.has('set-cookie')) cookie=res.headers.get('set-cookie').split(';')[0];
    return data;
  }
  await api('register',{tenant,username:'owner',name:'مالك',farmName:tenant,
    email:tenant+'@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{name:'مزرعة',start:date});
  const save=(version,fields,status)=>api('accounting/professional',{kind:'custom-dimension',code:'Dept',
    version,values:fields.action?fields:{...values,...fields}},status);
  const state=()=>api('state?month=2025-01');
  const post=(event,status=201)=>api('event',{event},status);
  return {api,save,state,post};
}

test('الترحيل من واجهة بيّاض مع تعريفات الأبعاد المحاسبية',async t=>{
  await isolate(t);
  await t.test('يفرض البعد على أسطر قائمة الدخل أو المركز المالي فقط ويتراجع عن المستند كاملًا',async()=>{
    const {save,state,post}=await client('dimension-mandatory');
    await post(voucher('OLD'));
    await save(0,{mandatoryForPL:true});
    await post(voucher('INCOME',undefined,dimensions));
    assert.match((await post(voucher('BAD1',dimensions),400)).error,/406/);
    const purchase={date,type:'purchase',ref:'PO',party:'المورد',location:'MAIN',item:'F01',price:'4',qty:'1'};
    await post(purchase);
    await save(1,{mandatoryForPL:false,mandatoryForBS:true});
    assert.match((await post({...purchase,ref:'BAD2'},400)).error,/121|211/);
    await post(voucher('CASH',dimensions));
    assert.match((await post(voucher('BAD3',undefined,dimensions),400)).error,/111/);
    const result=await state();
    assert.deepEqual(result.events.map(e=>e.ref),['OLD','INCOME','PO','CASH']);
    assert.equal(result.balances['121'],400);
    assert.equal(result.balances['111'],309);
  });

  await t.test('تبقى الافتراضيات وقيود المقابلة ثابتة عند إعادة الإرسال وتغيير الإعدادات والعكس',async()=>{
    const {api,save,state,post}=await client('dimension-offsets');
    const account=await api('master',{kind:'account',value:{name:'مقابلة الأقسام',code:'283',group:'liability'}},201);
    const change=fields=>api('master',{kind:'account',originalCode:'283',value:{...fields,version:account.version}},400);
    const settings={defaultRef:'A',mandatoryForPL:true,mandatoryForBS:true,autoBalance:true,offsettingAccount:'283'};
    await save(0,settings);
    await change({disabled:true});
    await change({frozen:true});
    await change({remove:true});
    const journal=voucher('J',undefined,{Dept:'B'});
    await post({...journal,postedDimensionOffsets:[{code:'Dept',account:'111'}]},400);
    await post(journal);
    const before=await state();
    assert.deepEqual(before.events[0].dimensions,dimensions);
    assert.deepEqual(before.events[0].postedDimensionOffsets,[{code:'Dept',account:'283'}]);
    const lines=before.journal[0].lines;
    assert.deepEqual(lines.map(l=>[l.account,l.debit,l.credit]),[
      ['111',103,0],['406',0,103],['283',0,103],['283',103,0],
    ]);
    assert.equal(before.balances['283'],0);
    await save(1,{...settings,defaultRef:'B',offsettingAccount:'113'});
    await change({remove:true});
    assert((await post(journal)).alreadySaved);
    assert.deepEqual((await state()).journal,before.journal);
    await save(2,{action:'toggle',disabled:true});
    await post(voucher('PLAIN'));
    await post({type:'reverse_journal',ref:'REV',journalRef:'J',note:'عكس',date:'2025-01-02'});
    const after=await state();
    assert.equal(after.journal.find(row=>row.ref==='PLAIN').lines.length,2);
    assert.deepEqual(after.journal.find(row=>row.ref==='REV').lines,
      lines.map(({debit,credit,...line})=>({...line,debit:credit,credit:debit})));
    assert.equal(after.balances['283'],0);
    await save(3,{action:'delete'},400);
  });

  await t.test('تبقى سطور المقابلة في أرشيف الإلغاء فقط مع إلغاء أثرها من الأرصدة',async()=>{
    const {api,save,state,post}=await client('dimension-cancel');
    await save(0,{autoBalance:true,offsettingAccount:'113'});
    await post(voucher('J',dimensions,{Dept:'B'}));
    const before=await state();
    assert.equal(before.journal[0].lines.length,4);
    await save(1,{autoBalance:false});
    await api('void',{ref:'J',reason:'تصحيح'});
    const after=await state();
    assert.deepEqual(after.journal,[]);
    assert.deepEqual(after.cancelledLedger[0].lines,before.journal[0].lines);
    assert.equal(after.balances['113'],0);
    assert.equal(after.balances['111'],0);
    await save(2,{action:'delete'},400);
  });
});
