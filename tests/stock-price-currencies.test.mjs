import test from 'node:test';
import assert from 'node:assert/strict';
import {isolate} from './fixtures/isolate.mjs';
import {date,feed,start,stockFixture} from './fixtures/stock-api.mjs';
import {stockPriceLists,stockPriceQuote} from '../public/stock-pricing.js';
import {productRows} from '../public/stock-products.js';

test('التسعير بعملة المستند قبل تحويل قائمة الشركة وحماية المراجعة عند الترحيل',async t=>{
  await isolate(t);
  const {command,post,api,state}=await stockFixture('currency-pricing');
  const price=(code,values={},status=200)=>command('stock-price',code,0,{
    item:feed.item,list:'Retail',buying:true,from:start,rate:15,...values,
  },status);
  const purchase={type:'purchase',party:'Supplier',date,...feed,qty:2};
  const usd={...purchase,invoiceRateRef:'RATE'};
  const fx={currency:'USD',rate:'3.1425'};
  await price('BASE');
  await price('USD',fx,400);
  await post({type:'fx_account',date:start,ref:'WALLET',currency:'USD',precision:2,fxName:'US'});
  await post({type:'fx_rate',date:start,ref:'RATE',currency:'USD',purpose:'market',fxRate:'3.75'});
  await post({type:'fx_account',date,ref:'LATE',currency:'KWD',precision:3,fxName:'KWD'});
  await price('KWD',{currency:'KWD'},400);
  const initial=stockPriceQuote(await state(),usd);
  assert.equal(initial.rate,'4');
  await price('USD',fx);
  await price('USD2',fx,400);
  await price('EUR',{currency:'EUR'},400);
  const data=await state();
  const quote=stockPriceQuote(data,usd);
  assert.equal(quote.code,'USD');
  assert.equal(quote.rate,fx.rate);
  assert.equal(stockPriceQuote(data,purchase).rate,'15');
  assert.equal(stockPriceQuote(data,{...purchase,invoiceRateRef:'LATE'}),undefined);
  const rows=productRows('item-price-stock',data,{to:date,financial:true}).filter(r=>r.item===feed.item);
  assert.deepEqual([...new Set(rows.map(r=>r.currency))].sort(),['SAR','USD']);
  await post({...usd,ref:'STALE',price:initial.rate,priceRevision:initial.revision},400);
  await post({...usd,ref:'PUR',price:quote.rate,priceRevision:quote.revision});
  const posted=await state();
  assert.deepEqual(posted.events.find(e=>e.ref==='PUR').postedPrice,quote);
  assert.equal(posted.invoices.find(i=>i.ref==='PUR').foreign.net,629);
  await price('SPECIAL',{...fx,list:'Special',rate:'10'});
  const updated=await state();
  assert.deepEqual(stockPriceLists(updated,'purchase','SAR'),['Retail']);
  assert.deepEqual(stockPriceLists(updated,'purchase','USD'),['Retail','Special']);
  assert.equal(stockPriceQuote(updated,{...purchase,priceList:'Special'}),undefined);
  const special=stockPriceQuote(updated,{...usd,priceList:'Special'});
  const body={date,party:usd.party,action:'submit',invoiceRateRef:'RATE',priceList:'Special',
    lines:[{...feed,qty:'1',price:special.rate,priceRevision:special.revision}]};
  const order=await command('stock-purchase-order','PO',0,{...body,dueDate:date});
  const receipt=await command('stock-purchase-receipt','PR',0,body);
  for (const doc of [order,receipt]) {
    assert.equal(doc.priceList,'Special');
    assert.equal(doc.lines[0].postedPrice.code,'SPECIAL');
    assert.equal(doc.amount,'10');
    assert.equal(doc.baseAmount,'37.5');
  }
  const event={type:'purchase',ref:'DRAFT',date,party:usd.party,invoiceRateRef:'RATE',priceList:'Special',lines:body.lines};
  await api('accounting/purchase-draft',{action:'save',version:0,event},201);
  const draft=(await state()).purchaseDrafts.find(d=>d.ref===event.ref);
  assert.equal(draft.lines[0].priceRevision,special.revision);
  await api('accounting/purchase-draft',{action:'submit',drafts:[{originalRef:draft.ref,version:draft.version}]});
  assert.equal((await state()).events.find(e=>e.ref===event.ref).lines[0].postedPrice.code,'SPECIAL');
});
