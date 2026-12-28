import {ledgerDate,ledgerSelections} from './ledger-filters.js';

export const trialFlags=['noPriorClosing','noCurrentClosing','zeros','unclosed','noDefault','gross','flat',
  'onlyBook','allBooks'];
export const trialEnd=month=>new Date(Date.UTC(+month.slice(0,4),+month.slice(5),0)).toISOString().slice(0,10);

export function trialParams(input,params) {
  if (/^20\d\d-(0[1-9]|1[0-2])$/.test(input.get('tbYear'))) params.set('tbYear',input.get('tbYear'));
  for (const key of ['tbFrom','tbTo']) if (ledgerDate(input.get(key))) params.set(key,input.get(key));
  if (/^[A-Z]{3}$/.test(input.get('tbCurrency'))) params.set('tbCurrency',input.get('tbCurrency'));
  const flags=new Set(input.get('tbFlags')?.split(','));
  const selected=trialFlags.filter(key=>flags.has(key));
  if (selected.length) params.set('tbFlags',selected.join(','));
  const multi=ledgerSelections(input.get('tbMulti'));
  if (!multi.account && !multi.party && Object.keys(multi).length) params.set('tbMulti',JSON.stringify(multi));
}

// Fiscal years in Bayyad have inclusive month boundaries. Fill uncovered
// months with calendar periods without overlapping any user-defined year.
export function trialYears(state) {
  const start=(state.start || state.history?.[0]?.month || state.month).slice(0,7);
  const defined=(state.professional ?? []).filter(r=>r.kind==='fiscal-year').sort((a,b)=>a.from.localeCompare(b.from));
  const years=[];
  const offset=(month,delta)=>new Date(Date.UTC(+month.slice(0,4),+month.slice(5)-1+delta,1)).toISOString().slice(0,7);
  let next=start.slice(0,4)+'-01';
  const fill=until=>{
    while (next<=until) {
      const end=next.slice(0,4)+'-12';
      const to=end<until?end:until;
      if (to>=start) years.push({from:next,to,name:next.slice(0,4)});
      next=offset(to,1);
    }
  };
  for (const year of defined) {
    if (year.to<next) continue;
    if (year.from>next) fill(offset(year.from,-1));
    if (year.to>=start) years.push(year);
    next=offset(year.to,1);
  }
  fill(state.month.slice(0,4)+'-12');
  return years;
}
