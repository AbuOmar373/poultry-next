import {ledgerPostings} from './gl-report.js';
import {statementBooks} from './statement-books.js';
import {statementTemplates} from './statement-templates.js';
import {statementAccounts} from '../ledger/account-scope.js';
import {profitPeriod} from '../../../../public/profit-filters.js';
import {dimensionDefinitions,dimensionKey} from '../../../../public/accounting-dimensions.js';
import {baseCurrency} from '../../../../public/base-currency.js';
import {ledgerSelections} from '../../../../public/ledger-filters.js';

export function dimensions(state,f,tr) {
  const centers=state.professional?.find(r=>r.kind==='dimension' && r.code==='center' && !r.disabled);
  const projects=new Map(f.projectChoices);
  for (const o of f.projectRule?.options ?? []) projects.set(o.code,o.name);
  return [
    {key:'center',name:centers?.name || tr('مركز تكلفة'),read:r=>r.center,
      options:f.centers.map(c=>[c.ref,c.name+' · '+c.ref,c.isGroup]),selected:[...f.includedCenters]},
    {key:'project',name:tr('المشروع'),read:r=>r.project,
      options:[...projects].map(([id,name])=>[id,id===name?id:name+' · '+id]),selected:f.projects},
    ...f.dimensions.map(([rule,selected])=>({
      key:dimensionKey(rule.code),name:rule.name,read:r=>r.dimensions?.[rule.code],selected,
      options:rule.options.map(o=>[o.code,o.name+' · '+o.code]),
    })),
  ];
}

export function buckets(group,tr) {
  if (!group) return [['','']];
  const choices=group.options.filter(([id,,parent])=>!parent && (!group.selected.length || group.selected.includes(id)));
  choices.sort((a,b)=>a[1].localeCompare(b[1],undefined,{numeric:true}));
  if (group.selected.includes('')) choices.push(['',tr('دون تحديد')]);
  return choices;
}

// Select the same posting population for the statement and its drill-down.
// The currency rate belongs to the whole statement, even for a single cell.
export function statementScope(ctx,dates,flags,template,kind='profit') {
  const {state,params}=ctx;
  const gl={from:dates.first.slice(0,7),glFrom:dates.first,glTo:dates.last};
  for (const key of ['book','center',...dimensionDefinitions(state).map(d=>dimensionKey(d.code))])
    if (params.has(key)) gl[key]=params.get(key);
  if (flags.has('allBooks')) delete gl.book;
  const multi=ledgerSelections(params.get('plMulti'));
  if (!multi.account && !multi.party && Object.keys(multi).length) gl.glMulti=JSON.stringify(multi);
  const {options,hasBooks}=statementBooks(state,gl,flags);
  const base=baseCurrency(state);
  gl.glCurrency=template ? base : params.get('plCurrency') || base;
  if (gl.glCurrency!==base) options.push('closingRate','trialBasis');
  const balanceFlags=kind==='balance'?['unclosed','showOpening']:kind==='related'?['unclosed']:
    [kind==='cash'?'unclosed':'noOpening','noPriorClosing','noCurrentClosing'];
  gl.glFlags=[...options,...balanceFlags].join(',');
  const {postings,...details}=ledgerPostings({...ctx,params:new URLSearchParams(gl)},gl.from);
  return {postings,report:{...details,...dates,gl,flags,hasBooks,error:dates.error || details.error}};
}

export function periodIndex(periods,day) {
  let lo=0,hi=periods.length-1;
  while (lo<hi) {
    const mid=(lo+hi)>>1;
    if (periods[mid].last<day) lo=mid+1;
    else hi=mid;
  }
  return lo;
}

