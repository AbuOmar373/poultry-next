import test from 'node:test';
import assert from 'node:assert/strict';
import { requireTaxUnit, submitTaxDocument, taxParty, taxUnit } from '../lib/zatca-gateway.mjs';

const issuer = {name:'مزرعة التجربة',vat:'310000000000003',crn:'1234567890',
  street:'الحديقة',building:'1000',district:'الشمال',city:'الرياض',postalCode:'12000'};
const unit = (tenant='farm1') => ({
  tenant,mode:'live',environment:'core',
  issuer,initialCounter:0,deviceId:'EGS-'+tenant,binarySecurityToken:'FAKE-BST-'+tenant,secret:'FAKE-SECRET-'+tenant,
  sdk:{command:'/test/fatoora',config:'/test/'+tenant+'.json'},
});
const sample = {kind:'simplified',uuid:'52a3fb13-24b3-4e36-99cb-dc9b48ebfb84',
  xml:'<TEST>فاتورة غير صالحة</TEST>',invoice_hash:Buffer.alloc(32,17).toString('base64')};
const auth = u => Buffer.from(u.binarySecurityToken+':'+u.secret).toString('base64');
const pass = {status:'PASS',errorMessages:[],warningMessages:[]};
const accepted = {reportingStatus:'REPORTED',validationResults:pass};
const submit = (status,body,row=sample) =>
  submitTaxDocument(unit(),row,async()=>Response.json(body,{status}));

test('Bind each issuer, EGS, certificate and SDK profile to a single live farm',t=>{
  const previous = process.env.FARM_ZATCA_UNITS;
  t.after(()=>{
    if (previous === undefined) delete process.env.FARM_ZATCA_UNITS;
    else process.env.FARM_ZATCA_UNITS = previous;
  });
  const configure = (...units)=>{process.env.FARM_ZATCA_UNITS = JSON.stringify(units);};
  const live = unit(), second = unit('farm2');
  configure(live,second);
  assert.deepEqual(requireTaxUnit('farm1','live'),live);
  assert.deepEqual(requireTaxUnit('farm2','live'),second);
  assert.throws(()=>requireTaxUnit('farm3','live'));
  configure({...live,mode:'demo',environment:'simulation'});
  assert.equal(taxUnit('farm1','demo'),null);
  assert.equal(taxUnit('farm1','live'),null);
  assert.deepEqual(taxParty({...issuer,name:'  '+issuer.name+' ',secret:'discard'}),issuer);
  for (const bad of [
    {environment:'simulation'}, {mode:'demo'}, {issuer:{...issuer,crn:''}}, {deviceId:''}, {binarySecurityToken:'line\nbreak'},
    {secret:' '}, {sdk:{...live.sdk,command:'./fatoora'}}, {sdk:{...live.sdk,config:'relative'}},
    {sdk:{...live.sdk,home:'relative'}}, {initialCounter:-1}, {initialCounter:0.5}, {initialCounter:2147483647},
    {initialCounter:3,previousHash:'not-a-sha256-digest'},
  ]) {
    configure({...live,...bad});
    assert.equal(taxUnit('farm1','live'),null);
  }
  for (const other of [live,{...second,deviceId:live.deviceId},{...second,sdk:live.sdk},
    {...second,binarySecurityToken:live.binarySecurityToken}]) {
    configure(live,other);
    assert.equal(taxUnit('farm1','live'),null);
  }
  configure({...live,initialCounter:33,previousHash:sample.invoice_hash});
  assert.equal(requireTaxUnit('farm1','live').previousHash,sample.invoice_hash);
  process.env.FARM_ZATCA_UNITS = '{not-json';
  assert.equal(taxUnit('farm1','live'),null);
});

