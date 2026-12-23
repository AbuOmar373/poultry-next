import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { createZatcaXml, INITIAL_PIH, readClearedXml } from '../lib/zatca-xml.mjs';
import { FarmError } from '../lib/engine.mjs';
import { fakeSdk } from './fixtures/zatca.mjs';

const issuer = {name:'شركة الزراعة & التربية',street:'الملعب',building:'1234',district:'السلام',
  city:'الرياض',postalCode:'13200',crn:'1234512345',vat:'310000000000003'};
const buyer = {...issuer, name:'المشتري',vat:'310000000000013',crn:''};
const input = {issuer,buyer,kind:'standard',uuid:'f4a02995-3618-4164-b410-ecfc0335fb7e',
  issuedAt:'2026-09-15T14:15:24.741Z',date:'2026-09-10',icv:1,pih:INITIAL_PIH,ref:'INV-1',
  net:1575,tax:236,total:1811,taxRate:'15',description:'بيض <كبير>',qty:'3',unitCode:'PCE',paymentCode:'30'};
const make = (overrides={}) => createZatcaXml({...input,...overrides});

test('Domestic invoice mapping, first hash, escaping, time and halala totals',async () => {
  const doc = await make();
  assert.equal(INITIAL_PIH,'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==');
  assert.equal(doc.signed,false);
  assert.equal(doc.qr,'');
  assert.match(doc.xml,/بيض &lt;كبير&gt;/);
  const xml = new DOMParser().parseFromString(doc.xml,'application/xml');
  const value = name => xml.getElementsByTagName('cbc:'+name)[0].textContent;
  assert.equal(value('InvoiceTypeCode'),'388');
  assert.equal(value('CompanyID'),issuer.vat);
  assert.equal(value('IssueDate'),'2026-09-15');
  assert.equal(value('IssueTime'),'14:15:24Z');
  assert.equal(value('ActualDeliveryDate'),input.date);
  assert.equal(value('PriceAmount'),'5.25');
  assert.equal(value('PayableAmount'),'18.11');
  assert.equal(value('TaxAmount'),'2.36');
  assert.equal(value('Name'),input.description);
  assert.equal(doc.invoiceHash,(await make()).invoiceHash);
  assert.notEqual(doc.invoiceHash,(await make({ref:'INV-2'})).invoiceHash);
  assert.throws(()=>readClearedXml(doc.xml,doc),FarmError);
});

test('Simplified credit links original, preserves explanation and the previous hash',async () => {
  const initial = await make();
  const {xml} = await make({kind:'simplified',buyer:null,originalRef:'INV-1',ref:'CN-1',
    reason:'مرتجع',icv:2,pih:initial.invoiceHash});
  assert.match(xml,/name="0200000">381</);
  assert.match(xml,/<cac:InvoiceDocumentReference><cbc:ID>INV-1</);
  assert.ok(xml.includes(initial.invoiceHash));
  assert.match(xml,/<cbc:InstructionNote>مرتجع</);
  assert.ok(!xml.includes(buyer.vat));
});

test('FX document and Saudi tax totals reconcile separately without rounding away thousandths',async () => {
  const foreign = {net:420,tax:63,total:483,precision:2,currency:'USD',fxRate:'3.75'};
  const {xml} = await make({foreign,price:'1.40'});
  assert.match(xml,/<cbc:TaxAmount currencyID="SAR">2.36</);
  assert.match(xml,/<cbc:TaxAmount currencyID="USD">0.63</);
  assert.match(xml,/<cbc:PayableAmount currencyID="USD">4.83</);
  assert.match(xml,/<cbc:PriceAmount currencyID="USD">1.4</);
  await assert.rejects(make({foreign:{...foreign,fxRate:'4.05'}}),FarmError);
  await assert.rejects(make({foreign:{...foreign,currency:'KWD',precision:3}}),FarmError);
});

test('Use the posted sub-cent unit price and only allocate rounding differences on credits',async () => {
  const line = {net:100,tax:15,total:115,qty:'3',price:'0.3333'};
  const sale = await make(line);
  assert.match(sale.xml,/<cbc:PriceAmount currencyID="SAR">0.3333</);
  await assert.rejects(make({...line,price:'100'}),FarmError);
  const credit = await make({...line,qty:'1',originalRef:'SALE',reason:'مرتجع',net:34,tax:5,total:39});
  assert.match(credit.xml,/<cbc:PriceAmount currencyID="SAR">0.34</);
});

