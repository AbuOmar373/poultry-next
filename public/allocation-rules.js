// Historical active/disabled rules predate the document workflow.
export const allocationStatus = row => row.status ?? (row.disabled ? 'cancelled' : 'submitted');
export const approvedAllocation = row => row.kind==='allocation' && !row.deleted &&
  !row.disabled && allocationStatus(row)==='submitted';
export const allocationPercent = target => String((target.ppm ?? Math.round(target.bps*10000))/1000000);

export function allocationWindow(rows,row) {
  let next=null;
  for (const rule of rows ?? []) {
    if (approvedAllocation(rule) && rule.source===row.source && rule.code!==row.code &&
        rule.from>row.from && (!next || rule.from<next.from)) next=rule;
  }
  const until=next ? new Date(Date.parse(next.from+'T00:00:00Z')-86400000).toISOString().slice(0,10) : '';
  return {next,until};
}

export function allocationAt(rows,source,date) {
  let result;
  for (const rule of rows ?? []) {
    if (approvedAllocation(rule) && rule.source===source && rule.from<=date &&
        (!result || rule.from>result.from || (rule.from===result.from && (rule.createdAt ?? '')>=(result.createdAt ?? ''))))
      result=rule;
  }
  return result;
}
