import {employeeRefs} from './stock-schedule.js';

const reserved=row=>row.kind==='stock-payroll' && row.status!=='cancelled';
const identity=({card,start,employeeCode})=>JSON.stringify([card,start,employeeCode]);

// Undo removes a whole team log, even if just one member's time was exported.
export const payrollLocked=(records,card,start)=>records.some(row=>reserved(row) &&
  row.lines.some(line=>line.card===card && line.start===start));

// Shared preview and server calculation. A machine hour is one hour for
// each operator, with no relationship to the workstation's costing rate.
export function payrollPreview(records,month,employee='') {
  const people=new Map(),taken=new Set();
  for (const row of records) {
    if (row.kind==='stock-employee') people.set(row.code,row);
    if (reserved(row) && row.month===month) for (const line of row.lines) taken.add(identity(line));
  }
  const lines=[],unlinked=[],running=[];
  for (const card of records) {
    if (card.kind!=='stock-job-card' || card.cancelled) continue;
    for (const log of card.logs) {
      if (log.start.slice(0,7)!==month) continue;
      const team=employeeRefs(log);
      if (employee && !team.includes(employee)) continue;
      const source={card:card.code,start:log.start};
      if (!log.end) { running.push(source); continue; }
      if (!team.length) { unlinked.push(source); continue; }
      for (const [i,employeeCode] of team.entries()) {
        if (employee && employee!==employeeCode) continue;
        const person=people.get(employeeCode);
        if (!person) { unlinked.push(source); continue; }
        const key=identity({...source,employeeCode});
        if (taken.has(key)) continue;
        taken.add(key);
        lines.push({...source,employeeCode,employeeName:log.employeeNames?.[i] || person.name,
          payrollId:person.payrollId || '',department:person.department || '',order:card.order,
          operation:card.operation,station:card.station,corrective:!!card.correctiveFor,
          end:log.end,minutes:log.minutes});
      }
    }
  }
  lines.sort((a,b)=>a.employeeCode.localeCompare(b.employeeCode,'en') || a.start.localeCompare(b.start,'en'));
  return {lines,unlinked,running};
}
