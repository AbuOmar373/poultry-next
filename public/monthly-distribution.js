import { budgetMonths } from './budget-period.js';

// Millionths of one percent. ERPNext compares the total rounded to two
// decimal places, so twelve copies of 8.333333 are a valid equal split.
export const validTotal=sum=>Number.isSafeInteger(sum) && Math.round(sum/10000)===10000;
export const templateWeights=doc=>doc.weights ?? doc.percentages.map(bps=>bps*10000);
export const compatibleDistribution=(doc,year)=>doc.kind==='distribution' && !doc.disabled && !doc.deleted &&
  (!doc.fiscalYear || doc.fiscalYear===year?.code);
export const percentageText=weight=>String(weight/1000000);

const size=new Map([['monthly',1],['quarterly',3],['half-yearly',6],['yearly',12]]);
// A fiscal quarter can start in any month. Always look up the calendar
// month, including for a period that wraps from December to January.
export function periodWeights(doc,from,to,period='monthly') {
  const weights=templateWeights(doc);
  const months=budgetMonths(from,to);
  const result=[];
  const length=size.get(period);
  if (!length) return result;
  for (let i=0;i<months.length;i+=length) {
    const range=months.slice(i,i+length);
    const weight=range.reduce((sum,month)=>sum+weights[Number(month.slice(5))-1],0);
    result.push({from:range[0],to:range.at(-1),weight});
  }
  return result;
}

export function distributionLinks(state,id) {
  return state.professional.filter(row=>!row.deleted && row.distribution===id &&
    ['budget-document','annual-budget','distribution-target'].includes(row.kind));
}
