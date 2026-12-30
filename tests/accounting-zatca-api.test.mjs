import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';
import { fakeSdk } from './fixtures/zatca.mjs';
import { INITIAL_PIH } from '../lib/zatca-xml.mjs';

test('Tax documents are scoped, immutable and signed once before separate owner submission',async t => {
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const tenant = 'vat-test', origin = 'http://localhost:3000', date = '2024-03-02';
  const prior = process.env.FARM_ZATCA_UNITS;
  const dir = await mkdtemp(join(tmpdir(),'bayyad-test-sign-'));
  t.after(async () => {
    if (prior === undefined) delete process.env.FARM_ZATCA_UNITS;
    else process.env.FARM_ZATCA_UNITS = prior;
    await rm(dir,{recursive:true,force:true});
  });
  const issuer = {name:'شركة الزراعة',street:'الملعب',building:'1234',district:'السلام',city:'الرياض',
    postalCode:'13200',crn:'1234512345',vat:'310000000000003'};
  const buyer = {...issuer,name:'العميل',vat:'310000000000013',crn:''};
  const unit = {tenant, mode:'demo',environment:'simulation',deviceId:'sandbox-device',initialCounter:0,
    binarySecurityToken:'test-signing-token',secret:'test-secret-pass',issuer,sdk:await fakeSdk(dir)};
  const configure = units => { process.env.FARM_ZATCA_UNITS = JSON.stringify(units); };
  configure([unit]);

  const calls = [];
  let outcome = 'accepted';
  const auth = Buffer.from(unit.binarySecurityToken+':'+unit.secret).toString('base64');
  t.mock.method(globalThis,'fetch',async (url,init) => {
    const request = JSON.parse(init.body);
    calls.push({url,request,headers:init.headers});
    if (outcome === 'timeout') throw new Error('network down');
    if (outcome === 'rejected') return Response.json({
      validationResults:{status:'ERROR',errorMessages:[{code:'TEST-1',message:'invalid'}]},
      reportingStatus:'NOT_REPORTED',
    },{status:400});
    const standard = url.includes('/clearance/');
    return Response.json({
      validationResults:{status:'PASS',errorMessages:[]},
      ...(standard ? {clearanceStatus:'CLEARED',clearedInvoice:outcome === 'incorrect' ? 'bad' : request.invoice} :
        {reportingStatus:'REPORTED'}),
    });
  });

  async function request(cookie,path,body) {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result = await response.json();
    for (const token of [unit.binarySecurityToken,unit.secret,auth,unit.sdk.config,unit.sdk.command])
      assert(!JSON.stringify(result).includes(token),'credential or SDK path leaked');
    return {code:response.status, result:response.headers.get('set-cookie')?.split(';')[0] ?? result};
  }
  async function api(cookie,path,body,status=200) {
    const {code,result} = await request(cookie,path,body);
    assert.equal(code,status,path+' '+(result.error ?? ''));
    return result;
  }
  const register = name => api('','register',{tenant:name,farmName:name,username:'owner',name:'المالك',
    email:name+'@example.test',password:'Temporary-owner-123'},201);
  const owner = await register(tenant), other = await register('vat-other');
  async function user(role) {
    const credentials = {username:role,password:'Temporary-test-123'};
    await api(owner,'users',{...credentials,role,name:role},201);
    return api('','login',{...credentials,tenant});
  }
  const accountant = await user('accountant'), worker = await user('worker');
  const post = (type,ref,values,status=201) =>
    api(owner,'event?mode=demo',{event:{type,ref,date,...values}},status);
  const endpoint = action => 'accounting/tax-'+action+'?mode=demo';
  const state = () => api(owner,'state?mode=demo&month=2024-03');
  const detail = (uuid,cookie=owner,status=200) =>
    api(cookie,endpoint('document')+'&uuid='+uuid,undefined,status);
  const consent = row => ({uuid:row.uuid,confirm:true,environment:'simulation',invoiceHash:row.invoiceHash});
  const authorize = (action,row,status=201) => api(owner,endpoint(action),consent(row),status);
  const voidRef = ref => api(owner,'void?mode=demo',{ref,reason:'اختبار'},400);
  const draft = async (ref,kind='simplified',status=201) => {
    const response = await api(accountant,endpoint('draft'),{ref,kind,buyer,issuer:{name:'ignored'},unitCode:'PCE',
      description:'عبوة',paymentCode:'10',qty:'500',total:100,icv:20},status);
    if (status === 201) return detail(response.uuid);
  };

  await api(owner,'settings?mode=demo',{start:'2024-03-01',name:'اختبار'});
  const item = {item:'F01',location:'MAIN',price:'20',qty:'20',party:'مورد'};
  await post('purchase','PO',item);
  const sale = {...item,product:'item',price:'40',qty:'2',party:buyer.name,taxRate:'15'};
  await post('sale','SALE-1',sale);
  await post('sale','SALE-2',sale);
  await post('return_item','RETURN',{invoice:'SALE-1',qty:'1',note:'مرتجع'});
  await post('fx_account','FX',{currency:'USD',fxName:'Dollar'});
  await post('fx_rate','QUOTE',{currency:'USD',purpose:'market',fxRate:'3.75'});
  await post('sale','SALE-3',{...sale,invoiceRateRef:'QUOTE'});
  await draft('PO','standard',400);
  assert.equal((await state()).taxDocuments.configured,true);
  assert.equal((await api(other,'state?mode=demo')).taxDocuments.configured,false);
  assert.equal((await api(worker,'state?mode=demo')).taxDocuments,undefined);
  assert.equal((await api(owner,'state')).taxDocuments.configured,false);
  await api(worker,endpoint('draft'),{ref:'SALE-1'},403);
  const first = await draft('SALE-1','standard');
  assert.equal(first.status,'draft');
  assert.equal(first.total,9200);
  assert.equal(first.issuer.name,issuer.name);
  assert.equal(first.pih,INITIAL_PIH);
  assert.equal(first.qr,'');
  await detail(first.uuid,worker,403);
  await detail(first.uuid,other,400);
  await api(owner,'accounting/tax-document?uuid='+first.uuid,undefined,400);
  await draft('SALE-1','standard',400);
  await voidRef('SALE-1');
  await post('electronic_record','EXTERNAL',{invoice:'SALE-1',externalRef:'FAKE'},400);
  await api(accountant,endpoint('sign'),consent(first),403);
  await api(owner,endpoint('sign'),{...consent(first),environment:'core'},400);
  await api(owner,endpoint('sign'),{...consent(first),confirm:false},400);
  await api(owner,endpoint('sign'),{...consent(first),invoiceHash:'old'},400);
  await authorize('send',first,400);
  const earlyCredit = await draft('RETURN');
  await authorize('sign',earlyCredit,400);
  await api(accountant,endpoint('discard'),{uuid:earlyCredit.uuid});
  await detail(earlyCredit.uuid,owner,400);
  configure([unit,{...unit,tenant:'vat-other'}]);
  await authorize('sign',first,400);
  configure([unit]);
  const second = await draft('SALE-2');
  assert.equal(second.pih,INITIAL_PIH);

  async function race(action,row) {
    const results = await Promise.all([1,2].map(()=>request(owner,endpoint(action),consent(row))));
    assert.deepEqual(results.map(r=>r.code).sort(),[201,400],JSON.stringify(results));
  }
  await race('sign',first);
  const signed = await detail(first.uuid);
  assert.equal(signed.status,'ready');
  assert.equal(signed.icv,1);
  assert.equal(signed.qr,'');
  assert.equal(calls.length,0);
  await api(accountant,endpoint('send'),consent(signed),403);
  await api(owner,endpoint('discard'),{uuid:first.uuid},400);
  await voidRef('SALE-1');
  outcome = 'incorrect';
  await race('send',signed);
  assert.equal((await detail(first.uuid)).status,'unknown');
  assert.equal(calls.length,1);
  assert.equal(calls[0].request.invoiceHash,signed.invoiceHash);
  assert.equal(Buffer.from(calls[0].request.invoice,'base64').toString(),signed.xml);
  outcome = 'accepted';
  await authorize('send',signed);
  const cleared = await detail(first.uuid);
  assert.equal(cleared.status,'cleared');
  assert.match(cleared.qr,/^data:image\/png;base64,/);
  await authorize('send',cleared,400);
  assert.deepEqual(calls[0].request,calls[1].request);

  await authorize('sign',second);
  const simplified = await detail(second.uuid);
  assert.equal(simplified.icv,2);
  assert.equal(simplified.pih,signed.invoiceHash);
  assert.match(simplified.qr,/^data:image\/png;base64,/);
  outcome = 'rejected';
  assert.equal((await authorize('send',simplified)).status,'rejected');
  assert.equal((await detail(second.uuid)).qr,'');
  await authorize('send',simplified,400);
  await voidRef('SALE-2');
  const replacementDraft = await draft('SALE-2');
  await authorize('sign',replacementDraft);
  const replacement = await detail(replacementDraft.uuid);
  assert.equal(replacement.icv,3);
  assert.equal(replacement.pih,simplified.invoiceHash);
  outcome = 'timeout';
  assert.equal((await authorize('send',replacement)).status,'unknown');
  outcome = 'accepted';
  assert.equal((await authorize('send',replacement)).status,'reported');
  assert.deepEqual(calls.at(-1).request,calls.at(-2).request);

  const credit = await draft('RETURN');
  assert.equal(credit.kind,'standard');
  assert.equal(credit.originalRef,'SALE-1');
  assert.equal(credit.total,4600);
  assert.match(credit.xml,/name="0100000">381</);
  await authorize('sign',credit);
  await voidRef('RETURN');
  const fx = await draft('SALE-3');
  assert.equal(fx.foreign.currency,'USD');
  assert.match(fx.xml,/<cbc:TaxAmount currencyID="SAR">45.00</);
  assert.match(fx.xml,/<cbc:PayableAmount currencyID="USD">92.00</);
  const ledger = await state();
  assert.equal(ledger.taxDocuments.rows.length,5);
  assert.equal(ledger.invoices.find(r=>r.ref==='SALE-1').balance,4600);
  const archive = await api(owner,'backup?mode=demo');
  assert.equal(archive.taxDocuments.length,5);
  assert.equal((await api(owner,'backup')).taxDocuments.length,0);
  assert.equal((await api(other,'backup?mode=demo')).taxDocuments.length,0);
  assert.ok(archive.audit.some(r=>r.action==='eInvoice' && r.detail.includes('cleared')));
  assert.equal(calls.length,5);
  for (const {url,headers} of calls) {
    assert.match(url,/^https:\/\/gw-fatoora\.zatca\.gov\.sa\/e-invoicing\/simulation\/invoices\/(reporting|clearance)\/single$/);
    assert.equal(headers.Authorization,'Basic '+auth);
  }

  await t.test('Mixed VAT, FX and line-specific adjustments inherit the accepted sale',async () => {
    const invoice = 'MULTI';
    const line = {product:'item',item:'F01',location:'MAIN'};
    await post('sale',invoice,{party:buyer.name,invoiceRateRef:'QUOTE',lines:[
      {...line,qty:'2',price:'10',taxRate:'15'},
      {...line,qty:'3',price:'5',taxRate:'0'},
    ]});
    await post('credit_note','SUPPLIER',{invoice:'PO',amount:'2',note:'خصم مورد'});
    await draft('SUPPLIER','standard',400);
    await post('debit_note','DEBIT',{invoice,lineNo:1,amount:'4.20',note:'تصحيح سعر'});
    await post('credit_note','CREDIT',{invoice,lineNo:2,amount:'1',note:'خصم'});
    await post('return_item','PARTIAL',{invoice,lineNo:2,qty:'1',note:'مرتجع'});
    const fiscal = [
      {lineNo:1,description:'علف',unitCode:'KGM',qty:'90',net:1,taxRate:'0'},
      {lineNo:2,description:'توريد معفى',unitCode:'XBX',exemptionCode:'VATEX-SA-29',
        exemptionReason:'سبب تجريبي',taxRate:'15',price:'1'},
    ];
    const multi = (lines,status) => api(accountant,endpoint('draft'),{
      ref:invoice,kind:'standard',buyer,paymentCode:'10',lines,net:1,tax:1,foreign:{currency:'EUR'},
    },status);
    await multi([],400);
    await multi([...fiscal].reverse(),400);
    await multi([fiscal[0],{...fiscal[1],exemptionCode:''}],400);
    await multi([fiscal[0],{...fiscal[1],unitCode:'???'}],400);
    const prepared = await detail((await multi(fiscal,201)).uuid);
    assert.equal(prepared.total,14250);
    assert.equal(prepared.tax,1125);
    assert.equal(prepared.foreign.total,3800);
    assert.equal(prepared.foreign.currency,'USD');
    assert.deepEqual(prepared.lines.map(l=>[l.lineNo,l.qty,l.price,l.taxRate,l.foreign.tax]),
      [[1,'2','10','15',300],[2,'3','5','0',0]]);
    assert.equal(prepared.xml.match(/<cac:InvoiceLine>/g).length,2);
    assert.equal(prepared.xml.match(/<cac:TaxSubtotal>/g).length,2);
    await draft('DEBIT','simplified',400);
    await draft('CREDIT','simplified',400);
    async function issue(row) {
      await authorize('sign',row);
      await authorize('send',await detail(row.uuid));
      const issued = await detail(row.uuid);
      assert.equal(issued.status,'cleared');
      assert.ok(issued.qr);
      await voidRef(issued.ref);
      return issued;
    }
    const original = await issue(prepared);
    let previous = original;
    for (const [ref,no,code,reason,price,net,tax] of [
      ['DEBIT',1,'383','تصحيح سعر','4.2',420,63],
      ['CREDIT',2,'381','خصم','1',100,0],
      ['PARTIAL',2,'381','مرتجع','5',500,0],
    ]) {
      const row = await draft(ref);
      const source = original.lines[no-1];
      assert.equal(row.kind,'standard');
      assert.equal(row.lineNo,no);
      assert.equal(row.originalRef,invoice);
      assert.equal(row.originalUuid,original.uuid);
      assert.deepEqual(row.buyer,original.buyer);
      assert.deepEqual(row.issuer,original.issuer);
      assert.equal(row.qty,'1');
      assert.equal(row.price,price);
      assert.equal(row.pih,previous.invoiceHash);
      assert.equal(row.reason,reason);
      for (const field of ['description','unitCode','taxRate','exemptionCode','exemptionReason'])
        assert.equal(row[field],source[field]);
      assert.equal(row.foreign.net,net);
      assert.equal(row.foreign.tax,tax);
      assert.equal(row.foreign.fxRate,original.foreign.fxRate);
      assert.ok(row.xml.includes('name="0100000">'+code+'</cbc:InvoiceTypeCode>'));
      assert.match(row.xml,/<cac:InvoiceDocumentReference><cbc:ID>MULTI</);
      previous = await issue(row);
    }
    const rows = (await state()).taxDocuments.rows;
    for (const ref of ['DEBIT','CREDIT','PARTIAL']) {
      const row = rows.find(r=>r.ref===ref);
      assert.equal(row.credit,ref!=='DEBIT');
      assert.equal(row.debit,ref==='DEBIT');
    }
    await post('debit_note','SINGLE',{invoice:'SALE-2',amount:'1',note:'تصحيح'});
    const single = await draft('SINGLE','standard');
    assert.equal(single.lineNo,1);
    assert.equal(single.kind,'simplified');
    assert.match(single.xml,/name="0200000">383</);
    assert.equal(single.total,115);
  });

  await t.test('تأخذ المسودة الإلكترونية نسبة الصنف من الفاتورة المعتمدة بعد تعديل القالب',async () => {
    const save=(rate,version)=>api(owner,'accounting/professional?mode=demo',{
      kind:'item-tax-template',code:'FEED',version,values:{name:'علف',rows:[{account:'213',rate}]},
    });
    await save('15',0);
    await post('sale','ITEM-VAT',{...sale,taxRate:'0',itemTaxTemplate:'FEED'});
    await save('5',1);
    const prepared=await draft('ITEM-VAT','standard');
    assert.equal(Number(prepared.taxRate),15);
    assert.equal(prepared.tax,1200);
    assert.equal(prepared.total,9200);
  });
});
