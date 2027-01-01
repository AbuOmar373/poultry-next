import { code, date, dayNo, fail, moneyFor, monthEnd, quantity, scale, today, txt } from './engine.mjs';
import { normalizeBudgetDocument } from './budget-document.mjs';
import { currencyPrecision, moneyScale } from '../public/base-currency.js';
import { budgetUsage, budgetViolations } from '../public/budget-controls.js';
import { commitmentPrice, projectedCommitments } from '../public/budget-commitments.js';
import { fiscalYearAt } from '../public/fiscal-year.js';

export const budgetKinds = new Set(['budget-document','budget-commitment','budget-policy']);
const invalid = () => fail('راجع بنود الموازنة.');
const decimal = (data,amount) => (amount/moneyScale(data)).toFixed(currencyPrecision(data));

function only(values,fields) {
  if (Object.keys(values).some(key=>!fields.includes(key))) invalid();
}

// The farm write lock covers numbering, both sides of a revision and the ledger checks.
function nextCode(rows,prefix) {
  const numbers=rows.map(row=>row.code).filter(key=>key.startsWith(prefix)).map(key=>key.slice(prefix.length));
  const last=numbers.reduce((max,value)=>/^\d{8}$/.test(value)?Math.max(max,Number(value)):max,0);
  if (last>=99999999) invalid();
  return prefix+String(last+1).padStart(8,'0');
}

export function enforceBudgets(before,after,role,warnings) {
  const issues=budgetViolations(before,after);
  if (!issues.length) return;
  const exception=after.professional.find(row=>row.kind==='budget-policy')?.exceptionRole;
  const stop=issues.find(issue=>issue.action==='stop' && !(exception && role===exception));
  if (!['owner','accountant'].includes(role)) {
    if (stop) fail('تجاوزت العملية الميزانية المعتمدة. راجع المحاسب.');
    return;
  }
  const {code,account,month,amount,allowed,limit}=stop || issues[0];
  const template=limit==='annual'
    ? 'تجاوزت الميزانية {code} للحساب {account} الحد الإجمالي {allowed} وبلغت {amount}.'
    : 'تجاوزت الميزانية {code} للحساب {account} مخصصات الفترة حتى {month} البالغة {allowed} ووصلت إلى {amount}.';
  const values={code,account,month,amount:decimal(after,amount),allowed:decimal(after,allowed)};
  if (stop) fail(template,values);
  warnings.push({template,values});
}

function documentChange(id,previous,values,data,getLedger) {
  const {action}=values;
  const kind='budget-document', version=(previous?.version ?? 0)+1;
  if (action==='controls') {
    if (!previous || monthEnd(previous.to)<=data.closedThrough) invalid();
    return {record:{kind,code:id,version,...normalizeBudgetDocument({code:id,values},data)}};
  }
  if (action==='save' || action==='submit') {
    const fields=normalizeBudgetDocument({code:id,values},data);
    const record={kind,code:id,version,...fields};
    const ledger=getLedger();
    if (ledger.accounts[record.account]?.[1]==='expense') {
      const {actual}=budgetUsage(ledger,record);
      if (actual>record.amount) fail('لا يمكن أن تقل الميزانية عن المصروف الفعلي البالغ {amount}.',
        {amount:decimal(data,actual)});
    }
    return {record};
  }
  only(values,['action']);
  if (!previous || previous.deleted) invalid();
  if (action==='delete' && previous.status==='draft') {
    return {record:{...previous,version,deleted:true,status:'cancelled'}};
  }
  if (monthEnd(previous.to)<=data.closedThrough) fail('اختر شهرًا مفتوحًا للموازنة.');
  const cancelled={...previous,status:'cancelled',version};
  if (action==='cancel' && previous.status==='submitted') return {record:cancelled};
  const revise=action==='revise' && previous.status==='submitted';
  if (!revise && !(action==='amend' && previous.status==='cancelled')) invalid();
  const rows=data.professional.filter(row=>row.kind===kind);
  if (rows.some(row=>!row.deleted && (row.revisionOf===id || row.amendedFrom===id))) invalid();
  const newId=nextCode(rows,'BUDGET-');
  const {against,target,dimension,from,to,frequency,equal,account,amount,controls,periods}=previous;
  const {distribution,distributionVersion}=previous;
  // Revalidate the scope and fiscal boundaries, which may have changed since cancellation.
  // The source's immutable weights can differ from the rounded percent column.
  const fields=normalizeBudgetDocument({code:newId,values:{
    action:'save',against,target,dimension,from,to,frequency,equal,account,controls,amount:decimal(data,amount),
    ...(distribution?{distribution,distributionVersion}:{periods:periods.map(row=>({...row,amount:decimal(data,row.amount)}))}),
  }},{...data,professional:data.professional.filter(row=>row!==previous)},previous);
  return {
    record:{kind,code:newId,version:1,...fields,periods,[revise?'revisionOf':'amendedFrom']:id},
    related:[{...cancelled,[revise?'revisedBy':'amendedBy']:newId}],
  };
}