test('Obsolete signing profiles cannot send any request',async t=>{
  const fetch = t.mock.fn();
  for (const fields of [{mode:'demo'}, {environment:'simulation'}]) {
    const result = await submitTaxDocument({...unit(),...fields},sample,fetch);
    assert.deepEqual(result,{status:'unknown',messages:[]});
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('Gateway uses fixed core endpoints, UTF-8 XML and no redirects',async ()=>{
  for (const u of [unit(),unit('farm2')]) {
    for (const kind of ['standard','simplified']) {
      const standard = kind === 'standard';
      let call;
      const result = await submitTaxDocument(u,{...sample,kind,environment:'ignored',url:'https://example.invalid'},
        async (url,init)=>{ call={url,init}; return Response.json(accepted); });
      // A successful reporting receipt must never clear a standard document.
      assert.equal(result.status,standard?'unknown':'reported');
      assert.equal(call.url,'https://gw-fatoora.zatca.gov.sa/e-invoicing/core/invoices/'+
        (standard?'clearance':'reporting')+'/single');
      assert.equal(call.init.method,'POST');
      assert.equal(call.init.redirect,'error');
      assert.ok(call.init.signal instanceof AbortSignal);
      assert.equal(call.init.headers.Authorization,'Basic '+auth(u));
      assert.equal(call.init.headers['Accept-Version'],'V2');
      assert.equal(call.init.headers['Clearance-Status'],standard?'1':'0');
      assert.deepEqual(JSON.parse(call.init.body),{uuid:sample.uuid,invoiceHash:sample.invoice_hash,
        invoice:Buffer.from(sample.xml).toString('base64')});
    }
  }
});

test('Only definitive responses accept or reject; duplicates stay under review',async ()=>{
  const failed = {reportingStatus:'NOT_REPORTED',validationResults:{status:'ERROR',errorMessages:[{code:'BR-KSA'}]}};
  assert.equal((await submit(400,failed)).status,'rejected');
  assert.equal((await submit(400,{...failed,clearanceStatus:'NOT_CLEARED'},{...sample,kind:'standard'})).status,'rejected');
  for (const [status,payload] of [[200,failed],[400,accepted],[401,failed],[403,failed],[429,accepted],
    [500,failed],[200,{}],[200,{reportingStatus:'REPORTED'}],
    [200,{...accepted,validationResults:{...pass,errorMessages:[{code:'unexpected'}]}}]])
    assert.equal((await submit(status,payload)).status,'unknown');
  for (const status of [208,409]) assert.equal((await submit(status,accepted)).status,'review');
  for (const warning of [{code:'DUPLICATE_INVOICE'}, {category:'already-submitted'}, {message:'Already reported'},
    {message:'This invoice has already been reported.'}, {message:'Already been cleared'}]) {
    const payload = {...failed,validationResults:{status:'ERROR',errorMessages:[warning]}};
    assert.equal((await submit(400,payload)).status,'review');
  }
  const invalid = {clearanceStatus:'CLEARED',clearedInvoice:'invalid',validationResults:pass};
  assert.equal((await submit(200,invalid,{...sample,kind:'standard'})).status,'unknown');
});

test('Gateway bounds and redacts diagnostics, ignoring unreadable, oversized or missing responses',async ()=>{
  const u = unit();
  const issue = {code:u.binarySecurityToken,message:[u.secret,auth(u),u.binarySecurityToken,'\n'+'.'.repeat(900)].join(' ')};
  const result = await submit(202,{...accepted,validationResults:{...pass,status:'WARNING',warningMessages:Array(24).fill(issue)}});
  assert.equal(result.status,'reported');
  assert.equal(result.messages.length,20);
  for (const message of result.messages) {
    assert.ok(message.length<=600);
    assert.doesNotMatch(message,/[\x00-\x1f]/);
    for (const token of [u.binarySecurityToken,u.secret,auth(u)]) assert(!message.includes(token));
  }
  for (const fetcher of [
    async()=>{throw Error(u.secret);},
    async()=>new Response(null,{status:204}),
    async()=>new Response('<html>service unavailable</html>'),
    async()=>Response.json({...accepted,padding:'A'.repeat(2_000_000)}),
  ]) assert.deepEqual(await submitTaxDocument(u,sample,fetcher),{status:'unknown',messages:[]});
});
