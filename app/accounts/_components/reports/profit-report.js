import {buildStatement} from './statement-report.js';

export {statementLedger as profitLedger,statementValue as profitValue} from './statement-report.js';

function finishProfit(f,safe,tr) {
  const [income,expense]=f.series;
  const net={code:'net',label:tr('صافي الربح أو الخسارة'),summary:true,
    values:income.values.map((v,i)=>safe(v-expense.values[i])),total:safe(income.total-expense.total)};
  f.series.push(net);
  f.rows.push(net);
  return f;
}

export function profitReport(ctx,from) {
  const {tr}=ctx;
  return buildStatement(ctx,from,new Map([
    ['income',tr('إجمالي الإيرادات')],['expense',tr('إجمالي المصروفات')],
  ]),finishProfit);
}