function commitment(id,previous,values,data,ledger) {
  const posting=date(values.date);
  if (posting<data.start || posting<=data.closedThrough) fail('اختر شهرًا مفتوحًا للموازنة.');
  if (posting>today()) fail('اختر تاريخ اليوم أو تاريخًا سابقًا.');
  if (fiscalYearAt(data,posting)?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
  const rows=projectedCommitments(ledger,'2099-12').filter(row=>row.kind==='budget-commitment');
  if (previous) {
    only(values,['action','date']);
    const outstanding=rows.find(row=>row.code===id);
    if (values.action!=='close' || previous.closed || posting<previous.date || !outstanding?.remaining ||
        outstanding.fulfilled!==projectedCommitments(ledger,posting).find(row=>row.kind===previous.kind && row.code===id)?.fulfilled)
      invalid();
    return {...previous,version:previous.version+1,closed:true,closedDate:posting};
  }
  only(values,['type','budget','date','reference','amount','request','qty','rateRef']);
  const {type,budget}=values;
  const doc=data.professional.find(row=>row.kind==='budget-document' && row.code===budget && row.status==='submitted');
  const month=posting.slice(0,7);
  if (!doc || !['request','order'].includes(type) || !doc.controls[type] || month<doc.from || month>doc.to ||
      ledger.accounts[doc.account]?.[1]!=='expense') invalid();
  const {account,against,target,dimension}=doc;
  const rateRef=txt(values.rateRef,'المرجع',80,true);
  if (rateRef) {
    const quote=ledger.fx.rates.find(row=>row.ref===rateRef && row.date<=posting && ['market','buy'].includes(row.purpose));
    if (!quote) fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    const policy=data.professional.find(row=>row.kind==='policy');
    if (policy?.enforceFreshRates && dayNo(posting)-dayNo(quote.sourceDate || quote.date)>policy.staleDays)
      fail('سعر الصرف أقدم من المهلة المحددة. اختر سعرًا أحدث.');
  }
  quantity(values.qty===undefined?'1':values.qty,'الكمية',false);
  scale(values.amount,4,'سعر الوحدة',false,Number.MAX_SAFE_INTEGER);
  const price=commitmentPrice(ledger,{...values,date:posting,rateRef});
  if (!price) invalid();
  const {amount}=price;
  moneyFor(data)(decimal(data,amount),'المبلغ',false);
  const reference=txt(values.reference,'المرجع',80,true) || id;
  if (rows.some(row=>row.type===type && row.reference===reference))
    fail('مرجع الالتزام مستخدم من قبل.');
  const request=txt(values.request,'المرجع',50,true);
  if (request) {
    const parent=rows.find(row=>row.code===request && row.type==='request');
    if (type!=='order' || !parent || parent.closed || parent.date>posting || parent.remaining<amount ||
        account!==parent.account || against!==parent.against || target!==parent.target || dimension!==parent.dimension)
      fail('راجع طلب المواد وتاريخه والمبلغ المتبقي منه.');
  }
  return {kind:'budget-commitment',code:id,version:1,type,budget,account,against,target,dimension,
    date:posting,reference,...price,closed:false,...(request && {request})};
}

export function budgetCommand(body,data,getLedger,role,warnings) {
  const {kind,values,version}=body;
  if (!values || typeof values!=='object' || Array.isArray(values) || !Number.isSafeInteger(version) || version<0) invalid();
  const rows=data.professional.filter(row=>row.kind===kind);
  const auto=kind==='budget-document'?'BUDGET-':values.type==='request'?'MR-':'PO-';
  const id=body.code==='' && !version ? nextCode(rows,auto) : code(body.code);
  const previous=rows.find(row=>row.code===id);
  if (version!==(previous?.version ?? 0)) return null;
  if (kind==='budget-document') return documentChange(id,previous,values,data,getLedger);
  if (kind==='budget-policy') {
    only(values,['exceptionRole']);
    if (role!=='owner' || id!==kind || !['','owner','accountant'].includes(values.exceptionRole)) invalid();
    return {record:{kind,code:id,exceptionRole:values.exceptionRole,version:version+1}};
  }
  const ledger=getLedger();
  const record=commitment(id,previous,values,data,ledger);
  const professional=[...data.professional.filter(row=>row!==previous),record];
  enforceBudgets(ledger,{...ledger,professional},role,warnings);
  return {record};
}
