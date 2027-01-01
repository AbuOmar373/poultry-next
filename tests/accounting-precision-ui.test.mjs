import assert from 'node:assert/strict';
import test from 'node:test';
import { createFormat } from '../app/_components/format.js';
import { createFields } from '../app/_components/fields.js';
import { open } from '../app/accounts/_components/ledger/professional-setup.js';
import { previewImport } from '../app/accounts/_components/ledger/imports.js';
import { accountingInput, extraAccountingFields, invoiceAmount } from '../app/accounts/_components/ledger/forms.js';
import { renderFinancialTable } from '../app/accounts/_components/reports/financial.js';
import { render as notes } from '../app/accounts/_components/invoices/lines.js';

function screen(baseCurrency) {
  const state = { name:'Farm', mode:'live', start:'2026-01-01', baseCurrency, events:[], closedThrough:'', invoices:[] };
  const ui = { model:{state}, i18n:{tr:String, locale:()=>'en-GB'}, widgets:{} };
  ui.format = createFormat(ui);
  return { state, model:ui.model, tr:String, ...ui.format, ...createFields(ui),
    month:'2026-01', params:new URLSearchParams(), csv:(_view,_headers,rows)=>rows };
}

test('تعرض الشركة دقة العملة وتحتفظ نسب الضريبة بدقتها عند تغيير عملة الدفتر', () => {
  const ctx = screen('KWD');
  let html;
  open({...ctx, isOwner:true,dialog:(_title,_name,body)=>{ html=body; }},'acc-pconfig-company','company');
  assert.match(html,/KWD · [^<>]*1\.000/);
  assert.match(html,/SAR · [^<>]*1\.00</);
  assert.equal(ctx.nf('amount','').step,'0.001');
  assert.equal(extraAccountingFields('purchase',ctx).find(f=>f.name==='taxRate').step,'0.01');
  assert.equal(invoiceAmount({balance:1005},ctx.state),'1.005');
  assert.equal(invoiceAmount({foreign:{balance:105,precision:2}},ctx.state),'1.05');
  assert.match(ctx.M(1005),/>1\.005</);
  ctx.model.state = {baseCurrency:'SAR'};
  assert.equal(ctx.nf('amount','').step,'0.01');
  assert.match(ctx.M(1005),/>10\.05</);
});

test('تتوافق معاينة الأرصدة الافتتاحية ومجاميع القيد مع دقة الدفتر', () => {
  const ctx = screen('BHD');
  const raw = 'ref,party,direction,amount,dueDate,note\nP,Vendor,ap,0.001,,';
  assert.equal(previewImport(raw,'opening',ctx)[0].amount,'0.001');
  assert.throws(()=>previewImport(raw,'opening',screen('SAR')));
  assert.throws(()=>previewImport(raw.replace('0.001','0.0001'),'opening',ctx));
  const totals = {};
  const form = {
    id:'acc-journal',dataset:{value:''},
    elements:{
      debit0:{value:'1.003'},credit0:{value:''},debit1:{value:''},credit1:{value:'1.002'},
      namedItem(name) { return this[name] ?? null; },
    },
    querySelectorAll:key=>key==='[data-line]'?[{dataset:{line:'0'}},{dataset:{line:'1'}}]:[],
    querySelector:key=>key==='.acc-line-totals'?totals:{},
  };
  accountingInput({form},ctx);
  assert.match(totals.innerHTML,/>1\.003</);
  assert.match(totals.innerHTML,/>0\.001</);
});

test('تصدير البيانات المالية والإشعارات يحافظ على أجزاء الألف ويفصل عملة الفاتورة', () => {
  const ctx = screen('OMR');
  const rows = renderFinancialTable('profit-and-loss',ctx,
    {heads:[],lines:[['A',1,{bold:true,value:-25},{percent:2.5},{units:2}]]}, true);
  assert.deepEqual(rows,[['A',0.001,-0.025,'2.50%',2]]);
  const note = {type:'credit_note',date:ctx.state.start,net:1001,tax:150,total:1151};
  ctx.state.notes=[note,{...note,foreign:{total:299,precision:2,currency:'USD'}}];
  const [base,foreign] = notes(ctx,true);
  assert.deepEqual(base.slice(6,10),[1.001,0.15,1.151,1.151]);
  assert.deepEqual(base.slice(-2),['OMR',-1.151]);
  assert.deepEqual(foreign.slice(6,10),[1.001,0.15,1.151,2.99]);
  assert.deepEqual(foreign.slice(-2),['USD',-1.151]);
});
