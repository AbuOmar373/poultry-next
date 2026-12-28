const join=parts=>parts.filter(Boolean).join(' · ');

function columns(tr,{flags,payable}) {
  return [tr('رقم السند'),tr('تاريخ الترحيل'),tr('تاريخ الاستحقاق'),tr('العمر بالأيام'),
    ...(payable?[tr('رقم فاتورة المورد'),tr('تاريخ فاتورة المورد')]:[]),
    ...(flags.has('terms')?[tr('شرط الدفع')]:[]),
    tr('المبلغ المفوتر'),tr('المسدد'),payable?tr('الإشعارات المدينة والمرتجعات'):tr('الإشعارات الدائنة'),tr('المبلغ المتبقي'),
    ...(payable?[tr('إيقاف السداد')]:[]),
    ...(flags.has('future')?[payable?tr('أمر الشراء'):tr('أمر شراء العميل'),tr('مراجع الدفعات اللاحقة'),
      tr('المبالغ المسددة لاحقًا'),tr('المتبقي بعد السداد اللاحق')]:[]),
    ...(flags.has('remarks')?[tr('الملاحظات')]:[]),tr('العملة')];
}

function ageLabels(tr,report) {
  const ranges=report.ar.ranges;
  return [tr('لم يحن الاستحقاق'),...ranges.map((end,i)=>(i?ranges[i-1]+1:0)+'–'+end),
    (ranges.at(-1)+1)+'+',tr('إجمالي المستحق')];
}

const ages=row=>[row.notDue,...row.buckets,row.totalDue];
const units=(value,precision)=>value/10**precision;
const money=({E,F},value,precision)=>'<bdi class="num">'+E(F(units(value,precision),precision))+'</bdi>';

// Each group belongs to one party and one currency. Keep the report-date
// balance separate from subsequent receipts, even when they fully settle it.
function cells(ctx,report,{items,total},exporting) {
  const {E,btn,tr}=ctx;
  const {flags,payable}=report;
  const text=value=>exporting?value:E(value);
  const amount=n=>exporting?units(n,total.precision):money(ctx,n,total.precision);
  const settlementButtons=new Set();
  const type=row=>row.employeeAdvance?tr('سلفة موظف'):ctx.TYPE?.[row.type] || row.meta?.voucherType || '';
  const hold=row=>row.hold || (payable && report.to===report.limit && report.holds?.get(row.ref));
  function reference(row) {
    if (exporting) return row.ref;
    const ref=row.event?btn(row.ref,'detail',row.ref,'small ghost'):ctx.refText(row.ref);
    const label=type(row);
    const tools=[ref];
    if (label) tools.push('<small>'+E(label)+'</small>');
    const bill=row.invoice;
    if (report.to===report.limit && bill?.balance>0 && row.outstanding>0 && !settlementButtons.has(row.ref) &&
        !hold(row) && ctx.isCurrent?.()!==false) {
      settlementButtons.add(row.ref);
      tools.push(btn(payable?tr('سداد'):tr('قبض'),'settle',row.ref,'small','wallet'));
    }
    return tools.join(' ');
  }
  function line(row) {
    const sum=row===total;
    const term=join([row.term,row.termIndex && String(row.termIndex),row.percent && row.percent+'%']);
    const later=(row.futurePayments ?? []).map(p=>join([p.ref,p.date,p.referenceNo,p.referenceDate]));
    const held=!sum && hold(row);
    return [
      ...(exporting?[total.party,sum?'':type(row)]:[]),
      sum?text(tr('الإجمالي')):reference(row),text(row.date || ''),text(row.due || ''),text(row.age ?? ''),
      ...(payable?[text(row.billNo || ''),text(row.billDate || '')]:[]),
      ...(flags.has('terms')?[text(term)]:[]),
      amount(row.invoiced),amount(row.paid),amount(row.credit),amount(row.outstanding),
      ...(payable?[held?text(join([tr('موقوفة السداد'),held.releaseDate,held.reason])):'']:[]),
      ...(flags.has('future')?[text(row.order || ''),text(later.join('، ')),amount(row.future),amount(row.remaining)]:[]),
      ...(flags.has('remarks')?[text(row.remarks || '')]:[]),text(total.currency),
      ...(exporting && flags.has('ageing')?ages(row).map(amount):[]),
    ];
  }
  return {rows:items.map(line),subtotal:line(total)};
}

export function customerOpenItems(ctx,report,group) {
  const {rows,subtotal}=cells(ctx,report,group,false);
  return '<div class="cs-open">'+ctx.table(columns(ctx.tr,report),rows,{compact:true,total:subtotal})+'</div>';
}

export function customerAgeing(ctx,report,group) {
  if (!group) return '';
  const {tr,E,table}=ctx;
  const {total}=group;
  const basis=report.basis==='bill'?tr('العمر من تاريخ فاتورة المورد أو الترحيل عند غيابه'):
    report.basis==='posting'?tr('العمر من تاريخ الترحيل'):tr('العمر من الاستحقاق أو الترحيل عند غيابه');
  const title=join([report.payable?tr('توزيع أعمار الذمم الدائنة'):tr('توزيع أعمار الذمم'),basis,report.ar.asOf,total.currency]);
  const headers=[...ageLabels(tr,report),tr('المبلغ المتبقي')];
  const row=[...ages(total),total.outstanding].map(n=>money(ctx,n,total.precision));
  return '<div class="cs-age"><h3>'+E(title)+'</h3>'+table(headers,[row],{compact:true})+'</div>';
}

export function customerOpenCSV(ctx,report,groups) {
  const {tr}=ctx;
  const heads=[report.payable?(report.partyType==='other'?tr('الطرف'):tr('المورد')):tr('العميل'),tr('نوع المستند'),...columns(tr,report),
    ...(report.flags.has('ageing')?ageLabels(tr,report):[])];
  const rows=groups.flatMap(group=>{
    const {rows,subtotal}=cells(ctx,report,group,true);
    return [...rows,subtotal];
  });
  return {heads,rows};
}
