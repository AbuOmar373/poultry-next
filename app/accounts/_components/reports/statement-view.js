import {profitReport} from './profit-report.js';
import {balanceReport} from './balance-report.js';
import {statementValue,statementLedger} from './statement-report.js';
import {statementControls} from './statement-controls.js';
import {profitChart} from './profit-chart.js';

const join=parts=>parts.filter(Boolean).join(' · ');
const totalValue=(f,row)=>row.ratio?row.total:row.total/10**f.fxPrecision;

function exportStatement({tr,csv,trialMatches},f,heads) {
  const rows=f.rows.filter(row=>!trialMatches || trialMatches.has(row.code)).map(row=>{
    const amounts=f.columns.map((column,i)=>{
      if (row.heading) return '';
      const v=statementValue(f,row,i);
      return v===null?'':column.percent?v.toFixed(2)+'%':v;
    });
    if (f.showTotal) amounts.push(row.heading?'':totalValue(f,row));
    return [row.label,...amounts,row.name || '',row.number || '',row.ratio?'':f.currency,row.parent || '',row.depth==null?'':row.depth+1];
  });
  return csv((f.cash?'cash-flow-':f.balance?'balance-sheet-':'profit-and-loss-')+f.first+'-'+f.last+'-'+f.currency,
    [...heads,tr('اسم الحساب'),tr('رقم الحساب'),tr('العملة'),tr('الحساب الأب'),tr('المستوى')],rows);
}

function statementTable(ctx,f,heads) {
  const {tr,E,link,F}=ctx;
  const searchable=f.rows.some(row=>!row.summary);
  const headings=heads.map((name,i)=>{
    const col=f.columns[i-1];
    const bounds=col?[col.movementStart || (f.accumulate?f.first:col.first),col.last].join(' – '):'';
    const hint=i?tr('بحث'):tr('ابحث باسم الحساب أو رقمه');
    const heading='<th scope="col" title="'+E(bounds)+'"><bdi>'+E(name)+'</bdi>';
    if (!searchable) return heading+'</th>';
    return heading+'<input type="search" autocomplete="off" '+
      (i?'data-tb-column="'+i+'"':'data-tb-search')+' placeholder="'+E(hint)+'" aria-label="'+
      E(tr('بحث')+' · '+name)+'"></th>';
  }).join('');
  const types=new Map((ctx.state.chartOfAccounts ?? []).map(a=>[a.code,a.accountType]));
  function drill(row,label,column,accountName=false) {
    const filters=statementLedger(f,row,column);
    if (!filters) return E(label);
    if (accountName && f.balance && !row.isGroup) {
      const type=types.get(row.code);
      if (row.code==='112' || type==='Receivable') return link('receivables',label,filters);
      if (['211','212'].includes(row.code) || type==='Payable') return link('payables',label,filters);
    }
    return link('general-ledger',label,filters);
  }
  function cell(row,column,i) {
    if (row.heading) return '<td></td>';
    const value=column?statementValue(f,row,i):totalValue(f,row);
    if (value===null) return '<td>—</td>';
    const percent=column?.percent;
    const text=F(value,percent || row.ratio?2:f.fxPrecision)+(percent?'%':'');
    const original=percent?F(row.values[i]/10**f.fxPrecision,f.fxPrecision)+' '+f.currency:'';
    return '<td data-value="'+value+'"'+(value<0?' class="pl-negative"':'')+(original?' title="'+E(original)+'"':'')+
      '><bdi class="num">'+(value || percent?drill(row,text,column):E(text))+'</bdi></td>';
  }
  const rows=f.rows.map(row=>{
    const expanded=row.depth<3;
    const toggle=row.isGroup?'<button type="button" data-action="acc-tb-toggle" aria-expanded="'+expanded+
      '" aria-label="'+E(row.label)+'"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true">'+
      '<path d="m6 3 5 5-5 5" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg></button>':'';
    const cls=row.code==='net' || row.code==='credit'?'total':row.summary?'pl-subtotal':row.isGroup?'tb-group':'';
    const attrs=row.summary?' data-summary':' data-tb-code="'+E(row.code)+'" data-parent="'+E(row.parent)+
      '" data-depth="'+row.depth+'"'+(row.depth>3?' hidden':'');
    return '<tr class="'+cls+'" data-pl-code="'+E(row.code)+'"'+attrs+'><td><div class="tb-account">'+
      '<span aria-hidden="true">'+'&#8195;'.repeat(Math.min(14,row.depth || 0))+'</span>'+toggle+
      drill(row,row.label,undefined,true)+'</div></td>'+f.columns.map((col,i)=>cell(row,col,i)).join('')+
      (f.showTotal?cell(row):'')+'</tr>';
  }).join('');
  return '<div class="table-wrap"><table class="compact pl-table'+(f.cash?' cf-table':f.balance?' bs-table':'')+'" data-precision="'+f.fxPrecision+'">'+
    '<thead><tr>'+headings+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
}