test('VAT breakdown groups equal numeric rates, distinguishes exemption categories and reconciles cumulative rounding',async () => {
  const line = {description:'علف',qty:'1',price:'0.1',unitCode:'KGM',net:10,tax:2,total:12,taxRate:'15'};
  const zero = {description:'توريد',qty:'1',price:'1',unitCode:'PCE',net:100,tax:0,total:100,taxRate:'0'};
  const lines = [
    {...line,lineNo:1},
    {...line,lineNo:2,taxRate:'15.00',tax:1,total:11},
    {...line,lineNo:3,price:'0.5',net:50,taxRate:'5',tax:3,total:53},
    {...zero,lineNo:4,exemptionCode:'VATEX-SA-35',exemptionReason:'أدوية'},
    {...zero,lineNo:5,exemptionCode:'VATEX-SA-29',exemptionReason:'خدمات مالية'},
  ];
  const totals = {net:270,tax:6,total:276};
  const {xml} = await make({...totals,lines});
  const root = new DOMParser().parseFromString(xml,'application/xml');
  const value = (node,name) => node.getElementsByTagName('cbc:'+name)[0].textContent;
  assert.deepEqual(Array.from(root.getElementsByTagName('cac:TaxSubtotal'),node =>
    ['ID','Percent','TaxableAmount','TaxAmount'].map(name=>value(node,name))),[
      ['S','15.00','0.20','0.03'],['S','5.00','0.50','0.03'],['Z','0.00','1.00','0.00'],['E','0.00','1.00','0.00'],
  ]);
  assert.deepEqual(Array.from(root.getElementsByTagName('cac:InvoiceLine'),node =>
    ['ID','TaxAmount','RoundingAmount'].map(name=>value(node,name))),[
      ['1','0.02','0.12'],['2','0.01','0.11'],['3','0.03','0.53'],['4','0.00','1.00'],['5','0.00','1.00'],
  ]);
  assert.equal(value(root,'PayableAmount'),'2.76');
  for (const invalid of [
    {lines:[]}, {lines:lines.slice(1)}, {lines:lines.with(0,{...lines[0],lineNo:2})},
    {lines:lines.with(4,{...lines[4],exemptionCode:'VATEX-SA-36'})},
    {lines:lines.with(2,{...lines[2],price:'0.6'})}, {net:269,total:275}, {tax:5,total:275},
    {lines:lines.with(1,{...lines[1],tax:2,total:12}),tax:7,total:277},
  ]) await assert.rejects(make({...totals,lines,...invalid}),FarmError);
});

test('FX line allocations may carry the rounding halala while document amounts remain exact',async () => {
  const fx = {currency:'USD',precision:2,fxRate:'3.75'};
  const base = {description:'علف',price:'0.1',qty:'1',unitCode:'KGM',taxRate:'15'};
  const lines = [
    {...base,lineNo:1,net:38,tax:8,total:46,foreign:{...fx,net:10,tax:2,total:12}},
    {...base,lineNo:2,net:37,tax:3,total:40,foreign:{...fx,net:10,tax:1,total:11}},
  ];
  const doc = {net:75,tax:11,total:86,foreign:{...fx,net:20,tax:3,total:23},lines};
  const {xml} = await make(doc);
  assert.match(xml,/<cbc:TaxAmount currencyID="SAR">0.11</);
  assert.match(xml,/<cbc:TaxAmount currencyID="USD">0.03</);
  assert.match(xml,/<cbc:PayableAmount currencyID="USD">0.23</);
  await assert.rejects(make({...doc,net:76,total:87}),FarmError);
  await assert.rejects(make({...doc,lines:lines.with(1,{...lines[1],net:38,total:41})}),FarmError);
  await assert.rejects(make({...doc,lines:[{...lines[0],net:37,total:45},{...lines[1],net:38,total:41}]}),FarmError);
  await assert.rejects(make({...doc,lines:lines.with(1,{...lines[1],foreign:{...lines[1].foreign,currency:'EUR'}})}),FarmError);
});

