// New records keep exact inclusive dates alongside the calendar month keys
// used by monthly plans. Existing farms can be read without rewriting history.
const iso=(year,month,day)=>new Date(Date.UTC(year,month,day)).toISOString().slice(0,10);
export function fiscalMonthEnd(month) {
  const [year,m]=month.split('-').map(Number);
  return iso(year,m,0);
}
export const fiscalStart=row=>row.startDate || row.from+'-01';
export const fiscalEnd=row=>row.endDate || fiscalMonthEnd(row.to);
export const nextFiscalDay=day=>new Date(Date.parse(day+'T00:00:00Z')+86400000).toISOString().slice(0,10);

// ERPNext adds one calendar year (clamping February 29), then subtracts a day.
export function standardFiscalEnd(startDate) {
  const [year,m,d]=startDate.split('-').map(Number);
  const max=new Date(Date.UTC(year+1,m,0)).getUTCDate();
  return iso(year+1,m-1,Math.min(max,d)-1);
}
export const isShortYear=row=>row.isShortYear ?? (standardFiscalEnd(fiscalStart(row))!==fiscalEnd(row));
export function fiscalYearName(startDate,endDate) {
  const first=startDate.slice(0,4),last=endDate.slice(0,4);
  return first===last ? first : first+'-'+last;
}

// A monthly view is an as-of view at month end. Posting paths pass a day.
// Disabled years still define the boundaries of historical reports.
export function fiscalYearAt(data, date) {
  if (!date) return;
  const day=date.length===7?fiscalMonthEnd(date):date;
  return data.professional?.find(row=>row.kind==='fiscal-year' && !row.deleted &&
    fiscalStart(row)<=day && day<=fiscalEnd(row));
}