function summary({tr,E,F},f) {
  const cards=f.summary || f.series;
  const year=!f.balance && !f.cash && f.columns.length===1 && f.frequency==='yearly' && !f.range;
  const names=year?[tr('إجمالي إيرادات السنة'),tr('إجمالي مصروفات السنة'),tr('ربح أو خسارة السنة')]:cards.map(s=>s.label);
  return '<div class="gl-balances">'+cards.map(({total},i)=>
    '<div><span>'+E(names[i])+'</span><strong'+(total<0?' class="pl-negative"':'')+'><bdi class="num">'+
    E(F(total/10**f.fxPrecision,f.fxPrecision))+'</bdi> <small>'+E(f.currency)+'</small></strong></div>').join('')+'</div>';
}

export function statements({tr,link},f) {
  const books=['noDefault','onlyBook','allBooks'].filter(k=>f.flags.has(k));
  const trial={...f.filters,from:f.gl.from,tbCurrency:f.currency,tbFrom:f.first,tbTo:f.last};
  if (f.gl.glMulti) trial.tbMulti=f.gl.glMulti;
  trial.tbFlags=[...(f.balance?['unclosed']:['noPriorClosing','noCurrentClosing']),...books].join(',');
  const related={...f.filters,from:f.gl.from,plFrom:f.first,plTo:f.last,plCurrency:f.currency,plFreq:f.frequency};
  if (f.gl.glMulti) related.plMulti=f.gl.glMulti;
  if (books.length) related.plFlags=books.join(',');
  return '<nav class="pl-statements">'+
    (f.balance || f.cash?link('profit-and-loss',tr('الأرباح والخسائر'),related):'')+
    (f.balance?'':link('balance-sheet',tr('المركز المالي'),related))+
    (f.cash?'':link('cash-flow',tr('التدفقات النقدية'),{...related,plFlags:[...books,'balances'].join(',')}))+
    (f.startYear===f.endYear?link('trial-balance',tr('ميزان المراجعة'),trial):'')+'</nav>';
}

export function renderProfit(ctx,from,exporting=false) {
  return renderStatement(ctx,profitReport(ctx,from),exporting);
}

export function renderBalance(ctx,from,exporting=false) {
  return renderStatement(ctx,balanceReport(ctx,from),exporting);
}

