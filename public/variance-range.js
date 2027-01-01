import { budgetYears } from './budget-document.js';

// Keep the workspace month separate from the fiscal range displayed by
// this report. Only a change of fiscal range can need a different ledger.
export function budgetVariancePath(path) {
  if (!path) return '';
  const [address,query]=path.split('?');
  if (address!=='/accounts/budget') return '';
  const params=new URLSearchParams(query);
  if (params.get('section')!=='budget-variance') return '';
  const result=new URLSearchParams({budgetVariance:'1'});
  for (const key of ['bvFrom','bvTo']) if (params.has(key)) result.set(key,params.get(key));
  return result.toString();
}

export function varianceRange(state,month,params) {
  const years=budgetYears(state,month);
  const current=years.find(year=>year.to>=month) ?? years.at(-1);
  if (!current) return;
  const from=params.get('bvFrom') ?? current.from;
  const to=params.get('bvTo') ?? current.to;
  if (from>to || !years.some(y=>y.from===from) || !years.some(y=>y.to===to)) return;
  return {from,to};
}

export function needsBudgetVariance(state,path) {
  const query=budgetVariancePath(path);
  if (!query || !(state.lastPostingMonth>state.month)) return false;
  const range=varianceRange(state,state.month,new URLSearchParams(query));
  const loaded=state.budgetVariance;
  if (!range || range.to<=state.month) return !!loaded;
  return loaded?.from!==range.from || loaded?.to!==range.to;
}
