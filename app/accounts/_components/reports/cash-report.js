import {buckets,dimensions,periodIndex,statementScope} from './statement-report.js';
import {cashTypes} from './cash-types.js';
import {cashIfrs} from './cash-ifrs.js';
import {statementTemplates} from './statement-templates.js';
import {profitPeriod} from '../../../../public/profit-filters.js';

function standard(types,tr) {
  const line=(code,label,keys=[code],sign=1)=>({code,label,sign,
    accounts:[...types].filter(([,type])=>keys.includes(type)).map(([id])=>id)});
  return [[
    line('result',tr('صافي الربح أو الخسارة'),['income','expense','depreciation']),
    line('depreciation',tr('الإهلاك'),['depreciation'],-1),
    line('receivable',tr('صافي التغير في الذمم المدينة')),
    line('payable',tr('صافي التغير في الذمم الدائنة')),
    line('stock',tr('صافي التغير في المخزون')),
    // Depreciation is already added back above. Offset it against accumulated
    // depreciation here, keeping allocations to inventory in the statement.
    line('other',tr('صافي التغير في حسابات المركز المالي الأخرى'),['other','depreciation']),
  ],[line('fixed',tr('صافي التغير في الأصول الثابتة'))],
    [line('equity',tr('صافي التغير في حقوق الملكية'))]];
}

function calculate(f,postings,state,tr) {
  const {group,template,accumulate,periods,flags}=f;
  const axis=buckets(group,tr);
  if (!axis.length) return {...f,error:tr('لا توجد قيم لهذا البعد. اختر «دون تحديد» لعرض الحركات غير المسندة.')};
  const types=cashTypes(state);
  const scoped=template && !template.standard;
  if (scoped) {
    const selected=new Set(template.accounts);
    for (const id of types.keys()) if (!selected.has(id)) types.delete(id);
  }
  const cash=[...types].filter(([,type])=>type==='cash').map(([id])=>id);
  const onlyCash=types.size===cash.length && !!scoped;
  const rules=template?.standard?cashIfrs(state,types,tr):standard(types,tr);
  const width=periods.length;
  const size=width*axis.length;
  if (size>2400 || size*(types.size+40)>1500000)
    return {...f,error:tr('قلّل عدد الفترات أو قيم البُعد لعرض التقرير.')};
  const columns=axis.flatMap(([dimension,name])=>periods.map((p,i)=>({
    ...p,dimension,initial:i===0,reset:!accumulate || i===0 || periods[i-1].movementStart!==p.movementStart,
    count:!accumulate || i===width-1 || periods[i+1].movementStart!==p.movementStart,
    label:name?name+' · '+p.label:p.label,
  })));
  const offsets=new Map(axis.map(([key],i)=>[key,i*width]));
  const safe=n=>{
    if (!Number.isSafeInteger(n)) throw new RangeError(tr('تجاوز مجموع الأرصدة دقة الحساب.'));
    return n;
  };
  const blank=()=>Array(size).fill(0);
  const amounts=new Map(),valuations=new Map();
  let opening=0,omitted=false;
  for (const line of postings) {
    const {account,credit,debit}=line;
    const type=types.get(account);
    if (!type || line.periodClosing || line.cancelled) continue;
    if (line.opening) {
      if (!group && type==='cash') opening=safe(opening+safe(debit-credit));
      continue;
    }
    const offset=offsets.get(group?.read(line) || '');
    if (offset===undefined) {omitted=true;continue;}
    const i=offset+periodIndex(periods,line.date);
    if (!amounts.has(account)) amounts.set(account,blank());
    const values=amounts.get(account);
    values[i]=safe(values[i]+safe(credit-debit));
    // A company may assign revaluation to a shared account. Exclude only
    // the valuation legs from operating cash, preserving ordinary postings.
    if (template?.standard && line.meta?.fxControl==='unrealized') {
      if (!valuations.has(account)) valuations.set(account,blank());
      const changes=valuations.get(account);
      changes[i]=safe(changes[i]+safe(credit-debit));
    }
  }
  if (accumulate) for (const values of [...amounts.values(),...valuations.values()]) {
    for (let i=1;i<size;i++) if (!columns[i].reset) values[i]=safe(values[i]+values[i-1]);
  }

  const rows=[],series=[];
  function row(code,label,values,options={}) {
    const total=values.reduce((sum,n,i)=>columns[i].count?safe(sum+n):sum,0);
    return {code,label,values,total,...options};
  }
  function sum(items,sign=1) {
    const values=blank();
    for (const item of items) if (item)
      for (let i=0;i<size;i++) values[i]=safe(values[i]+sign*item[i]);
    return values;
  }
  const fxAccounts=template?.standard?[...rules[0].find(r=>r.code==='CF_ADJ_FX').accounts,...valuations.keys()]:[];
  const byAccount=(ids,sign,fx=false)=>sum(ids.map(id=>fx && valuations.has(id)?valuations.get(id):amounts.get(id)),sign);
  function breakdown(parent,ids,sign) {
    for (const id of ids) {
      const account=f.accounts.get(id);
      if (!amounts.has(id) || !account) continue;
      rows.push(row(parent+':'+id,account.label,byAccount([id],sign,parent==='CF_ADJ_FX'),{
        accounts:[id],number:account.number || id,name:account.name,depth:2,parent,
      }));
    }
  }
  const sections=[
    ['operating',tr('التدفقات النقدية من التشغيل'),tr('صافي النقد من التشغيل')],
    ['investing',tr('التدفقات النقدية من الاستثمار'),tr('صافي النقد من الاستثمار')],
    ['financing',tr('التدفقات النقدية من التمويل'),tr('صافي النقد من التمويل')],
  ];
  if (!onlyCash) sections.forEach(([key,title,label],index)=>{
    const parent='section-'+key;
    const byCode=new Map(),parts=[];
    const header=row(parent,title,blank(),{depth:0,isGroup:true,heading:true,calculated:true});
    rows.push(header);
    for (const spec of rules[index]) {
      const {code,label,sign}=spec;
      const accounts=code==='CF_ADJ_FX'?fxAccounts:spec.accounts;
      const values=spec.sum?sum(spec.sum.map(id=>byCode.get(id))):byAccount(accounts,sign,code==='CF_ADJ_FX');
      byCode.set(code,values);
      if (!spec.sum) parts.push(values);
      if (scoped && !accounts.length) continue;
      const details=!!template && flags.has('details') && accounts?.some(id=>amounts.has(id));
      rows.push(row(code,label,values,{depth:1,parent,accounts,isGroup:details,calculated:!!spec.sum}));
      if (details) breakdown(code,accounts,sign);
    }
    const subtotal=row(key,label,sum(parts),{summary:true,calculated:true});
    if (scoped && !rows.at(-1).parent) rows.pop();
    else rows.push(subtotal);
    series.push(subtotal);
  });
  const actual=row('actual',tr('حركة النقدية في الأستاذ'),byAccount(cash,-1),{accounts:cash,summary:true});
  const indirect=onlyCash?actual.values:sum(series.map(s=>s.values));
  const exchange=byAccount(fxAccounts,1,true);
  const difference=actual.values.map((v,i)=>safe(safe(v-indirect[i])-exchange[i]));
  const partial=!!cash.length && difference.some(Boolean);
  const net=row('net',scoped && !onlyCash?tr('صافي أثر حسابات القالب'):tr('صافي التغير في النقدية'),indirect,
    {summary:true,accounts:partial || exchange.some(Boolean)?undefined:cash});
  const balances=!group && cash.length && flags.has('balances');
  let closing;
  if (balances) {
    const starts=[],ends=[];
    let prior=opening;
    for (const [i,v] of actual.values.entries()) {
      if (columns[i].reset) prior=ends.at(-1) ?? opening;
      starts.push(prior);
      ends.push(safe(prior+v));
    }
    rows.push({code:'opening',label:tr('رصيد أول المدة'),values:starts,total:opening,summary:true,calculated:true});
    closing={code:'closing',label:tr('رصيد آخر المدة'),values:ends,total:ends.at(-1),summary:true,accounts:cash,balance:true};
  }
  if (onlyCash && flags.has('details')) breakdown('net',cash,-1);
  rows.push(net);
  if (template?.standard) rows.push(row('CF_FX_EFFECT',tr('أثر تغير أسعار الصرف'),exchange,{summary:true,accounts:fxAccounts}));
  if (partial) {
    if (!template?.standard) rows.push(row('difference',tr('فرق المطابقة مع النقدية'),difference,{summary:true,calculated:true}));
    rows.push(actual);
  }
  if (balances) rows.push(closing);
  if (template?.standard) {
    const calculated={summary:true,calculated:true};
    const get=code=>rows.find(item=>item.code===code);
    const [operating]=series;
    const assets=get('CF_INV100'),dividends=get('CF_FIN300'),interest=get('CF_OP200');
    const ratio=(amount,payout,cost)=>safe(payout+cost)?Number((amount/(payout+cost)).toFixed(2)):0;
    // A ratio is recomputed from the combined flows, never summed over time.
    rows.push(row('CF_VALIDATION',tr('فرق المطابقة مع النقدية'),difference,calculated),
      row('CF_FREE_CASH',tr('التدفق النقدي الحر'),sum([operating.values,assets.values]),calculated),
      {code:'CF_COVERAGE',label:tr('نسبة تغطية التدفقات النقدية'),...calculated,ratio:true,
        values:operating.values.map((v,i)=>ratio(v,dividends.values[i],interest.values[i])),
        total:ratio(operating.total,dividends.total,interest.total)});
  }
  return {...f,columns,rows,series,summary:[...series,net],actual,omitted,partial,scoped,onlyCash,
    empty:!amounts.size && !opening,showTotal:!!group || !accumulate && f.frequency!=='yearly'};
}