export function renderStatement(ctx,f,exporting) {
  const {tr,E,state,btn,panel}=ctx;
  const wrap=html=>'<div class="tb-report pl-report'+(f.cash?' cf-report':f.balance?' bs-report':'')+'">'+html+'</div>';
  if (f.error) return exporting?ctx.toast?.(f.error,true):wrap(statementControls(ctx,f));
  const heads=[f.cash?tr('البند'):tr('الحساب'),...f.columns.map(col=>col.label+(col.percent?' (%)':''))];
  if (f.showTotal) heads.push(tr('الإجمالي'));
  if (exporting) return exportStatement(ctx,f,heads);
  const title=join([state.name,f.first+' – '+f.last,f.currency]);
  const sub=join([f.template?.name,
    f.cash?(f.accumulate?tr('تتراكم الحركات حتى نهاية كل فترة، وتبدأ من جديد مع كل سنة مالية.'):
      tr('حركة كل فترة مستقلة، دون مستندات الافتتاح وإقفال النتيجة.')):
    f.view==='margin'?tr('الهامش نسبة من إجمالي إيرادات كل عمود.'):
    f.view==='growth'?tr('تبدأ كل مجموعة بمبلغ الفترة الأولى، ثم نسبة التغير عن الفترة السابقة.'):
    f.balance?(f.accumulate?tr('أرصدة الحسابات حتى نهاية كل فترة، شاملة قيود الإقفال.'):
      tr('صافي حركة الحسابات في كل فترة، دون الرصيد السابق.')):
    tr('الإيرادات والمصروفات على أساس الاستحقاق بعد تسويات التكلفة.'),
    f.currency!==f.fx.base?tr('سعر الصرف')+' '+f.fx.quote(f.currency,f.last)+' '+f.fx.base:'',
    f.cash && f.template?.standard?tr('تُحدّد بنود القالب من أنواع الحسابات وتصنيفاتها.'):
    f.cash && f.scoped?tr('يعرض القالب أثر الحسابات المختارة فقط.'):
    f.balance && f.template?tr('يعرض القالب حسابات المركز المالي المختارة فقط. الفرق لا يمثل ربح المزرعة.'):
    f.template?.mixed?tr('يعرض القالب حسابات الإيرادات والمصروفات فقط.'):'',
    f.cash && state.fx?.accounts?.length && f.actual.accounts.includes('FX1')?tr('تشمل النقدية القيمة الدفترية لمحافظ العملات.'):'',
    f.omitted?tr('التجميع يستبعد الحركات غير المسندة. أضف «دون تحديد» لتضمينها.'):'']);
  const notice=f.cash?(f.partial?tr('تختلف حصيلة البنود عن حركة النقدية في الأستاذ. راجع الحسابات والأبعاد والدفتر المحدد. يعتمد الرصيد الختامي على النقدية الفعلية.'):''):
    f.partial?tr('لا تشمل الأبعاد المختارة طرفي كل قيد. قد يتضمن الفرق مبالغ لا تمثل أرباحًا أو خسائر.'):
    f.opening?(f.startYear?.first===f.first?tr('توجد أرباح أو خسائر من سنوات مالية سابقة لم تُقفل.'):
      tr('يوجد رصيد نتيجة غير مقفل قبل بداية الفترة المحددة.')):'';
  const warning=notice?'<div class="tb-difference" role="status">'+E(notice)+'</div>':'';
  const actions=f.rows.some(r=>r.isGroup)?btn(tr('توسيع الكل'),'acc-tb-expand','','small ghost')+
    btn(tr('طي الكل'),'acc-tb-collapse','','small ghost'):'';
  const matches='<div class="tb-matches" role="status" hidden><span>'+E(tr('عدد الحسابات المطابقة'))+
    ' <bdi></bdi></span>'+btn(tr('مسح البحث'),'acc-tb-clear','','small ghost')+'</div>';
  const empty=f.empty?'<div class="tb-empty">'+E(tr('لا توجد حركات في الفترة'))+
    (f.template || f.cash?'':btn(tr('إظهار الحسابات الصفرية'),'acc-pl-zeros','','small'))+'</div>':'';
  const chartNames=f.cash?[tr('أنشطة التشغيل'),tr('أنشطة الاستثمار'),tr('أنشطة التمويل')]:
    f.balance?[tr('الأصول'),tr('الالتزامات'),tr('حقوق الملكية')]:null;
  const series=chartNames?f.series.map((s,i)=>({...s,label:chartNames[i]})):f.series;
  const chart=profitChart(ctx,{columns:f.columns,series,title:f.cash?tr('التدفقات النقدية'):f.balance?tr('المركز المالي'):'',
    accumulate:!f.cash && f.accumulate && (!f.template || f.columns.length>1),
    currency:f.currency,precision:f.fxPrecision});
  return wrap(statementControls(ctx,f)+warning+summary(ctx,f)+chart+
    panel(title,sub,matches+empty+statementTable(ctx,f,heads),actions)+statements(ctx,f));
}
