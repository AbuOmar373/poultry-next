import assert from 'node:assert/strict';
import test from 'node:test';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { normalizeTax, applyTax } from '../lib/professional-tax.mjs';
import { invoiceTax, taxRevision } from '../public/professional-tax.js';
import { payload, taxDefinitions } from '../app/accounts/_components/ledger/professional-tax.js';

const date = '2026-06-01';
const line = item => ({ item, location:'MAIN', qty:'1', price:'20' });
const buy = { date, type:'purchase', party:'Alpha', ref:'PO', ...line('F') };
const vat = { type:'tax_template', ref:'VAT', name:'VAT', date, appliesTo:'purchase', percent:'15.00' };
function farm() {
  return { start:date, barns:[], items:['F','G'].map(code=>({code,group:'feed'})), locations:[{code:'MAIN'}],
    professional:[], events:[vat,{...vat,ref:'RED',percent:'5.00'}, {...vat,ref:'SALE',appliesTo:'sale'}] };
}
function define(data, code, values, kind = 'tax-rule') {
  const fields = normalizeTax({kind,code,values:{name:code,...values}}, data);
  const row = { ...fields, kind, code, version:1 };
  data.professional.push(row);
  return row;
}

test('Tax filters, date boundaries, priority, template scope and stale previews agree on the client and server', () => {
  const data = farm();
  define(data,'all',{ template:'VAT', priority:10 });
  const preferred = define(data,'preferred',{template:'RED',party:'Alpha',priority:2,toDate:'2026-06-30'});
  define(data,'other',{template:'VAT',party:'Alpha',priority:1});
  const ui = { professional:data.professional, setup:data.events };
  const match = invoiceTax(ui,buy);
  assert.equal(match.code, preferred.code);
  const preview = {...buy, taxRevision:taxRevision(match), taxRate:match.percent};
  assert.equal(applyTax(preview,data).taxTemplate,'RED');
  assert.equal(applyTax({...buy,date:'2026-06-30'},data).taxRate,'5.00');
  assert.equal(applyTax({...buy,date:'2026-07-01'},data).taxRate,'15.00');
  assert.equal(applyTax({...buy,date:'2026-05-31'},data).taxRate,undefined);
  assert.equal(applyTax({...buy,party:'Beta'},data).taxRate,'15.00');
  assert.equal(applyTax({...buy,type:'sale',product:'item'},data).taxRate,undefined);
  assert.equal(applyTax({...buy,taxRate:'0'},data).taxRate,'0');
  assert.equal(applyTax({...buy,taxTemplate:'VAT',taxRate:'15'},data).taxTemplate,'VAT');
  preferred.disabled = true;
  assert.throws(()=>applyTax(preview,data),FarmError);
  assert.equal(applyTax(buy,data).taxTemplate,'VAT');
});

test('Posted multi-line VAT uses item overrides, preserves zero and replays without reading current rules', () => {
  const data = farm();
  define(data,'buy',{template:'VAT'});
  define(data,'sell',{template:'SALE'});
  define(data,'grain',{item:'G',appliesTo:'purchase',percent:'5'},'item-tax');
  define(data,'feed',{item:'F',appliesTo:'sale',percent:0},'item-tax');
  const raw = {type:'purchase', date, ref:'M', party:'Alpha', lines:[line('F'),line('G'),{...line('F'),taxRate:'0'}]};
  const po = normalizeEvent(applyTax(raw,data));
  const sale = normalizeEvent(applyTax({...buy,ref:'SO',product:'item',type:'sale'},data));
  assert.deepEqual(po.lines.map(l=>l.taxRate),['15.00','5.00','0']);
  assert.equal(sale.taxRate,'0.00');
  assert(!Object.hasOwn(raw.lines[0],'taxRate'));
  data.events.push(po,sale);
  data.professional.length = 0;
  const result = compute(data,'2026-06');
  assert.deepEqual(result.invoices.map(i=>[i.tax,i.total]),[[400,6400],[0,2000]]);
});

test('Reject conflicting, cross-side, missing and malformed tax definitions', () => {
  const data = farm();
  define(data,'base',{template:'VAT',toDate:'2026-06-30'});
  for (const values of [
    {template:'RED',fromDate:'2026-06-30'}, {template:'VAT',appliesTo:'sale'},
    {template:'missing'}, {template:'RED',item:'not-found'}, {template:'RED',priority:-1},
    {template:'VAT',fromDate:'2026-04-02'}, {template:'RED',fromDate:'2026-06-04',toDate:'2026-06-03'},
  ]) assert.throws(()=>define(data,'bad',values),FarmError);
  define(data,'after',{template:'RED',fromDate:'2026-07-01'});
  const item = {item:'F',appliesTo:'sale',percent:'15'};
  for (const values of [{...item,percent:'101'},{...item,percent:'1.001'},{...item,disabled:'true'},{...item,item:''}])
    assert.throws(()=>define(data,'bad-item',values,'item-tax'),FarmError);
  define(data,'first',item,'item-tax');
  assert.throws(()=>define(data,'duplicate',item,'item-tax'),FarmError);
  define(data,'inactive',{...item,disabled:true},'item-tax');
});

test('Tax form preserves the revision and exports only the selected definition type', () => {
  const data = farm();
  const [path, body] = payload({id:'acc-ptax-tax-rule',dataset:{version:'2'}},
    {code:'T',name:'Contract',template:'VAT',disabled:'no',priority:'1'});
  assert.equal(path,'accounting/professional');
  assert.equal(body.version,2);
  assert.equal(body.values.disabled,false);
  define(data,body.code,body.values);
  define(data,'item',{item:'F',appliesTo:'sale',percent:'5'},'item-tax');
  for (const kind of ['item-tax','tax-rule']) {
    const rows = taxDefinitions({state:{...data,setup:data.events},TYPE:{sale:'Sale',purchase:'Purchase'},tr:String,
      csv:(name,heads,rows)=>{assert.equal(name,kind);assert.equal(rows[0].length,heads.length);return rows;}}, kind, true);
    assert.deepEqual(rows.map(row=>row[0]),[kind === 'item-tax' ? 'item' : 'T']);
  }
});
