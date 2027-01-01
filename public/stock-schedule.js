import {minorUnits} from './invoice-currency.js';

// These are minute-precision local calendar labels. UTC is used solely for
// Gregorian arithmetic, so preview and posting agree in every browser zone.
const dayLength=1440;
const stamp=value=>new Date(value*60000).toISOString().slice(0,16);
const minute=clock=>Number(clock.slice(0,2))*60+Number(clock.slice(3,5));
const normalized=s=>s.trim().replace(/\s+/g,' ').toLowerCase();
const units=x=>minorUnits(x,3) ?? 0;
export const employeeRefs=row=>row?.employeeCodes?.length?row.employeeCodes:row?.employeeCode?[row.employeeCode]:[];

// Compare links, never names, when both operations have personnel records.
// Legacy operators are still recognized by their recorded name.
function sameWorker(first,second) {
  const a=employeeRefs(first),b=employeeRefs(second);
  if (a.length && b.length) return a.some(id=>b.includes(id));
  const names=entry=>entry?.employeeNames?.length?entry.employeeNames:
    [typeof entry==='string'?entry:entry?.employee].filter(Boolean);
  const others=names(second).map(normalized);
  return names(first).some(s=>others.includes(normalized(s)));
}

export const employeeAvailable=(person,day)=>person && !person.disabled &&
  (!person.joiningDate || person.joiningDate<=day) && (!person.relievingDate || person.relievingDate>=day) &&
  !person.holidays?.includes(day);
const profiles=(entry,employees)=>employeeRefs(entry).map(id=>employees?.find(e=>e.code===id));

// A completed correction can be reworked again, but pending jobs may not
// reserve the same units twice. Corrective work never counts as new output.
export function correctiveAvailable(order,original,cards) {
  if (!order || !original || original.correctiveFor || original.cancelled ||
      original.order!==order.code || original.status==='in_progress' ||
      !['submitted','in_progress'].includes(order.status)) return 0;
  const pending=cards.filter(c=>c.correctiveFor===original.code && !c.cancelled && c.status!=='completed')
    .reduce((n,c)=>n+units(c.qty),0);
  return Math.max(0,units(original.completed)-units(order.processed ?? order.produced)-pending);
}

export function scheduleMinute(value) {
  if (typeof value!=='string' || !/^(?:20\d\d)-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
  const result=Date.parse(value+':00Z')/60000;
  return Number.isInteger(result) && stamp(result)===value ? result : NaN;
}

export function inShift(station,start,end) {
  const day=start.slice(0,10);
  if (end && end.slice(0,10)!==day) return false;
  const weekday=new Date(day+'T00:00:00Z').getUTCDay();
  return station.days.includes(weekday) && !station.holidays?.includes(day) &&
    station.shifts.some(s=>s.start<=start.slice(11) && start.slice(11)<s.end && (!end || end.slice(11)<=s.end));
}

// A machine with capacity two may accept an operation overlapping several
// bookings, provided no instant ever uses more than two slots. Treat adjacent
// ends and starts as one boundary. An operator can only do one job at a time.
function unavailable(station,cards,ignore,employee,actual) {
  const events=[];
  for (const row of cards) {
    if (row.code===ignore || row.cancelled || row.status==='cancelled') continue;
    const sameStation=row.station===station.code;
    // Once actual hours are posted they replace the provisional booking.
    const logged=actual || row.logs?.some(log=>log.end);
    for (const slot of (logged ? row.logs : row.slots) ?? []) {
      const worker=sameWorker(employee,logged ? slot : row);
      if (!worker && !sameStation) continue;
      const used=worker ? station.capacity : 1;
      const start=scheduleMinute(slot.start);
      if (!actual && !slot.end) continue;
      const end=slot.end ? scheduleMinute(slot.end) : Infinity;
      events.push([start,used],[end,-used]);
    }
  }
  const blocked=[];
  events.sort((a,b)=>a[0]-b[0]);
  let busy=0;
  for (let i=0;i<events.length;) {
    const at=events[i][0];
    const before=busy;
    do {busy+=events[i++][1];} while (events[i]?.[0]===at);
    if (before<station.capacity && busy>=station.capacity) blocked.push({start:at});
    if (before>=station.capacity && busy<station.capacity) blocked.at(-1).end=at;
  }
  return blocked;
}

export function logFits(station,cards,code,entry,employees) {
  if (!inShift(station,entry.start,entry.end)) return false;
  if (employees && profiles(entry,employees).some(e=>!employeeAvailable(e,entry.start.slice(0,10)))) return false;
  const start=scheduleMinute(entry.start),end=entry.end?scheduleMinute(entry.end):Infinity;
  return start<end && !unavailable(station,cards,code,entry,true)
    .some(b=>b.start<end && b.end>start);
}

export function scheduleSlots(station,start,minutes,cards=[],auto=true,ignoreCode='',employee='') {
  const first=scheduleMinute(start),total=Number(minutes);
  if (!station || station.disabled || !Number.isSafeInteger(first) ||
      !Number.isInteger(total) || total<1 || total>525600 || !station.shifts?.length) return null;
  const blocked=unavailable(station,cards,ignoreCode,employee,false);
  const shifts=[...station.shifts].sort((a,b)=>a.start.localeCompare(b.start));
  const holidays=new Set(station.holidays);
  const workers=profiles(employee,employee?.employees);
  if (workers.some(e=>!e || e.disabled)) return null;
  const slots=[];
  let left=total,index=0;
  // A bounded planning horizon also catches calendars with no usable hours.
  for (let d=0;d<(auto ? 5*366 : 1);d++) {
    const day=Math.floor(first/dayLength)+d;
    const midnight=day*dayLength;
    if (!station.days.includes((day+4)%7)) continue;
    const label=stamp(midnight).slice(0,10);
    if (label>'2099-12-31') return null;
    if (holidays.has(label) || workers.some(e=>!employeeAvailable(e,label))) continue;
    for (const shift of shifts) {
      let cursor=Math.max(first,midnight+minute(shift.start));
      const end=midnight+minute(shift.end);
      while (cursor<end) {
        if (!auto && cursor!==first) return null;
        while (index<blocked.length && blocked[index].end<=cursor) index++;
        const next=blocked[index];
        if (next && next.start<=cursor) {
          if (!auto) return null;
          cursor=next.end;
          continue;
        }
        const until=Math.min(cursor+left,next?.start ?? end,end);
        if (!auto && until-cursor!==left) return null;
        slots.push({start:stamp(cursor),end:stamp(until)});
        left-=until-cursor;
        if (!left) return slots;
        cursor=until;
      }
    }
  }
  return null;
}

// Members of a parallel stage share the requested start. Each subsequent
// stage waits for the slowest operation and observes prior slot reservations.
export function scheduleRoute(operations,stations,cards,start,auto=true,employees=[]) {
  if (!operations?.length || operations.length>50) return null;
  let stage=1,cursor=start,latest=start;
  const result=[];
  const machines=new Map(stations.map(row=>[row.code,row]));
  for (const op of operations) {
    const sequence=Number(op.sequence);
    if (sequence===stage+1 && result.length) {
      stage=sequence;
      cursor=latest;
    }
    if (sequence!==stage || !op.operation?.trim()) return null;
    const slots=scheduleSlots(machines.get(op.station),cursor,op.minutes,[...cards,...result],auto,'',{...op,employees});
    if (!slots) return null;
    const end=slots.at(-1).end;
    if (end>latest) latest=end;
    result.push({...op,sequence,slots,start:slots[0].start,end});
  }
  return result;
}