function compute(f,postings,state,tr,sections,finish) {
  const {group,periods,template,flags,accumulate}=f;
  const axis=buckets(group,tr);
  if (!axis.length) return {...f,error:tr('لا توجد قيم لهذا البعد. اختر «دون تحديد» لعرض الحركات غير المسندة.')};
  const width=periods.length;
  const offsets=new Map(axis.map(([id],i)=>[id,i*width]));
  const accounts=statementAccounts(state,tr);
  const selected=template && new Set(template.accounts);
  // A wide dimension combined with a long monthly range can exceed the
  // browser's memory. Never truncate values or compute a partial total.
  if (width*axis.length>2400 || width*axis.length*accounts.length>1500000)
    return {...f,error:tr('قلّل عدد الفترات أو قيم البُعد لعرض التقرير.')};
  const columns=axis.flatMap(([dimension,name])=>periods.map((p,i)=>({
    ...p,dimension,initial:i===0,label:name?name+' · '+p.label:p.label,
    percent:f.view==='margin' || f.view==='growth' && i>0,
  })));
  const blank=()=>Array(columns.length).fill(0);
  const byCode=new Map();
  let root;
  for (const row of accounts) {
    if (!row.parent) root=row.code;
    if (!sections.has(root) || selected && !row.isGroup && !selected.has(row.code)) continue;
    byCode.set(row.code,{...row,root,opening:0,values:blank()});
  }
  function safe(value) {
    if (!Number.isSafeInteger(value)) throw new RangeError(tr('تجاوز مجموع الأرصدة دقة الحساب.'));
    return value;
  }
  // A dimension filter can select only one leg of a journal. Track the
  // resulting difference independently of the balancing line on the sheet.
  const differences=blank();
  let priorDifference=0;
  let omitted=false;
  for (const line of postings) {
    const row=byCode.get(line.account);
    const offset=offsets.get(group?.read(line) || '');
    if (offset===undefined) {
      if (row && (!line.opening || accumulate)) omitted=true;
      continue;
    }
    const prior=line.date<f.first;
    const i=offset+(prior?0:periodIndex(periods,line.date));
    const net=line.debit-line.credit;
    if (f.balance && !template) {
      if (prior && !group) priorDifference=safe(priorDifference+net);
      if (!prior || accumulate) differences[i]=safe(differences[i]+net);
    }
    if (!row || row.isGroup) continue;
    const amount=row.root==='income' || row.root==='liability' || row.root==='equity' ? -net : net;
    if (prior) {
      if (!group) row.opening=safe(row.opening+amount);
      if (!accumulate) continue;
    }
    row.values[i]=safe(row.values[i]+amount);
  }
  const rows=[...byCode.values()];
  const visible=new Set();
  for (let i=rows.length-1;i>=0;i--) {
    const {values,code,isGroup,parent}=rows[i];
    const target=byCode.get(parent);
    if (target) target.opening=safe(target.opening+rows[i].opening);
    if (template) {
      const ids=isGroup?rows[i].accounts ?? []:[code];
      if (target) (target.accounts ??=[]).push(...ids);
    }
    let total=0;
    for (let j=0;j<columns.length;j++) {
      if (accumulate && !isGroup && !columns[j].initial) values[j]=safe(values[j]+values[j-1]);
      if (target) target.values[j]=safe(target.values[j]+values[j]);
      if (!accumulate || (j+1)%width===0) total=safe(total+values[j]);
    }
    rows[i].total=total;
    // Keep a parent whose children offset each other.
    if (values.some(Boolean) || !template && flags.has('zeros')) visible.add(code);
    if (parent && visible.has(code)) visible.add(parent);
  }
  const series=[];
  const display=[];
  for (const [code,label] of sections) {
    const {values,total,opening}=byCode.get(code);
    const subtotal={code:'total-'+code,root:code,label,values,total,opening,summary:true,accounts:byCode.get(code).accounts};
    if (!template || flags.has('details')) display.push(...rows.filter(row=>row.root===code && visible.has(row.code)));
    display.push(subtotal);
    series.push(subtotal);
  }
  const showTotal=f.view==='report' && (!!group || f.frequency!=='yearly' && !accumulate);
  const partial=!!priorDifference || differences.some(Boolean);
  return finish({...f,columns,series,rows:display,showTotal,omitted,partial,empty:!visible.size},safe,tr);
}

