import {code,fail,quantity,scale} from './engine.mjs';
import {estimatedLoss,outputSplit,secondaryTypes,valuationModes} from '../public/stock-production.js';
import {reserveTracking} from './stock-reserved-tracking.mjs';
import {unitIndex} from './units.mjs';

const invalid=()=>fail('راجع كميات المخرجات والفاقد وطريقة التقييم وحصص التكلفة.');
const decimal=n=>String(n/1000);
const optional=n=>n==null || n===''?'0':n;
const percent=n=>scale(optional(n),3,'النسبة',true,100000);
const nonzero=n=>quantity(n,'الكمية',false);

export function bomOutputs(v,data,part) {
  const loss=percent(v.lossPercent);
  const parts=v.secondary ?? [];
  const unit=unitIndex(data.units);
  if (loss>=100000 || !Array.isArray(parts) || parts.length>30) invalid();
  let shares=0;
  const secondary=parts.map(raw=>{
    const item=part(raw?.item);
    const {type,valuation}=raw;
    if (!secondaryTypes.includes(type) || !valuationModes.includes(valuation)) invalid();
    const qty=nonzero(raw.qty);
    const master=data.items.find(m=>m.code===item);
    const whole=master.wholeUnit || unit(master.unit)?.wholeUnit;
    if (whole && qty%1000) invalid();
    const loss=percent(raw.lossPercent);
    const share=percent(raw.percent);
    const rate=scale(optional(raw.rate),4,'سعر الوحدة');
    if (loss>=100000 || valuation!=='manual' && rate || valuation!=='percent' && share) invalid();
    shares+=share;
    return {item,qty:decimal(qty),type,valuation,lossPercent:decimal(loss),
      ...(whole && {wholeUnit:true}),
      ...(valuation==='percent' && {percent:decimal(share)}),
      ...(valuation==='manual' && {rate:String(rate/10000)})};
  });
  if (shares>100000) invalid();
  return {...(loss && {lossPercent:decimal(loss)}),...(secondary.length && {secondary})};
}

export function outputPlan(bom,qty,validate,proportion) {
  const secondary=bom.secondary?.map(line=>{
    const total=proportion(nonzero(line.qty),qty,nonzero(bom.qty));
    return {...line,qty:decimal(total),unit:validate(line.item,total)};
  });
  return {...(bom.lossPercent && {lossPercent:bom.lossPercent}),...(secondary?.length && {secondary})};
}

// Positive gross throughput always consumes the kit. The first-class receipt
// is only the quantity physically produced. Lost units get no stock or serial.
export function receiveOutputs(data,row,v,qty,operation,validate) {
  const overrides=v.secondary ?? [];
  const planned=row.secondary ?? [];
  if (!Array.isArray(overrides) || overrides.length>planned.length) invalid();
  const actual=new Map();
  for (const raw of overrides) {
    const item=code(raw?.item);
    if (actual.has(item) || !planned.some(l=>l.item===item)) invalid();
    actual.set(item,raw);
  }
  const allocations=[];
  const materialize=(line,raw,primary=false)=>{
    const split=outputSplit(row,line,qty);
    const gross=primary?qty:raw.qty==null?split.qty:quantity(raw.qty);
    const lost=raw.lossQty==null || raw.lossQty===''?estimatedLoss(line,split,gross):quantity(raw.lossQty);
    const good=gross-lost-(primary?quantity(operation.rejectedQty ?? 0):0);
    if (good<0 || !good && raw.tracking?.length) invalid();
    const location=primary?row.target:code(raw.location || row.target);
    if (!data.locations.some(s=>s.code===location)) invalid();
    if (good) validate(line.item,good);
    if (lost) validate(line.item,lost);
    const tracking=good && reserveTracking(row,line,raw.tracking,good,data);
    const result={qty:decimal(gross),lossQty:decimal(lost),goodQty:decimal(good),...(tracking && {tracking})};
    if (primary) return result;
    if (raw.rate!=null && raw.rate!=='' && line.valuation!=='manual') invalid();
    const ref=operation.ref+'-S'+String(allocations.length+1).padStart(2,'0');
    if (good) {
      const master=data.items.find(m=>m.code===line.item);
      const mode=line.valuation;
      const allocation={mode,type:line.type};
      if (mode==='percent') allocation.share=percent(line.percent);
      else {
        if (mode==='manual') {
          const rate=raw.rate==null || raw.rate===''?line.rate:String(scale(raw.rate,4,'سعر الوحدة')/10000);
          result.rate=allocation.rate=rate;
          // Round cumulative quantities independently for each actual price.
          let prior=0;
          for (const op of row.operations) {
            if (op.cancelled || !['receive','return-products'].includes(op.action)) continue;
            const previous=op.secondary?.find(s=>s.item===line.item);
            if (previous && (previous.rate ?? line.rate)===rate)
              prior+=(op.action==='receive'?1:-1)*quantity(previous.goodQty);
          }
          allocation.prior=decimal(prior);
        } else allocation.rate=String(master.valuationRate || '0');
      }
      allocations.push({ref,item:line.item,location,qty:decimal(good),allocation,...(tracking && {tracking})});
    }
    return {...result,item:line.item,location,type:line.type,...(good && {ref})};
  };
  const main=materialize(row,v,true);
  Object.assign(operation,main);
  if (planned.length) operation.secondary=planned.map(line=>materialize(line,actual.get(line.item) ?? {}));
  // Cost out manual and valuation-rate outputs before splitting the remaining
  // component value. The primary product receives the unallocated balance.
  allocations.sort((a,b)=>Number(a.allocation.mode==='percent')-Number(b.allocation.mode==='percent'));
  return allocations;
}
