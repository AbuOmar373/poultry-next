// Date-only strings are calendar dates in the farm. Keep local time-zone
// conversions out of chart grouping (including at month and year boundaries).
const stamp = date => date.toISOString().slice(0,10);
const daysAfter = (date,n) => stamp(new Date(Date.parse(date)+n*86400000));
const monthNumber = month => Number(month.slice(0,4))*12+Number(month.slice(5,7))-1;
function monthsAfter(date,n) {
  const index = monthNumber(date)+n;
  const day = Math.min(Number(date.slice(8,10)),new Date(Date.UTC(Math.floor(index/12),index%12+1,0)).getUTCDate());
  return stamp(new Date(Date.UTC(Math.floor(index/12),index%12,day)));
}

export function intervalOptions(tr) {
  return {daily:tr('يوميًا'),weekly:tr('أسبوعيًا'),monthly:tr('شهريًا'),quarterly:tr('ربع سنوي'),yearly:tr('سنويًا')};
}
export function rangeOptions(tr) {
  return {week:tr('آخر أسبوع'),month:tr('آخر شهر'),quarter:tr('آخر ثلاثة أشهر'),year:tr('آخر سنة'),custom:tr('فترة مخصصة')};
}

function windowFor({params,state,tr},data,id) {
  const range = Object.hasOwn(rangeOptions(tr),params.get(id+'Range')) ? params.get(id+'Range') : 'year';
  const max = data.cutoff, min = state.start;
  const back = n => monthsAfter(max,-n);
  const bounded = (requested,fallback) => requested>=min && requested<=max ? requested : fallback;
  const first = range==='week' ? daysAfter(max,-6) : back(range==='month' ? 1 : range==='quarter' ? 3 : 12);
  const end = range==='custom' ? bounded(params.get(id+'End'),max) : max;
  const start = bounded(range==='custom' ? params.get(id+'Start') : first,first>=min ? first : min);
  return {range,start:start>end ? end : start,end,min,max};
}

function nextPeriod(day,interval) {
  if (interval==='daily' || interval==='weekly') return daysAfter(day,interval==='daily' ? 1 : 7);
  const month = Number(day.slice(5,7))-1;
  const length = interval==='monthly' ? 1 : interval==='quarterly' ? 3 : 12;
  return monthsAfter(day.slice(0,7)+'-01',length-month%length);
}

// Bank balances are snapshots. Even when the requested window starts in
// the middle of a month, carry the closing balance from before the window.
export function timeline(ctx,data,id) {
  const choice = ctx.params.get(id+'Interval');
  const interval = Object.hasOwn(intervalOptions(ctx.tr),choice) ? choice : 'monthly';
  const window = windowFor(ctx,data,id);
  const rows = [];
  let index = 0, balance = 0;
  for (let day=window.start;day<=window.end;) {
    const next = nextPeriod(day,interval);
    const end = next>window.end ? window.end : daysAfter(next,-1);
    let sum = 0;
    while (index<data.daily.length && data.daily[index].date<=end) {
      const entry = data.daily[index++];
      balance = entry.bank;
      if (entry.date>=day && id!=='bank') sum += entry[id];
    }
    const label = interval==='monthly' ? day.slice(0,7) : interval==='yearly' ? day.slice(0,4) :
      interval==='quarterly' ? day.slice(0,4)+' Q'+Math.ceil(Number(day.slice(5,7))/3) : day;
    rows.push({label,start:day,end,values:[id==='bank' ? balance : sum]});
    day = next;
  }
  return {...window,interval,rows};
}

export function fiscalSeries(ctx,data,id,keys) {
  const choice = ctx.params.get(id+'Interval');
  const interval = ['monthly','quarterly','yearly'].includes(choice) ? choice : id==='profit' ? 'yearly' : 'monthly';
  const rows = [];
  for (const period of data.fiscalMonths) {
    const quarter = Math.floor((monthNumber(period.month)-monthNumber(data.from))/3)+1;
    const label = interval==='monthly' ? period.month : interval==='quarterly' ? 'Q'+quarter :
      data.fy.name || data.fy.code || data.from.slice(0,4);
    if (rows.at(-1)?.label!==label) rows.push({label,start:period.first ?? period.month,values:keys.map(()=>0)});
    const row = rows.at(-1);
    row.end = period.last ?? period.month;
    keys.forEach((key,i)=>{ row.values[i]+=period[key]; });
  }
  return {rows,interval};
}
