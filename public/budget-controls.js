import { budgetPostings, centerTree, commitmentSchedule } from './budget-commitments.js';

const sources = {actual:'actual',request:'requested',order:'ordered',cumulative:'combined'};
const documents = state => (state.professional ?? []).filter(row=>row.kind==='budget-document' && !row.deleted);
const scopeKey = (account,against,target,dimension) =>
  JSON.stringify([account,against,target,against==='dimension'?dimension:'']);
const empty = () => ({actual:0,requested:0,ordered:0,combined:0,allocated:0});

function incomeAccounts(state) {
  const codes=new Set();
  for (const [code,account] of Object.entries(state.accounts ?? {})) if (account[1]==='income') codes.add(code);
  for (const row of state.chartOfAccounts ?? state.trial ?? []) if (row.group==='income') codes.add(row.code ?? row.account);
  return codes;
}

// The dashboard, document history and posting checks all use the same
// account/dimension match, including the captured cost-centre allocation.
function visit(state,docs,add) {
  if (!docs.length) return;
  const lookup=new Map(), accounts=new Set(), ancestors=centerTree(state), income=incomeAccounts(state);
  for (const doc of docs) {
    const key=scopeKey(doc.account,doc.against,doc.target,doc.dimension);
    if (!lookup.has(key)) lookup.set(key,[]);
    lookup.get(key).push(doc);
    accounts.add(doc.account);
  }
  function record(account,against,target,dimension,source,date,ref,amount,origin=date,allocationSource) {
    if (!target || !amount) return;
    const posted = against==='center' ? ancestors(target) : [target];
    // Every share also consumes its source budget. A parent common to the
    // original and receiving centres must count the share only once.
    const values=allocationSource ? new Set([...posted,...ancestors(allocationSource)]) : posted;
    for (const value of values) {
      const rows=lookup.get(scopeKey(account,against,value,dimension));
      if (!rows) continue;
      const month=date.slice(0,7);
      for (const doc of rows) {
        if (origin.slice(0,7)>=doc.from && month<=doc.to)
          add(doc,month,source,amount,date,ref,allocationSource && !posted.has(value));
      }
    }
  }
  for (const line of budgetPostings(state,accounts)) {
    const {account,center,project,dimensions,date,ref}=line;
    const amount=income.has(account) ? -line.amount : line.amount;
    record(account,'center',center,'','actual',date,ref,amount,date,line.allocationSource);
    record(account,'project',project,'','actual',date,ref,amount);
    for (const [code,value] of Object.entries(dimensions ?? {}))
      record(account,'dimension',value,code,'actual',date,ref,amount);
  }
  // An open commitment survives a budget revision. Match by scope, never
  // by the number of the document that was current when it was entered.
  for (const {row,changes} of commitmentSchedule(state)) {
    if (!accounts.has(row.account)) continue;
    for (const move of changes)
      record(row.account,row.against,row.target,row.dimension,row.type,move.date,row.code,move.amount,row.date);
  }
}

export function budgetLedger(state,doc,month=doc.to) {
  const rows=new Map();
  visit(state,[doc],(_,period,source,amount,date,ref,allocated)=>{
    if (period>month) return;
    const key=JSON.stringify([source==='actual' ? date : '',source,ref]);
    if (!rows.has(key)) rows.set(key,{date,ref,source,amount:0});
    rows.get(key).amount+=amount;
    if (allocated) rows.get(key).allocated=true;
  });
  return [...rows.values()].filter(row=>row.amount).sort((a,b)=>a.date.localeCompare(b.date));
}

function changes(state,docs) {
  const byDoc=new Map(docs.map(doc=>[doc,new Map()]));
  const increment=(doc,month,field,amount)=>{
    const changes=byDoc.get(doc);
    if (!changes.has(month)) changes.set(month,empty());
    changes.get(month)[field]+=amount;
  };
  visit(state,docs,(doc,month,source,amount)=>increment(doc,month,sources[source],amount));
  // The full distribution amount is available when a period starts, even
  // for quarterly, six-month, annual and short fiscal periods.
  for (const doc of docs) for (const period of doc.periods)
    increment(doc,period.from,'allocated',period.amount);
  return byDoc;
}

function accumulate(totals,change) {
  if (!change) return;
  for (const key of ['actual','ordered','requested','allocated']) totals[key]+=change[key];
  totals.combined=totals.actual+totals.requested+totals.ordered;
}

export function budgetUsageIndex(state,docs=documents(state)) {
  const byDoc=changes(state,docs);
  return (doc,month=doc.to)=>{
    const totals=empty();
    for (const [period,change] of byDoc.get(doc)) if (period<=month) accumulate(totals,change);
    return totals;
  };
}

export function budgetUsage(state,doc,month=doc.to) {
  return budgetUsageIndex(state,[doc])(doc,month);
}

// Compare both ledgers against the same submitted limits. A refund that
// reduces a prior excess must still post. Removing that refund, or moving a
// transaction into an earlier period, can create an excess in later months.
export function budgetViolations(before,after) {
  const income=incomeAccounts(after);
  const docs=documents(after).filter(doc=>doc.status==='submitted' && !income.has(doc.account));
  if (!docs.length) return [];
  const previous=changes(before ?? {},docs), posted=changes(after,docs);
  const results=[];
  for (const doc of docs) {
    const old=previous.get(doc), current=posted.get(doc);
    const months=[...new Set([...old.keys(),...current.keys()])].sort();
    const last=empty(), next=empty(), reported=new Set();
    const check=(limit,month,allowed)=>{
      for (const [source,field] of Object.entries(sources)) {
        const action=doc.controls?.[source]?.[limit];
        const amount=next[field];
        if ((action!=='stop' && action!=='warn') || amount<=allowed || amount<=last[field]) continue;
        if (limit==='period') {
          if (reported.has(source)) continue;
          reported.add(source);
        }
        results.push({code:doc.code,account:doc.account,target:doc.target,source,action,limit,month,
          amount,allowed,actual:next.actual,requested:next.requested,ordered:next.ordered});
      }
    };
    for (const month of months) {
      accumulate(last,old.get(month));
      accumulate(next,current.get(month));
      check('period',month,next.allocated);
    }
    check('annual',doc.to,doc.amount);
  }
  return results;
}