export function cashReport(ctx,from) {
  const {state,tr,params}=ctx;
  const flags=new Set((params.get('plFlags') || '').split(','));
  const direct=params.get('plView')==='direct';
  const ids=new Set(state.trial.map(row=>row.account));
  const templates=statementTemplates(state).filter(row=>row.accounts.some(id=>ids.has(id)));
  // A user-defined template may already own the IFRS reference.
  const ref=templates.some(row=>row.ref==='IFRS')?'@IFRS':'IFRS';
  templates.unshift({ref,name:tr('التدفقات النقدية وفق نموذج IFRS'),standard:true});
  const template=direct?undefined:templates.find(t=>t.ref===params.get('plTemplate'));
  const accumulate=!template && !direct && flags.has('accumulate');
  const dates=profitPeriod(ctx,from,accumulate);
  const {report,postings}=statementScope(ctx,dates,flags,template,'cash');
  const groups=dimensions(state,report,tr);
  const group=direct || template?undefined:groups.find(d=>d.key===params.get('plGroup'));
  const f={...report,cash:true,groups,group,templates,template,accumulate,flags,view:direct?'direct':'report'};
  if (f.error) return f;
  if (direct) return {...f,postings};
  if (params.has('plTemplate') && !template) return {...f,error:tr('راجع حسابات القائمة المالية.')};
  if (!template && params.has('plGroup') && !group) return {...f,error:tr('البُعد المحاسبي غير متاح.')};
  try {return calculate(f,postings,state,tr);}
  catch (error) {
    if (error instanceof RangeError) return {...f,error:error.message};
    throw error;
  }
}
