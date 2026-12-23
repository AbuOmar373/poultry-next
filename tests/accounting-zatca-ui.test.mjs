import test from 'node:test';
import assert from 'node:assert/strict';
import { open, payload, render } from '../public/accounting-tax.js';

function screen() {
  const lines = [
    {item:'F01',qty:'3',stockQty:'60',uom:'كيس علف 20 كجم',taxRate:'15'},
    {item:'F02',qty:'1',taxRate:'0'},
  ];
  const invoices = [{ref:'SALE',side:'ar',total:4700,party:'المشتري',lines}];
  const notes = [
    {ref:'CR',invoice:'SALE',type:'credit_note',side:'ar',lineNo:2,total:200},
    {ref:'DR',invoice:'SALE',type:'debit_note',side:'ar',lineNo:1,total:230},
    {ref:'SUPPLIER',invoice:'PO',type:'credit_note',side:'ap',lineNo:1,total:200},
  ];
  const events = [{...invoices[0],type:'sale'},...notes.map(n=>({...n,note:'تصحيح'}))]
    .map(e=>({...e,date:'2026-01-01'}));
  const state = {
    items:[{code:'F01',name:'علف بادئ',unit:'كجم'},{code:'F02',name:'علف نامي',unit:'كجم'}],
    units:[{code:'kg',name:'كجم',commonCode:'KGM'},{code:'feedBag20',name:'كيس علف 20 كجم'}],
    invoices,notes,events,returns:[],collections:{electronic:[]},taxDocuments:{rows:[]},
  };
  const id = s=>s;
  const ctx = {
    state,tr:id,E:String,M:String,F:String,view:'e-invoicing',eventBtn:id,link:id,panel:(_,__,body)=>body,
    btn:(_,action,ref)=>action+' '+ref,table:(_,rows)=>JSON.stringify(rows),field:f=>f.name+'='+f.value+' '+(f.help || ''),
    tf:(name,_,value)=>({name,value}),sf:(name,_,options,value,required,help)=>({name,value,help}),
    formHTML:(action,fields,extra,attrs)=>({action,fields,extra,attrs}),
    dialog:(title,_,body)=>{ctx.modal={title,body};},
  };
  return ctx;
}

test('Fiscal form captures only per-line descriptions, units and VAT basis, using the entered units',() => {
  const ctx = screen();
  open(ctx,'acc-tax-simplified','SALE');
  const {body:{extra,attrs}} = ctx.modal;
  assert.match(attrs,/data-lines="2"/);
  assert.match(extra,/description1=علف بادئ/);
  assert.match(extra,/unitCode1=XBG 3 كيس علف 20 كجم/);
  assert.match(extra,/unitCode2=KGM 1 كجم/);
  assert.doesNotMatch(extra,/exemptionCode1/);
  assert.match(extra,/exemptionCode2/);
  const [path,data] = payload({id:'acc-tax-simplified',dataset:{lines:'2',ref:'SALE'}},{
    description1:'علف',unitCode1:'XBG',qty1:900,net1:100,description2:'توريد',unitCode2:'KGM',
    exemptionCode2:'VATEX-SA-35',exemptionReason2:'سبب',paymentCode:'30',
  });
  assert.equal(path,'accounting/tax-draft');
  assert.equal(data.ref,'SALE');
  assert.equal(data.paymentCode,'30');
  assert.deepEqual(JSON.parse(JSON.stringify(data.lines)),[
    {lineNo:1,description:'علف',unitCode:'XBG'},
    {lineNo:2,description:'توريد',unitCode:'KGM',exemptionCode:'VATEX-SA-35',exemptionReason:'سبب'},
  ]);
});

test('Only accepted sales make value notes available and the dialog identifies the original line',() => {
  const ctx = screen();
  ctx.state.taxDocuments.rows.push({ref:'SALE',status:'ready',uuid:'1'});
  const ready = render(ctx);
  assert.match(ready,/أكمل اعتماد أو إبلاغ/);
  assert.doesNotMatch(ready,/acc-tax-debit|acc-tax-credit|SUPPLIER/);
  open(ctx,'acc-tax-debit','DR');
  assert.equal(ctx.modal,undefined);
  ctx.state.taxDocuments.rows[0].status = 'reported';
  const accepted = render(ctx);
  assert.match(accepted,/acc-tax-debit DR/);
  assert.match(accepted,/acc-tax-credit CR/);
  for (const [action,ref,title,no] of [['acc-tax-debit','DR','إشعار مدين',1],['acc-tax-credit','CR','إشعار دائن',2]]) {
    open(ctx,action,ref);
    assert.equal(ctx.modal.title,title);
    assert.deepEqual(ctx.modal.body.fields.map(field=>field.name),['paymentCode']);
    assert.ok(ctx.modal.body.extra.includes('SALE · رقم البند '+no+' · تصحيح'));
  }
});
