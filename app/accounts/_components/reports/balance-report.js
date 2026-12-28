import {buildStatement} from './statement-report.js';

// Retain the signed opening difference even when the current year's loss
// completely offsets it. Closing vouchers already posted to equity belong
// in the statement. No entry or adjustment is posted by this calculation.
function finishBalance(f,safe,tr) {
  const [assets,liabilities,equity]=f.series;
  const difference=(a,l,e)=>safe(safe(a-l)-e);
  // ERPNext tracks the pre-period balance only on the ordinary time axis.
  const opening=f.group || f.template?0:difference(assets.opening,liabilities.opening,equity.opening);
  const carry=f.accumulate?opening:0;
  const calculated=(code,label,values,total)=>({code,label,values,total,summary:true,calculated:true});
  if (carry) f.rows.push(calculated('unclosed',f.partial?tr('فرق الرصيد الافتتاحي'):tr('أرباح أو خسائر الفترات السابقة غير المقفلة'),
    f.columns.map(()=>carry),carry));
  const residual=(a,l,e)=>safe(difference(a,l,e)-carry);
  const label=f.template?tr('فرق حسابات القالب'):f.partial?tr('فرق الحسابات ضمن النطاق'):tr('الربح أو الخسارة المؤقتة');
  const provisional=calculated('provisional',label,
    assets.values.map((value,i)=>residual(value,liabilities.values[i],equity.values[i])),
    residual(assets.total,liabilities.total,equity.total));
  f.rows.push(provisional);
  const credit=(l,e,p)=>safe(safe(l+e)+safe(carry+p));
  if (!f.template) f.rows.push(calculated('credit',tr('الإجمالي (دائن)'),
    liabilities.values.map((v,i)=>credit(v,equity.values[i],provisional.values[i])),
    credit(liabilities.total,equity.total,provisional.total)));
  const summary=[...f.series,provisional];
  return {...f,opening,summary,empty:f.empty && !carry};
}

export function balanceReport(ctx,from) {
  const {tr}=ctx;
  return buildStatement(ctx,from,new Map([
    ['asset',tr('إجمالي الأصول (مدين)')],
    ['liability',tr('إجمالي الالتزامات (دائن)')],
    ['equity',tr('إجمالي حقوق الملكية (دائن)')],
  ]),finishBalance,true);
}