test('Value adjustments require a distinct invoice reference, a reason and a quantity of one',async () => {
  const note = {ref:'ADJ',originalRef:'INV-1',reason:'تصحيح & تسوية',qty:'1',price:'15.75'};
  for (const [noteType,code] of [['credit_note','381'],['debit_note','383']]) {
    const {xml} = await make({...note,noteType});
    assert.ok(xml.includes('name="0100000">'+code+'</cbc:InvoiceTypeCode>'));
    assert.match(xml,/<cac:InvoiceDocumentReference><cbc:ID>INV-1</);
    assert.match(xml,/<cbc:InstructionNote>تصحيح &amp; تسوية</);
    for (const invalid of [{originalRef:''},{originalRef:'ADJ'},{reason:' '},{noteType:'x'},{qty:'2'},{price:'1'}])
      await assert.rejects(make({...note,noteType,...invalid}),FarmError);
  }
});

test('Refuse missing VAT basis, non-domestic scope, malformed IDs, timestamps and unsafe values',async () => {
  const outside = {taxRate:'0',tax:0,total:input.net};
  for (const invalid of [
    outside, {taxRate:'9'}, {kind:'other'}, {buyer:null}, {buyer:{...buyer,street:''}}, {issuer:{...issuer,vat:'123'}},
    {description:'a\0b'}, {originalRef:'INV-1'}, {unitCode:'" on="1'}, {issuedAt:'2026-01-01'},
    {date:'2026-02-30'}, {net:1574}, {qty:'0'}, {paymentCode:'99'}, {uuid:'a'}, {pih:'bad'}, {icv:0},
    {...outside,exemptionCode:'VATEX-SA-32',exemptionReason:'export'},
  ]) await assert.rejects(make(invalid),FarmError,JSON.stringify(invalid));
  const {xml} = await make({...outside,exemptionCode:'VATEX-SA-OOS',exemptionReason:'عملية خارج النطاق'});
  assert.match(xml,/<cbc:TaxExemptionReasonCode>VATEX-SA-OOS</);
});

async function sdkDir(t) {
  const dir = await mkdtemp(join(tmpdir(),'bayyad-zatca-test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return fakeSdk(dir);
}

test('Test-only SDK protocol isolates counters and validates QR, UUID and content before archive',async t => {
  const sdk = await sdkDir(t);
  const draft = await make();
  const [first,next] = await Promise.all([make({sdk}),make({sdk,kind:'simplified',icv:2,pih:draft.invoiceHash,ref:'INV-2'})]);
  assert.equal(first.signed,true);
  assert.equal(first.invoiceHash,draft.invoiceHash);
  assert.equal(first.qr,'');
  assert.ok(next.qr);
  assert.ok(readClearedXml(first.xml,first).qr);
  assert.throws(()=>readClearedXml(next.xml,next),FarmError);
  assert.throws(()=>readClearedXml(first.xml,{...first,uuid:input.uuid+'x'}),FarmError);
  assert.throws(()=>readClearedXml(first.xml,{...first,invoiceHash:next.invoiceHash}),FarmError);
  for (const xml of [
    first.xml.replace('18.11','18.12'), first.xml.replace(input.uuid,'hacked'),
    first.xml.replace('>QR<','>PIH<'), first.xml.replace('<Invoice ','<!DOCTYPE Invoice><Invoice '),
    first.xml.replace('</Invoice>','<cbc:UUID>'+input.uuid+'</cbc:UUID></Invoice>'),
  ]) assert.throws(()=>readClearedXml(xml,first),FarmError);
  const config = JSON.parse(await readFile(sdk.config,'utf8'));
  await assert.rejects(readFile(config.pihPath),{code:'ENOENT'});
  await writeFile(sdk.config,JSON.stringify({...config,noQr:true}));
  const result = await make({sdk});
  assert.equal(result.signed,true);
  assert.throws(()=>readClearedXml(result.xml,result),FarmError);
  await assert.rejects(make({sdk,kind:'simplified'}),FarmError);
  await writeFile(sdk.config,JSON.stringify({...config,reject:true}));
  await assert.rejects(make({sdk}),FarmError);
});
