import assert from 'node:assert/strict';
import test from 'node:test';
import {customerDetail,customerDetailCSV} from '../app/accounts/_components/parties/customer-detail.js';
import {customerLedger} from '../app/accounts/_components/parties/customer-ledger.js';

const state={accounts:{112:['العملاء'],AD2:['دفعات مقدمة']}};
const tr=String;
const from='2025-01-01',to='2025-01-31';
const filters={from,to,base:'KWD',gl:{glFrom:from,glTo:to,book:'BK'},flags:new Set()};
const line=(ref,account,value,meta={})=>({
  ref,account,date:'2025-01-10',debit:Math.max(value,0),credit:Math.max(-value,0),linked:true,against:[],
  meta:{partyType:'customer',party:'Alpha',partyKey:'p1',voucherCode:'sale',voucherType:'بيع',voucherRef:ref,
    transactionCurrency:'USD',transactionPrecision:2,transactionDebit:value>0?100:0,transactionCredit:value<0?100:0,
    rate:0.301,...meta},
});

function report(entries,options={}) {
  const f={...filters,...options};
  const {rows}=customerLedger(state,entries,{from,to,showOpening:f.flags.has('showOpening')});
  const snapshot=structuredClone(rows);
  const result=customerDetailCSV({state,tr},f,rows);
  assert.deepEqual(rows,snapshot);
  assert.equal(new Set(result.heads).size,result.heads.length);
  return result.rows.map(values=>{
    assert.equal(values.length,result.heads.length);
    return Object.fromEntries(result.heads.map((label,i)=>[label,values[i]]));
  });
}

test('يشمل الرصيد الجاري الدفعات المقدمة ويعرض الافتتاحية مرة واحدة بدقة العملة المختارة',()=>{
  const entries=[
    {...line('OLD','112',2000),date:'2024-12-31'},
    {...line('OPEN','112',301),opening:true},
    line('ADV','AD2',-3000,{voucherCode:'advance'}),
    line('S','112',301),
  ];
  const rows=report(entries);
  assert.deepEqual(rows.map(r=>r['الرصيد']),[2.301,-0.699,-0.398,-2.699,-0.398]);
  assert.equal(rows.at(-1)['دائن'],0.398);
  const shown=report(entries,{flags:new Set(['showOpening'])});
  assert.deepEqual(shown.map(r=>r['الرصيد']),[2,2.301,-0.699,-0.398,-2.398,-0.398]);
  assert.equal(shown[1]['المرجع'],'OPEN');
  const grouped=report(entries,{groupBy:'account'});
  assert.deepEqual(grouped.filter(r=>r['نوع الحركة']==='رصيد ختامي').map(r=>r['الرصيد']),[2.602,-3,-0.398]);
  assert.equal(grouped.find(r=>r['المرجع']==='S')['الرصيد'],2.602);
});

test('يحتفظ كل سند بأجزائه ويمكن توحيدها وعرض صافيها بعملة الكشف وعملة المعاملة',()=>{
  const entries=[line('A','112',301),line('A','112',301),line('A','112',-301),line('B','112',301)];
  const grouped=report(entries,{groupBy:'voucher'});
  assert.deepEqual(grouped.filter(r=>r['المرجع']).map(r=>r['الرصيد']),[0.301,0.602,0.301,0.301]);
  const consolidated=report(entries,{groupBy:'consolidated',flags:new Set(['net','transaction'])});
  assert.equal(consolidated.length,5);
  assert.equal(consolidated[1]['مدين بعملة المعاملة'],1);
  assert.equal(consolidated[1]['دائن بعملة المعاملة'],0);
  assert.equal(consolidated[1]['عملة المعاملة'],'USD');
  assert.equal(consolidated[1]['العملة'],'KWD');
  assert.equal(consolidated[1]['سعر الصرف'],0.301);
  assert.equal(consolidated.at(-2)['مدين'],0.602);
  assert.equal(consolidated.at(-2)['دائن'],0);
  assert.equal(consolidated.at(-1)['الرصيد'],0.602);
});

test('يحافظ رابط الأستاذ على نطاق الكشف وهوية العميل ويعرض إجراء قبض واحد للفاتورة المفتوحة',()=>{
  const entries=[line('A','112',301,{remarks:'<test>'}),line('A','112',301)];
  const [row]=customerLedger(state,entries,{from,to}).rows;
  const links=[];
  const E=x=>String(x).replaceAll('<','&lt;');
  const ctx={state,tr,E,F:(n,d)=>n.toFixed(d),btn:(label,action)=>action+' '+E(label),
    link:(view,label,query)=>{links.push({view,query});return E(label);},
    table:(heads,rows,{total})=>[...heads,...rows.flat(),...total].join(' ')};
  const f={...filters,limit:to,flags:new Set(['remarks']),invoiceMap:new Map([['A',{balance:602}]])};
  const html=customerDetail(ctx,f,row);
  assert.match(html,/&lt;test>/);
  assert.doesNotMatch(html,/<test>|NaN|undefined/);
  assert.equal(html.match(/settle/g)?.length,1);
  assert.equal(html.match(/acc-invoice/g)?.length,1);
  assert.match(html,/0\.602/);
  assert.deepEqual(links[0],{view:'general-ledger',query:{...filters.gl,glPartyKey:'p1',partyType:'customer',
    groupBy:'none',account:'112'}});
  assert.doesNotMatch(customerDetail(ctx,{...f,limit:'2025-02-01'},row),/settle/);
});
