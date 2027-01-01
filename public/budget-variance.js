import { budgetPeriods } from './budget-document.js';
import { budgetMonths, monthAmounts } from './budget-period.js';
import { centerTree } from './budget-commitments.js';
import { splitEntry } from './center-allocation.js';

const cell = (budget=0,actual=0) => ({budget,actual,variance:budget-actual});

// Index months by date, not by month name. Short years and non-calendar
// fiscal years each start their own sequence of report periods.
function layout(years,period) {
  const periods=[], index=new Map();
  for (const year of years) {
    for (const {from,to} of budgetPeriods(year.from,year.to,period)) {
      for (const month of budgetMonths(from,to)) index.set(month,periods.length);
      periods.push({from,to,year});
    }
  }
  return {periods,index};
}

function budgetRows(state,options,focus) {
  const {years=[],period='yearly',against='center',dimension,targets=[],permittedTargets}=options;
  const {periods,index}=layout(years,period);
  if (!index.size) return {periods,rows:[]};
  const parents=centerTree(state), selected=new Set(targets);
  // A user selection can include descendants. An explicit permission list
  // is an exact allowlist, and an empty one must not expose any rows.
  const permitted=permittedTargets==null ? null : new Set(permittedTargets);
  const scope=value=>against==='center' ? parents(value) : [value];
  const matches=value=>!selected.size || [...scope(value)].some(id=>selected.has(id));
  const byAccount=new Map();
  for (const doc of state.professional ?? []) {
    if (doc.kind!=='budget-document' || doc.status!=='submitted' || doc.deleted || doc.against!==against ||
        (against==='dimension' && (!dimension || dimension!==doc.dimension)) ||
        (focus && (focus.target!==doc.target || focus.account!==doc.account)) ||
        (permitted && !permitted.has(doc.target)) || !matches(doc.target) ||
        doc.from>periods.at(-1).to || doc.to<periods[0].from) continue;

    let row;
    for (const part of doc.periods ?? []) {
      if (!part.from || !part.to || part.from>periods.at(-1).to || part.to<periods[0].from) continue;
      // Spread the entire stored distribution before cropping the report.
      // Earlier months take indivisible minor units, preserving the amount.
      const months=budgetMonths(part.from,part.to);
      const amounts=monthAmounts(months,part.amount);
      for (const [i,month] of months.entries()) {
        if (!index.has(month)) continue;
        if (!row) {
          const {account,target}=doc;
          if (!byAccount.has(account)) byAccount.set(account,new Map());
          const targetsForAccount=byAccount.get(account);
          if (!targetsForAccount.has(target)) targetsForAccount.set(target,{target,account,docs:[],covered:new Set(),
            values:periods.map(()=>cell())});
          row=targetsForAccount.get(target);
          row.docs.push(doc);
        }
        // A zero allocation still has a measurable actual and variance.
        row.covered.add(month);
        row.values[index.get(month)].budget+=amounts[i];
      }
    }
  }
  if (!byAccount.size) return {periods,rows:[]};

  const defaultBook=state.professional.find(r=>r.kind==='dimension' && r.code==='book' && !r.disabled)?.defaultRef;
  for (const entry of state.journal ?? []) {
    if (entry.voided || entry.cancelled || entry.periodClosing) continue;
    const month=entry.date.slice(0,7);
    if (!index.has(month) || (focus && (month<focus.from || month>focus.to)) ||
        !entry.lines.some(line=>byAccount.has(line.account))) continue;
    // Split before filtering so per-line books, dimensions and allocation
    // rounding match the general ledger. Only final posting centers apply.
    for (const part of splitEntry(entry)) {
      if (part.book && part.book!==defaultBook) continue;
      for (const line of part.lines) {
        const targetsForAccount=byAccount.get(line.account);
        if (!targetsForAccount) continue;
        const key=against==='center' ? part.center : against==='project'
          ? line.project || line.dimensions?.PROJECT || part.project || part.dimensions?.PROJECT
          : part.dimensions?.[dimension];
        if (!key || (permitted && !permitted.has(key))) continue;
        const amount=(line.debit ?? 0)-(line.credit ?? 0);
        if (!amount) continue;
        for (const target of scope(key)) {
          const row=targetsForAccount.get(target);
          if (!row?.covered.has(month)) continue;
          row.values[index.get(month)].actual+=amount;
          if (focus) focus.record(part,amount);
        }
      }
    }
  }
  const rows=Array.from(byAccount.values()).flatMap(list=>[...list.values()]);
  return {periods,rows};
}

export function budgetVariance(state,options) {
  const {periods,rows}=budgetRows(state,options);
  const chart=rows.length ? periods.map(()=>cell()) : [];
  const running=options.cumulative && options.period && options.period!=='yearly';
  const result=rows.map(({target,account,docs,values})=>{
    let budget=0,actual=0;
    const displayed=values.map((period,i)=>{
      budget+=period.budget;
      actual+=period.actual;
      const value=running ? cell(budget,actual) : cell(period.budget,period.actual);
      const sum=chart[i];
      chart[i]=cell(sum.budget+value.budget,sum.actual+value.actual);
      return value;
    });
    return {target,account,docs,values:displayed,total:cell(budget,actual)};
  });
  result.sort((a,b)=>a.target.localeCompare(b.target) || a.account.localeCompare(b.account));
  return {periods,rows:result,chart};
}

// Use the same eligibility and posting logic for a clicked cell. Each
// voucher can involve several receiving centers or finance books.
export function matchingActuals(state,options,target,account,from,to) {
  const records=new Map();
  function record({date,ref,center='',book=''},amount) {
    const key=JSON.stringify([date,ref,center,book]);
    if (!records.has(key)) records.set(key,{date,ref,center,book,amount:0});
    records.get(key).amount+=amount;
  }
  budgetRows(state,options,{target,account,from,to,record});
  return [...records.values()].filter(row=>row.amount).sort((a,b)=>a.date.localeCompare(b.date));
}
