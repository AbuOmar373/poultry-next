import test from 'node:test';
import assert from 'node:assert/strict';
import { requireTaxUnit, submitTaxDocument, taxParty, taxUnit } from '../lib/zatca-gateway.mjs';

const issuer = {name:'مزرعة التجربة',vat:'310000000000003',crn:'1234567890',
  street:'الحديقة',building:'1000',district:'الشمال',city:'الرياض',postalCode:'12000'};
const unit = (mode='demo') => ({
  tenant:'farm1',mode,environment:mode === 'demo' ? 'simulation' : 'core',
  issuer,initialCounter:0,deviceId:'EGS-'+mode,binarySecurityToken:'FAKE-BST-'+mode,secret:'FAKE-SECRET-'+mode,
  sdk:{command:'/test/fatoora',config:'/test/'+mode+'.json'},
});
const sample = {kind:'simplified',uuid:'52a3fb13-24b3-4e36-99cb-dc9b48ebfb84',
  xml:'<TEST>فاتورة غير صالحة</TEST>',invoice_hash:Buffer.alloc(32,17).toString('base64')};
const auth = u => Buffer.from(u.binarySecurityToken+':'+u.secret).toString('base64');
const pass = {status:'PASS',errorMessages:[],warningMessages:[]};
const accepted = {reportingStatus:'REPORTED',validationResults:pass};
const submit = (status,body,row=sample) =>
  submitTaxDocument(unit(),row,async()=>Response.json(body,{status}));

test('Bind each issuer, EGS, certificate and SDK profile to a single tenant and dataset',t=>{
  const previous = process.env.FARM_ZATCA_UNITS;
  t.after(()=>{
    if (previous === undefined) delete process.env.FARM_ZATCA_UNITS;
    else process.env.FARM_ZATCA_UNITS = previous;
  });
  const configure = (...units)=>{process.env.FARM_ZATCA_UNITS = JSON.stringify(units);};
  const demo = unit(), live = unit('live');
  configure(demo,live);
  assert.deepEqual(requireTaxUnit('farm1','demo'),demo);
  assert.deepEqual(requireTaxUnit('farm1','live'),live);
  assert.equal(taxUnit('farm2','demo'),null);
  assert.throws(()=>requireTaxUnit('farm2','live'));
  assert.deepEqual(taxParty({...issuer,name:'  '+issuer.name+' ',secret:'discard'}),issuer);
  for (const bad of [
    {environment:'core'}, {issuer:{...issuer,crn:''}}, {deviceId:''}, {binarySecurityToken:'line\nbreak'},
    {secret:' '}, {sdk:{...demo.sdk,command:'./fatoora'}}, {sdk:{...demo.sdk,config:'relative'}},
    {sdk:{...demo.sdk,home:'relative'}}, {initialCounter:-1}, {initialCounter:0.5}, {initialCounter:2147483647},
    {initialCounter:3,previousHash:'not-a-sha256-digest'},
  ]) {
    configure({...demo,...bad});
    assert.equal(taxUnit('farm1','demo'),null);
  }
  for (const other of [demo,{...live,deviceId:demo.deviceId},{...live,sdk:demo.sdk},
    {...live,binarySecurityToken:demo.binarySecurityToken}]) {
    configure(demo,other);
    assert.equal(taxUnit('farm1','demo'),null);
  }
  configure({...demo,initialCounter:33,previousHash:sample.invoice_hash});
  assert.equal(requireTaxUnit('farm1','demo').previousHash,sample.invoice_hash);
  process.env.FARM_ZATCA_UNITS = '{not-json';
  assert.equal(taxUnit('farm1','demo'),null);
});

test('Gateway uses the configured environment, fixed endpoints, UTF-8 XML and no redirects',async ()=>{
  for (const u of [unit('demo'),unit('live')]) {
    for (const kind of ['standard','simplified']) {
      const standard = kind === 'standard';
      let call;
      const result = await submitTaxDocument(u,{...sample,kind,environment:'ignored',url:'https://example.invalid'},
        async (url,init)=>{ call={url,init}; return Response.json(accepted); });
      // A successful reporting receipt must never clear a standard document.
      assert.equal(result.status,standard?'unknown':'reported');
      assert.equal(call.url,'https://gw-fatoora.zatca.gov.sa/e-invoicing/'+u.environment+
        '/invoices/'+(standard?'clearance':'reporting')+'/single');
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
