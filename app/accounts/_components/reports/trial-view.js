import {trialBalance} from './trial-report.js';
import {trialControls} from './trial-controls.js';

const join=parts=>parts.filter(Boolean).join(' · ');

function exportTrial(ctx,f,heads) {
  const {tr,trialDetails,trialMatches}=ctx;
  // Preserve the seven-column format of programmatic financial exports.
  const extra=trialDetails?[tr('اسم الحساب'),tr('رقم الحساب'),tr('العملة'),tr('الحساب الأب'),tr('المستوى')]:[];
  const numbers=values=>values.map(value=>value/10**f.fxPrecision);
  const rows=f.rows.filter(row=>!trialMatches || trialMatches.has(row.code)).map(row=>[
    row.label,...numbers(row.values),...(trialDetails?[row.name,row.number,f.currency,row.parent,row.depth+1]:[]),
  ]);
  if (!trialMatches) rows.push([tr('الإجمالي'),...numbers(f.total),...(trialDetails?['','',f.currency,'','']:[])]);
  return ctx.csv('trial-balance-'+f.first+'-'+f.last+'-'+f.currency,[...heads,...extra],rows);
}

function trialTable(ctx,f,heads) {
  const {tr,E,link,F}=ctx;
  const numeric=values=>values.map(value=>'<td data-amount="'+value+'"><bdi class="num">'+
    E(F(value/10**f.fxPrecision,f.fxPrecision))+'</bdi></td>').join('');
  const labels=heads.map((name,i)=>{
    const hint=i ? tr('بحث') : tr('ابحث باسم الحساب أو رقمه');
    return '<th scope="col">'+E(name)+'<input type="search" autocomplete="off" '+
      (i?'data-tb-column="'+i+'"':'data-tb-search')+' placeholder="'+E(hint)+'" aria-label="'+
      E(tr('بحث')+' · '+name)+'"></th>';
  }).join('');
  const rows=f.rows.map(r=>{
    const expanded=r.depth<3;
    const toggle=r.isGroup?'<button type="button" data-action="acc-tb-toggle" aria-expanded="'+expanded+
      '" aria-label="'+E(r.label)+'"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true">'+
      '<path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg></button>':'';
    const account=link('general-ledger',r.label,{account:r.code,...f.gl});
    return '<tr data-tb-code="'+E(r.code)+'" data-parent="'+E(r.parent)+'" data-depth="'+r.depth+'"'+
      (r.isGroup?' class="tb-group"':'')+(r.depth>3?' hidden':'')+'><td><div class="tb-account">'+
      '<span aria-hidden="true">'+('&#8195;'.repeat(Math.min(14,r.depth)))+'</span>'+toggle+account+
      '</div></td>'+numeric(r.values)+'</tr>';
  }).join('');
  const message=rows?'':'<tr><td colspan="7"><div class="tb-empty">'+E(tr('لا توجد حركات في الفترة'))+
    (f.flags.has('zeros')?'':ctx.btn(tr('إظهار الحسابات الصفرية'),'acc-tb-zeros','','small'))+'</div></td></tr>';
  return '<div class="table-wrap"><table class="compact" data-precision="'+f.fxPrecision+'">'+
    '<thead><tr>'+labels+'</tr></thead><tbody>'+rows+message+
    '<tr class="total"><td>'+E(tr('الإجمالي'))+'</td>'+numeric(f.total)+'</tr></tbody></table></div>';
}

export function renderTrial(ctx,from,exporting=false) {
  const {tr,E,state,F,btn,panel}=ctx;
  const f=trialBalance(ctx,from);
  const heads=[tr('الحساب'),tr('أول المدة مدين'),tr('أول المدة دائن'),tr('مدين'),tr('دائن'),
    tr('آخر المدة مدين'),tr('آخر المدة دائن')];
  if (exporting) return f.error?ctx.toast?.(f.error,true):exportTrial(ctx,f,heads);
  const controls=trialControls(ctx,f);
  if (f.error) return '<div class="tb-report">'+controls+'</div>';
  const title=join([state.name,f.year?.name,f.first+' – '+f.last,f.currency]);
  const format=n=>F(Math.abs(n)/10**f.fxPrecision,f.fxPrecision);
  const differences=[tr('رصيد افتتاحي'),tr('حركة الفترة'),tr('رصيد ختامي')].map((name,i)=>{
    const diff=f.total[2*i]-f.total[2*i+1];
    return diff?join([name,format(diff),diff>0?tr('مدين'):tr('دائن')]):'';
  }).filter(Boolean);
  const status=differences.length?'<div class="tb-difference">'+E(tr('فرق بين المدين والدائن'))+
    ' · '+E(differences.join(' | '))+'</div>':'';
  const summary=join([f.rows.length ? tr('يشمل رصيد أول المدة المستندات الافتتاحية. اختر حسابًا لمراجعة حركته.'):'',
    f.currency!==f.fx.base ? tr('سعر الصرف')+' '+f.fx.quote(f.currency,f.last)+' '+f.fx.base:'',
    ...Object.values(f.filters)]);
  const actions=f.rows.some(r=>r.isGroup)?btn(tr('توسيع الكل'),'acc-tb-expand','','small ghost')+
    btn(tr('طي الكل'),'acc-tb-collapse','','small ghost'):'';
  const matches='<div class="tb-matches" role="status" hidden><span>'+E(tr('عدد الحسابات المطابقة'))+
    ' <bdi></bdi></span>'+btn(tr('مسح البحث'),'acc-tb-clear','','small ghost')+'</div>';
  const hint='<p class="caption tb-help">'+E(tr('للمقارنة اكتب قيمة مثل'))+
    ' <bdi dir="ltr">&gt;5</bdi>، <bdi dir="ltr">=10</bdi>، <bdi dir="ltr">5:10</bdi></p>';
  return '<div class="tb-report">'+controls+panel(title,summary,
    status+matches+trialTable(ctx,f,heads)+(f.rows.length?hint:''),actions)+'</div>';
}
