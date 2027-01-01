import {dimensionPrefix,validDimensionCode} from './accounting-dimensions.js';
import {ledgerDate,ledgerSelections} from './ledger-filters.js';
import {trialEnd,reportYears,yearParameter,selectedYear} from './trial-filters.js';

export const profitFlags=['zeros','accumulate','noDefault','details','onlyBook','allBooks'];
const months={monthly:1,quarterly:3,half:6,yearly:12};
const min=(a,b)=>a<b?a:b;
const max=(a,b)=>a>b?a:b;

// The two statements share their date, currency and dimension URL fields.
// A balance sheet accumulates by default and opts out with "movements".
export function profitParams(input,params,balance=false,cash=false) {
  for (const key of ['plStart','plEnd']) if (yearParameter(input.get(key))) params.set(key,input.get(key));
  for (const key of ['plFrom','plTo']) if (ledgerDate(input.get(key))) params.set(key,input.get(key));
  if (Object.hasOwn(months,input.get('plFreq'))) params.set('plFreq',input.get('plFreq'));
  const views=cash?['report','direct']:balance?['report','growth']:['report','growth','margin'];
  if (views.includes(input.get('plView'))) params.set('plView',input.get('plView'));
  if (/^[A-Z]{3}$/.test(input.get('plCurrency'))) params.set('plCurrency',input.get('plCurrency'));
  const group=input.get('plGroup');
  if (['center','project'].includes(group) ||
      group?.startsWith(dimensionPrefix) && validDimensionCode(group.slice(dimensionPrefix.length)))
    params.set('plGroup',group);
  const template=input.get('plTemplate');
  if (template && template.length<=80 && !/[\u0000-\u001f]/.test(template)) params.set('plTemplate',template);
  const flags=new Set(input.get('plFlags')?.split(','));
  const selected=profitFlags.map(k=>balance && k==='accumulate'?'movements':k).filter(key=>flags.has(key));
  if (cash && flags.has('balances')) selected.push('balances');
  if (selected.length) params.set('plFlags',selected.join(','));
  const multi=ledgerSelections(input.get('plMulti'));
  if (!multi.account && !multi.party && Object.keys(multi).length) params.set('plMulti',JSON.stringify(multi));
}

// A custom monthly date range follows calendar months. A fiscal period
// instead advances from its actual start day, even halfway through a month.
function nextPeriod(first,frequency,range) {
  const [year,month,day]=first.split('-').map(Number);
  const index=month-1+months[frequency];
  const end=new Date(Date.UTC(year,index+1,0)).getUTCDate();
  return new Date(Date.UTC(year,index,range && frequency==='monthly'?1:Math.min(day,end))).toISOString().slice(0,10);
}

function buckets(anchor,first,last,frequency,monthName,range,reset=false) {
  const periods=[];
  for (let cursor=anchor;cursor<=last;) {
    const next=nextPeriod(cursor,frequency,range);
    const end=min(last,new Date(Date.parse(next)-86400000).toISOString().slice(0,10));
    const begin=max(first,cursor);
    if (begin<=end) {
      const title=date=>frequency==='yearly'?date.slice(0,4):monthName(date.slice(0,7));
      const a=title(reset?first:begin), b=title(end);
      const period={first:begin,last:end,label:a===b?a:a+' – '+b};
      if (reset) period.movementStart=first;
      periods.push(period);
    }
    cursor=next;
  }
  return periods;
}

export function profitPeriod({state,params,tr,today,monthName=String},from,resetOnFiscalYear=false) {
  const start=state.start || (state.history?.[0]?.month || state.month)+'-01';
  const ceiling=today?.() ?? '2099-12-31';
  const limit=min(ceiling,trialEnd(state.month));
  const years=reportYears(state,start,ceiling);
  const current=years.find(y=>y.first<=limit && limit<=y.last) ?? years.at(-1);
  const legacy=params.has('from') && !params.has('plStart') && !params.has('plEnd');
  const range=legacy || params.has('plFrom') || params.has('plTo');
  const frequency=Object.hasOwn(months,params.get('plFreq'))?params.get('plFreq'):'yearly';
  const ending=selectedYear(years,params.get('plEnd'));
  const starting=selectedYear(years,params.get('plStart'));
  let startYear=starting || ending || current;
  let endYear=ending || current;
  let first=startYear?.first || start;
  let last=min(limit,endYear?.last || limit);
  let error='';
  if (range) {
    last=params.get('plTo') || limit;
    const contains=day=>years.find(y=>y.first<=day && day<=y.last) || current;
    endYear=contains(last);
    first=params.get('plFrom') || (legacy ? max(start,(params.get('from') || from)+'-01') : endYear?.first || start);
    startYear=contains(first);
  } else if (!current || params.has('plStart') && !starting || params.has('plEnd') && !ending) {
    error=tr('اختر سنة مالية متاحة للمزرعة.');
  }
  if (!error && (!ledgerDate(first) || !ledgerDate(last) || first>last || first<start || last>limit))
    error=tr('اختر فترة صحيحة ضمن تواريخ الدفتر.');
  // Clip a farm's first partial period without shifting its fiscal quarters.
  // Cash flow starts a fresh running total at each fiscal boundary, even
  // when that boundary cuts a quarter or an explicitly selected date range.
  const periods=error?[]:resetOnFiscalYear?years.filter(y=>y.last>=first && y.first<=last).flatMap(y=>{
    const begin=max(first,y.first);
    return buckets(range?begin:y.startDate,begin,min(last,y.last),frequency,monthName,range,true);
  }):buckets(range?first:startYear.startDate,first,last,frequency,monthName,range);
  // A fiscal cutover can produce two columns with the same month or year.
  // Keep them distinct in the grid, chart and CSV, including cumulative cash.
  const counts=new Map();
  for (const p of periods) counts.set(p.label,(counts.get(p.label) ?? 0)+1);
  for (const p of periods) if (counts.get(p.label)>1) p.label=(p.movementStart || p.first)+' – '+p.last;
  return {years,startYear,endYear,start,ceiling,first,last,range,frequency,periods,error};
}
