import { code, date, fail, moneyFor, scale, txt } from './engine.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { movementKey } from '../public/stock-trace.js';
import { landedExpenses, landedOffsets, landedShares } from '../public/stock-reports.js';

const invalidLines = () => fail('اختر من بند استلام واحد إلى 100 بند دون تكرار.');
const changed = () => fail('تغيّرت بيانات الاستلام المرتبط بسند تكلفة الوصول.');
const distributionError = () => fail('راجع أساس توزيع تكلفة الوصول ومجموع المبالغ.');

// A voucher amends the original receipts in open periods. Replaying a
// historical month must include its revalued receipts but never expose
// later invoices, service bills or the undistributed future balance.
export function landedCostAt(row,end) {
  if (row.date <= end) return row;
  if (row.cancelled) return;
  const lines = row.lines.filter(line => line.date <= end);
  if (!lines.length) return;
  const {kind,code,journalRef,account,method,version} = row;
  const charges = row.charges?.map((charge,index) => ({
    account:charge.account,amount:lines.reduce((sum,line)=>sum+line.shares[index],0),
    ...(charge.expenseDate <= end && {expenseRef:charge.expenseRef}),
  }));
  return {kind,code,journalRef,account,method,version,lines,partial:true,...(charges && {charges}),
    date:lines.reduce((first,line) => first < line.date ? first : line.date,lines[0].date),
    amount:lines.reduce((sum,line) => sum + line.amount,0)};
}

function offsetCharges(values,data,report,day,money) {
  const multiple = values.charges !== undefined;
  const source = multiple ? values.charges : [values];
  if (!Array.isArray(source) || !source.length || source.length > 50 ||
      multiple && (values.account || values.expenseRef)) distributionError();
  const allowed = new Set(landedOffsets(report.chartOfAccounts).map(row=>row.code));
  const expenses = landedExpenses(data.events,report,data.professional);
  const charges = source.map(raw=>{
    const amount = money(raw?.amount,'المبلغ',false);
    const expenseRef = txt(raw.expenseRef,'المرجع',80,true);
    let account = raw.account, expenseDate;
    if (expenseRef) {
      const expense = expenses.get(expenseRef);
      if (!expense || expense.date > day || expense.remaining < amount)
        fail('تجاوزت تكلفة الوصول الرصيد المتاح من فاتورة المصروف.');
      expenses.delete(expenseRef);
      account = expense.account;
      expenseDate = expense.date;
    }
    if (!allowed.has(account)) fail('اختر حساب مصروف أو التزام متاحًا لتكلفة الوصول.');
    return {account,expenseRef,amount,...(expenseDate && {expenseDate})};
  });
  const amount = charges.reduce((sum,row)=>sum+row.amount,0);
  if (!Number.isSafeInteger(amount) || multiple && values.amount !== undefined &&
      money(values.amount,'المبلغ',false) !== amount) distributionError();
  if (!multiple) return {amount,account:charges[0].account,expenseRef:charges[0].expenseRef};
  return {amount,charges,accounts:[...new Set(charges.map(c=>c.account))]};
}

// First settle the target totals for receipts, then split each one against
// the remaining offsets. Rounding each column separately would change the
// approved manual line totals or leave a negative residual on the last line.
function splitCharges(lines,charges) {
  const remaining = charges.map(c=>({value:c.amount}));
  for (const line of lines) {
    line.shares = line.amount ? landedShares(line.amount,'value',remaining) : charges.map(()=>0);
    if (!line.shares) distributionError();
    line.shares.forEach((part,i)=>{ remaining[i].value -= part; });
  }
  if (remaining.some(row=>row.value)) distributionError();
}

function checkDay(data,day,context) {
  validateInvoiceDate(data,day);
  const company = data.professional.find(row => row.kind === 'company');
  if (day <= company?.frozenThrough && context.role !== company.frozenRole)
    fail('التاريخ ضمن فترة تجميد الحسابات. راجع تاريخ الحركة أو صلاحية الاستثناء.');
}

export function stockLandedCostRecord({code:id, values},data,previous,ledger,context) {
  if (!['owner','accountant'].includes(context.role)) fail('ليست لديك صلاحية لهذه العملية');
  if (previous) {
    if (previous.cancelled || values.action !== 'cancel') fail('تعريف غير صالح');
    checkDay(data,previous.date,context);
    for (const line of previous.lines) checkDay(data,line.date,context);
    return {...previous,cancelled:true,reason:txt(values.reason,'سبب الإلغاء',500)};
  }
  if (values.action !== 'submit') fail('تعريف غير صالح');
  const day = date(values.date);
  checkDay(data,day,context);
  const money = moneyFor(data);
  const {method} = values;
  const note = txt(values.note,'الملاحظة',500,true);
  if (!Array.isArray(values.lines) || !values.lines.length || values.lines.length > 100) invalidLines();
  const report = ledger();
  const offsets = offsetCharges(values,data,report,day,money);
  const purchases = new Map(report.materialMoves.filter(row => !row.rejected && !row.recoveredFrom && (row.type === 'purchase' || row.type === 'stock_receipt'))
    .map(row => [movementKey(row),row]));
  const lines = values.lines.map(raw => {
    const ref = txt(raw?.ref,'المرجع',80);
    const lineNo = scale(raw.lineNo ?? 0,0,'رقم البند',true,50);
    const key = movementKey({ref,lineNo});
    const move = purchases.get(key);
    if (!move || move.date > day) invalidLines();
    purchases.delete(key);
    checkDay(data,move.date,context);
    const value = (move.acquisitionValue ?? move.value) - (move.landedCost ?? 0);
    if ((raw.expectedDate !== undefined && raw.expectedDate !== move.date) ||
        (raw.expectedItem !== undefined && raw.expectedItem !== move.item) ||
        (raw.expectedLocation !== undefined && raw.expectedLocation !== move.location) ||
        (raw.expectedQty !== undefined && raw.expectedQty !== move.qty) ||
        (raw.expectedValue !== undefined && raw.expectedValue !== value)) changed();
    return {ref,lineNo,date:move.date,item:move.item,location:move.location,qty:move.qty,value,
      ...(method === 'manual' && {amount:money(raw.amount)})};
  });
  const parts = landedShares(offsets.amount,method,lines);
  if (!parts) distributionError();
  lines.forEach((line,index) => { line.amount = parts[index]; });
  if (offsets.charges) splitCharges(lines,offsets.charges);
  return {date:day,...offsets,method,note,lines,journalRef:'LCV-'+code(id)};
}