export function buildStatement(ctx,from,sections,finish,balance=false) {
  const {state,tr,params}=ctx;
  const flags=new Set((params.get('plFlags') || '').split(','));
  if (balance && !flags.has('movements')) flags.add('accumulate');
  else if (balance) flags.delete('accumulate');
  const dates=profitPeriod(ctx,from);
  const leaves=new Set(state.trial.filter(a=>sections.has(a.group)).map(a=>a.account));
  const templates=statementTemplates(state)
    .map(t=>({...t,accounts:t.accounts.filter(id=>leaves.has(id)),mixed:t.accounts.some(id=>!leaves.has(id))}))
    .filter(t=>t.accounts.length);
  const template=templates.find(t=>t.ref===params.get('plTemplate'));
  const {report,postings}=statementScope(ctx,dates,flags,template,balance?'balance':'profit');
  const groups=dimensions(state,report,tr);
  const group=template?undefined:groups.find(d=>d.key===params.get('plGroup'));
  const view=params.get('plView')==='growth'?'growth':!balance && !template && params.get('plView')==='margin'?'margin':'report';
  const f={...report,balance,groups,group,templates,template,view,accumulate:flags.has('accumulate')};
  if (f.error) return f;
  if (params.has('plTemplate') && !template) return {...f,error:tr('راجع حسابات القائمة المالية.')};
  if (!template && params.has('plGroup') && !group) return {...f,error:tr('البُعد المحاسبي غير متاح.')};
  try {
    return compute(f,postings,state,tr,sections,finish);
  } catch (error) {
    if (error instanceof RangeError) return {...f,error:error.message};
    throw error;
  }
}

// A percentage is distinct from a zero monetary amount. The first growth
// column of each dimension is the reference amount in presentation currency.
export function statementValue(f,row,i) {
  const amount=row.values[i];
  if (row.ratio) return amount;
  if (!f.columns[i].percent) return amount/10**f.fxPrecision;
  const margin=f.view==='margin';
  const previous=margin?f.series[0].values[i]:row.values[i-1];
  if (margin && !previous) return amount===0?0:null;
  if (!margin && !previous) return amount>0?100:0;
  if (!margin && previous<0 && !f.template) return 0;
  const ratio=margin?amount/previous:(amount-previous)/Math.abs(previous);
  return Number((100*ratio).toFixed(2));
}

export function statementLedger(f,row,column) {
  if (row.calculated) return;
  const gl={...f.gl};
  if (f.balance && !f.accumulate) gl.glFlags+=',noOpening';
  const multi={...f.extra};
  if (f.cash) {
    if (!row.accounts?.length) return;
    if (row.accounts.length===1) gl.account=row.accounts[0];
    else multi.account=row.accounts;
    if (!row.balance) gl.glFlags+=',noOpening,skipOpening';
  } else if (f.template && (row.summary || row.isGroup)) {
    const ids=row.code==='net'?f.template.accounts:row.accounts;
    if (!ids?.length) return;
    multi.account=ids;
  } else if (row.code==='net') multi.account=['income','expense'];
  else gl.account=row.summary?row.root:row.code;
  if (column) {
    gl.glFrom=f.cash?(row.balance?f.first:column.movementStart || column.first):f.accumulate?f.first:column.first;
    gl.from=gl.glFrom.slice(0,7);
    gl.glTo=column.last;
    if (f.currency!==f.fx.base && gl.glTo!==f.last) gl.glRateDate=f.last;
  }
  if (f.group && (column || f.omitted)) {
    delete gl[f.group.key];
    multi[f.group.key]=column?[column.dimension]:f.columns.filter(c=>c.initial).map(c=>c.dimension);
  }
  if (f.currency!==f.fx.base && (column || f.omitted)) {
    const key=f.group?.key;
    gl.glBasis=JSON.stringify({first:f.first,...(key?{key,primary:f.gl[key] || '',values:f.extra[key] || []}:{})});
  }
  if (Object.keys(multi).length) {
    gl.glMulti=JSON.stringify(multi);
    if (!Object.keys(ledgerSelections(gl.glMulti)).length) return;
  }
  return gl;
}
