import {ledgerDate,ledgerSelections} from './ledger-filters.js';
import {fiscalStart,fiscalEnd,fiscalMonthEnd,nextFiscalDay} from './fiscal-year.js';

export const trialFlags=['noPriorClosing','noCurrentClosing','zeros','unclosed','noDefault','gross','flat',
  'onlyBook','allBooks'];
export const trialEnd=fiscalMonthEnd;
export const yearParameter=value=>/^20\d\d-(0[1-9]|1[0-2])$/.test(value) || ledgerDate(value);

export function trialParams(input,params) {
  if (yearParameter(input.get('tbYear'))) params.set('tbYear',input.get('tbYear'));
  for (const key of ['tbFrom','tbTo']) if (ledgerDate(input.get(key))) params.set(key,input.get(key));
  if (/^[A-Z]{3}$/.test(input.get('tbCurrency'))) params.set('tbCurrency',input.get('tbCurrency'));
  const flags=new Set(input.get('tbFlags')?.split(','));
  const selected=trialFlags.filter(key=>flags.has(key));
  if (selected.length) params.set('tbFlags',selected.join(','));
  const multi=ledgerSelections(input.get('tbMulti'));
  if (!multi.account && !multi.party && Object.keys(multi).length) params.set('tbMulti',JSON.stringify(multi));
}

// Fill uncovered days with calendar periods. Two financial years can share
// a month, so preserve month-only URLs just for periods starting on day one.
export function trialYears(state) {
  const start=state.start || (state.history?.[0]?.month || state.month)+'-01';
  const defined=(state.professional ?? []).filter(r=>r.kind==='fiscal-year' && !r.deleted)
    .sort((a,b)=>fiscalStart(a).localeCompare(fiscalStart(b)));
  const years=[];
  let next=start.slice(0,4)+'-01-01';
  const add=(startDate,endDate,year)=>{
    const from=startDate.slice(0,7),to=endDate.slice(0,7);
    const key=startDate.endsWith('-01')?from:startDate;
    if (endDate>=start) years.push({...year,from,to,startDate,endDate,key});
    next=nextFiscalDay(endDate);
  };
  const fill=until=>{
    while (next<=until) {
      const end=next.slice(0,4)+'-12-31';
      const to=end<until?end:until;
      const name=next.endsWith('-01-01') && to===end ? next.slice(0,4) : next+' – '+to;
      add(next,to,{name});
    }
  };
  for (const year of defined) {
    const first=fiscalStart(year),last=fiscalEnd(year);
    if (last<next) continue;
    if (first>next) fill(new Date(Date.parse(first)-86400000).toISOString().slice(0,10));
    add(first,last,year);
  }
  fill(state.month.slice(0,4)+'-12-31');
  return years;
}

export function reportYears(state,start,ceiling) {
  return trialYears(state).map(y=>({...y,first:y.startDate<start?start:y.startDate,
    last:y.endDate>ceiling?ceiling:y.endDate})).filter(y=>y.first<=y.last);
}

export const selectedYear=(years,key)=>years.find(y=>y.key===key || y.startDate===key);
