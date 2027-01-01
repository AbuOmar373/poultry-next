import {currencyPrecision} from '../../../../public/base-currency.js';
import {arrange,merge} from '../reports/gl-report.js';

const split=balance=>({debit:Math.max(0,balance),credit:Math.max(0,-balance)});

// Group balances in the GL are debit-positive. A supplier statement shows
// the credit balance as positive while retaining the actual debit/credit legs.
function statementItems({flags,groupBy,payable},row) {
  const sign=payable?-1:1;
  const options={flags,group:groupBy,partyAccounts:new Set(row.entries.map(line=>line.account))};
  const entries=merge(row.entries,options);
  let movements,debit=0,credit=0;
  if (groupBy==='account' || groupBy==='voucher') {
    // arrange assigns a running balance in each group. Keep the source
    // balances intact so exporting or changing the grouping is repeatable.
    const groups=arrange([...row.openingEntries,...entries.map(line=>({...line}))],options);
    movements=groups.items;
    if (payable) for (const item of movements) if (item.balance) item.balance=-item.balance;
    ({debit,credit}=groups.total);
  } else {
    movements=entries.map(line=>{
      debit+=line.debit;
      credit+=line.credit;
      return {...line,balance:row.opening+sign*(debit-credit)};
    });
  }
  return [
    {kind:'opening',balance:row.opening},...movements,
    {kind:'total',debit,credit,balance:payable?credit-debit:debit-credit},
    {kind:'closing',balance:row.closing},
  ];
}

function columns(tr,{flags,payable}) {
  return [tr('التاريخ'),tr('نوع الحركة'),tr('المرجع'),tr('السند المقابل'),tr('الحساب'),
    tr('مدين'),tr('دائن'),tr('الرصيد'),
    ...(payable?[tr('رقم فاتورة المورد'),tr('تاريخ فاتورة المورد'),tr('رقم الشيك أو المرجع'),tr('تاريخ المرجع')]:[]),
    ...(flags.has('transaction')?[tr('مدين بعملة المعاملة'),tr('دائن بعملة المعاملة'),tr('عملة المعاملة'),tr('سعر الصرف')]:[]),
    ...(flags.has('remarks')?[tr('الملاحظات')]:[])];
}

function cells(ctx,report,row,exporting) {
  const {tr,E,F,btn,link,state}=ctx;
  const {flags,gl,groupBy,precision=currencyPrecision(report.base),invoiceMap,payable}=report;
  const partyType=payable?row.partyType || report.partyType || 'supplier':'customer';
  const title={opening:tr('رصيد افتتاحي'),closing:tr('رصيد ختامي'),subtotal:tr('إجمالي المجموعة'),total:tr('الإجمالي')};
  const label=code=>[code,state.accounts?.[code]?.[0]].filter(Boolean).join(' · ');
  const text=value=>exporting?value:E(value);
  const amount=(value,places=precision)=>{
    if (value==null) return '';
    const n=value/10**places;
    return exporting?n:'<bdi class="num">'+E(F(n,places))+'</bdi>';
  };
  const ledger=(value,filters)=>exporting?value:link('general-ledger',value,
    {...gl,glPartyKey:row.key,partyType,groupBy:'none',...filters});
  const detail=ref=>exporting?ref:btn(ref,'detail',ref,'small ghost');
  const seen=new Set();
  function reference(line) {
    const {ref,meta,linked}=line;
    const voucher=meta.voucherRef || ref;
    const related=voucher!==ref?ledger(voucher,{voucher}):'';
    const reference=[related,linked?detail(ref):ledger(ref,{voucher:ref})].filter(Boolean).join(' · ');
    const bill=invoiceMap?.get(ref);
    if (exporting || !bill || seen.has(ref)) return reference;
    seen.add(ref);
    const tools=[];
    if (bill.balance>0 && report.to===report.limit && ctx.isCurrent?.()!==false) {
      if (payable && report.holds?.has(ref)) tools.push('<small class="bad">'+E(tr('موقوفة السداد'))+'</small>');
      else tools.push(btn(payable?tr('سداد'):tr('قبض'),'settle',ref,'small','wallet'));
    }
    if (meta.voucherCode===(payable?'purchase':'sale')) tools.push(btn(tr('طباعة الفاتورة'),'acc-invoice',ref,'small ghost'));
    return [reference,...tools].join(' ');
  }
  function summary(item) {
    const {first,kind,balance}=item;
    let value=title[kind];
    if (kind==='group') value=groupBy==='account'?label(first.account):
      [first.meta.voucherType,first.meta.voucherRef || first.ref].filter(Boolean).join(' · ');
    const name=exporting?value:'<strong class="cs-'+kind+'">'+E(value)+'</strong>';
    const {debit,credit}=kind==='opening' || kind==='closing'?split(payable?-balance:balance):item;
    return ['',name,'','','',amount(debit),amount(credit),amount(balance),
      ...(payable?['','','','']:[]),
      ...(flags.has('transaction')?['','','','']:[]),...(flags.has('remarks')?['']:[])];
  }
  return statementItems(report,row).map(line=>{
    if (line.kind) return summary(line);
    const {meta,account,date,debit,credit,balance}=line;
    const against=meta.againstVoucher;
    const counterpart=!against || against===line.ref?'':invoiceMap?.has(against)?detail(against):text(against);
    const type=meta.installmentNo ? meta.voucherType+' · '+tr('القسط')+' '+meta.installmentNo : meta.voucherType;
    return [text(date),text(type),reference(line),counterpart,ledger(label(account),{account}),
      amount(debit),amount(credit),amount(balance),
      ...(payable?[meta.billNo,meta.billDate,meta.referenceNo,meta.referenceDate].map(value=>text(value || '')):[]),
      ...(flags.has('transaction')?[amount(meta.transactionDebit,meta.transactionPrecision),
        amount(meta.transactionCredit,meta.transactionPrecision),text(meta.transactionCurrency),text(meta.rate ?? '')]:[]),
      ...(flags.has('remarks')?[text(meta.remarks || '')]:[])];
  });
}

export function customerDetail(ctx,report,row) {
  const lines=cells(ctx,report,row,false);
  const total=lines.pop();
  return '<div class="cs-ledger">'+ctx.table(columns(ctx.tr,report),lines,{compact:true,total})+'</div>';
}

export function customerDetailCSV(ctx,report,rows) {
  const {tr}=ctx;
  return {
    heads:[report.payable?(report.partyType==='other'?tr('الطرف'):tr('المورد')):tr('العميل'),tr('العملة'),...columns(tr,report)],
    rows:rows.flatMap(row=>cells(ctx,report,row,true).map(line=>[row.name || row.party,report.base,...line])),
  };
}
