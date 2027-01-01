import {createHash,randomUUID} from 'node:crypto';
import {isTradeOrder,orderForNote,salesOrder} from '../public/stock-trade-orders.js';
import {code,divRound,fail,moneyFor,quantity,scale,txt} from './engine.mjs';
import {baseCurrency,moneyScale} from '../public/base-currency.js';
import {heldUnits} from '../public/stock-reservations.js';
import {runPythonTask,runWorkflowScript,workflowDocument} from './stock-workflow-scripts.mjs';
import {branchPolicy,branchSteps,ensureReviewers,nextPolicy} from './stock-approval-branches.mjs';
import {amountCondition,approvalTargets,mayReview,reviewChoices,supplierTargets,voucherPurposes} from '../public/stock-approvals.js';

const approval='stock-approval',policy='stock-approval-rule';
const roles=['owner','accountant'];
const invalid=()=>fail('راجع شروط الموافقة ومراحلها والمستخدمين المكلّفين بها.');
const forbidden=()=>fail('ليست لديك صلاحية لهذه العملية');
const stale=()=>fail('تغيّر المستند أو مسار الموافقة. اسحب الطلب وأعد تقديمه بعد المراجعة.');
const pending=r=>r.kind===approval && r.status==='pending';
const key=r=>r.kind+':'+r.code;
const enabled=r=>r.kind===policy && !r.disabled;
const active=u=>Number(u.active)===1;
const operations=new Set(['transfer','receive','return','return-rejected','return-products','reverse']);
const targets=kind=>typeof kind==='string' && Object.hasOwn(approvalTargets,kind);
const purchase='stock-subcontract-purchase';
const stamp=(ctx,action,reason='',step=0)=>({action,actor:ctx.actor,role:ctx.role,at:new Date().toISOString(),step,reason});

export function publicApproval({command,fingerprint,pythonChecks,...record}) {
  return record;
}

export function publicPolicy(rule) {
  if (rule.workflow?.runtime!=='python') return rule;
  const {validate,transitions,...fields}=rule.workflow;
  return {...rule,workflow:{...fields,hasValidation:!!validate,
    transitions:transitions.map(({expression,script,...t})=>({...t,hasExpression:!!expression,hasTask:!!script}))}};
}

async function write(ctx,record,action) {
  const id=key(record);
  await ctx.masters.upsert({...ctx.datasetKey(ctx.mode),kind:'professional',code:id,payload:JSON.stringify(record)},
    ['tenant_id','mode','kind','code']);
  await ctx.audit(ctx.mode,'master',ctx.actor,[id,action,record.version].join(' · '));
  ctx.editedScopes.add(ctx.mode);
  if (record.kind===policy) return record;
  const {kind,code,version,status}=record;
  return roles.includes(ctx.role)?publicApproval(record):{kind,code,version,status};
}

async function savePolicy(ctx,{code:id,version,values:v},data) {
  if (ctx.role!=='owner') forbidden();
  const rules=data.professional;
  const prev=rules.find(r=>r.kind===policy && r.code===id);
  if (version!==(prev?.version ?? 0)) return null;
  if (prev && rules.some(r=>pending(r) && r.steps.some(s=>s.policy===id)))
    fail('أكمل طلبات الموافقة المعلّقة على هذا المسار أو اسحبها قبل تعديله.');
  const {target,operation}=v;
  if (v.action!=='save' || !targets(target) || !approvalTargets[target].includes(operation) ||
      v.workflow===undefined && (!Array.isArray(v.steps) || !v.steps.length || v.steps.length>10) ||
      [v.disabled,v.allowSelf].some(x=>x!==undefined && typeof x!=='boolean')) invalid();
  const name=txt(v.name,'الاسم',100);
  const purpose=v.purpose || '';
  const location=v.location?code(v.location):'',item=v.item?code(v.item):'';
  const minQty=String(quantity(v.minQty || '0')/1000);
  const supplier=txt(v.supplier,'المورد',160,true);
  const minAmount=String(moneyFor(data)(v.minAmount || '0')/moneyScale(data));
  if (purpose && (target!=='stock-voucher' || !voucherPurposes.includes(purpose)) ||
      supplier && !supplierTargets.includes(target) || minAmount!=='0' && !amountCondition(target,operation) ||
      location && !data.locations.some(l=>l.code===location) ||
      item && !data.items.some(i=>i.code===item) ||
      rules.some(r=>r.kind===policy && r.name===name && r.code!==id)) invalid();
  const users=(await ctx.users()).filter(active);
  const workflow=v.workflow===undefined?undefined:await branchPolicy(v,data,users);
  const steps=workflow?undefined:v.steps.map(step=>{
    if (!roles.includes(step?.role)) invalid();
    const role=step.role,username=txt(step.username,'اسم المستخدم',40,true).toLowerCase();
    if (!v.disabled && !users.some(u=>u.role===role && (!username || username===u.username))) invalid();
    return {name:txt(step.name,'الاسم',80),role,username};
  });
  return write(ctx,{kind:policy,code:id,version:version+1,target,operation,name,purpose,location,item,minQty,supplier,minAmount,
    ...(workflow?{workflow}:{allowSelf:v.allowSelf===true,steps}),disabled:v.disabled===true,updatedBy:ctx.actor,updatedAt:new Date().toISOString()},'save');
}

// Both forms can send rejected products back. Applying the rejection rules
// to the rejected portion prevents the combined form bypassing that review.
const applies=(r,action)=>r.operation===action || r.target==='stock-subcontract-order' &&
  (r.operation==='return-products' && action==='return-rejected' || r.operation==='return-rejected' && action==='return-products');
const matches=(r,p)=>r.target===p.kind && applies(r,p.action) &&
  !(r.operation==='return-rejected' && p.action==='return-products' && !Number(p.rejectedQty)) &&
  (!r.purpose || r.purpose===p.purpose) && (!r.location || p.locations.includes(r.location)) &&
  (!r.supplier || r.supplier===p.party) && (!Number(r.minAmount) || Number(p.invoiceBaseNet ?? p.baseAmount ?? p.amount)>=Number(r.minAmount)) &&
  (!r.item || p.item===r.item || p.lines.some(l=>l.item===r.item)) && quantity(r.minQty)<=quantity(p.qty);

// Generic stock events do not carry an approvable voucher. Force a matching
// movement through the document path, even when the caller skips the UI.
export function guardApprovalEvent(e,records) {
  if (!voucherPurposes.includes(e.type)) return;
  const movement={kind:'stock-voucher',action:'submit',purpose:e.type,item:e.item,
    locations:[e.location,e.to],qty:e.stockQty ?? e.qty,lines:[]};
  if (records.some(r=>enabled(r) && matches(r,movement)))
    fail('تتطلب الحركة موافقة. أنشئ قيد مخزون من المخازن لإرساله للمراجعة.');
}

const selectedEffects=(r,effects)=>effects.map(e=>r.operation==='return-rejected' && e.action==='return-products'?
  {...e,qty:e.rejectedQty}:e).filter(e=>matches(r,e));

async function stepsFor(records,effects,owner,pythonChecks,replay=false) {
  const steps=[];
  for (const r of records.filter(enabled).sort((a,b)=>a.code<b.code?-1:a.code>b.code?1:0)) {
    const selected=selectedEffects(r,effects);
    if (!selected.length) continue;
    const stages=r.workflow?await branchSteps(r,selected,steps.length,owner,pythonChecks,replay):
      r.steps.map(s=>({...s,allowSelf:r.allowSelf}));
    for (const stage of stages)
      steps.push({...stage,policy:r.code,policyName:r.name,version:r.version});
  }
  return steps;
}

const scaled=new Set(['stock-standard-cost','stock-landed-cost']);
const compact=values=>[...new Set(values.filter(Boolean))];
const sumQty=lines=>String(lines.reduce((n,l)=>n+quantity(l.qty ?? 0)+quantity(l.rejectedQty ?? 0),0)/1000);

// The movement engine keeps components and products separately. Both sides
// must be visible to reviewers and eligible for item and warehouse rules.
function productionLines(row,op) {
  const location=!op || op.action==='transfer' || row.skipTransfer?row.source:row.wip;
  const lines=(op?.lines ?? row.lines).map(l=>({...l,location,inventoryDimensions:row.inventoryDimensions}));
  const tags=row.inventoryDimensions || row.toInventoryDimensions
    ? {...row.inventoryDimensions,...row.toInventoryDimensions}:undefined;
  if (!op || ['receive','return-products'].includes(op.action)) {
    lines.push({item:row.item,location:row.target,output:true,qty:op?.goodQty ?? row.qty,
      tracking:op?.tracking,ref:op?.ref,inventoryDimensions:tags});
    for (const product of (op ?? row).secondary ?? []) {
      const qty=product.goodQty ?? product.qty;
      if (quantity(qty)) lines.push({...product,qty,output:true,location:product.location || row.target,
        inventoryDimensions:tags});
    }
  }
  const returned=op?.action==='return-rejected';
  if (returned || Number(op?.rejectedQty)) lines.push({item:row.item,location:op.rejectedLocation,qty:'0',
    rejectedQty:returned?op.qty:op.rejectedQty,rejectedTracking:returned?op.tracking:op.rejectedTracking,
    ref:returned?op.ref:op.rejectedRef ?? (Number(op.goodQty)?op.ref+'-R':op.ref),inventoryDimensions:tags});
  return lines;
}

// Build the review from the validated posting, not client-supplied totals,
// supplier names, or warehouse hints. A grouped bill or multi-level order
// may include documents protected by different policies.
// A combined invoice appears once on every participating note. Review the
// complete invoice for thresholds and sum only each note's allocated share.
function tradeEffect(row,op,data) {
  const source=op?.net!=null?op:row;
  const {currency,fxRate,invoiceRateRef,termRef,paymentDueDate,customFields,customFieldMeta,customFieldTarget}=source;
  const facts={currency,fxRate,invoiceRateRef,termRef,paymentDueDate,customFields,customFieldMeta,customFieldTarget,
    baseCurrency:baseCurrency(data)};
  // Grouped invoices share the full invoice metadata. Expose only the
  // current note's item rows to its own approval, in the validated order.
  if (op?.lines && customFields?.items) {
    facts.customFields={...customFields,items:op.lines.map((line,i)=>
      customFields.items[source===row?line.index:(line.lineNo ?? i+1)-1] ?? {})};
  }
  if (!op && row.baseAmount!=null) return {...facts,amount:row.amount,baseAmount:row.baseAmount};
  if (op?.net==null) return facts;
  if (op.baseNet==null) return {...facts,amount:op.net,tax:op.tax,grandTotal:op.total};
  const portion=(key,digits)=>{
    if (!op.notes) return op[key==='amount'?'net':key==='baseAmount'?'baseNet':key];
    const minor=op.lines.reduce((n,line)=>{
      const [whole,part='']=line[key].replace(/^-/,'').split('.');
      return n+BigInt(whole+part.padEnd(digits,'0'))*(line[key].startsWith('-')?-1n:1n);
    },0n);
    return String(Number(minor)/10**digits);
  };
  const base=data.basePrecision ?? 2;
  return {...facts,dueDate:op.dueDate,invoiceBaseNet:op.baseNet,
    amount:portion('amount',op.precision),tax:portion('tax',op.precision),grandTotal:portion('total',op.precision),
    baseAmount:portion('baseAmount',base),baseTax:portion('baseTax',base),baseGrandTotal:portion('baseTotal',base)};
}

function effectOf(row,action,values,data) {
  const {kind,code,date,purpose,item,supplier,party,rate,note,reason}=row;
  let op,lines=row.lines || [];
  if (row.operations || kind==='stock-bom') {
    if (operations.has(action)) op=action==='reverse'?row.operations.find(o=>o.ref===values.ref):row.operations.at(-1);
    lines=productionLines(row,op);
  } else if ((row.invoices || row.directInvoices) && ['bill','cancel-bill','return','cancel-return'].includes(action)) {
    const docs=action.endsWith('bill')?row.directInvoices ?? row.invoices:row.returns;
    op=action.startsWith('cancel-')?docs.find(d=>d.ref===values.ref.trim()):docs.at(-1);
    if (isTradeOrder(kind) && action==='cancel-bill') op={...op,date:values.date};
    lines=(op?.lines || []).map(l=>{
      const source=row.lines[l.index];
      return {item:source.item,location:l.rejected?source.rejectedLocation:source.location,inventoryDimensions:source.inventoryDimensions,
        ...(isTradeOrder(kind) && {unit:source.unit,dueDate:source.dueDate}),
        amount:l.amount,baseAmount:l.baseAmount,tax:l.tax,total:l.total,
        price:l.price ?? source.price,...(l.rejected?{rejectedQty:l.qty,qty:'0'}:{qty:l.qty}),taxRate:l.taxRate};
    });
  } else if (kind==='stock-voucher' && action==='receive') lines=lines.filter(l=>values.refs.includes(l.ref));
  else if (kind==='stock-request' && ['reserve','release'].includes(action)) {
    const previous=data.professional.find(r=>r.kind===kind && r.code===code);
    lines=lines.flatMap((line,i)=>{
      const held=heldUnits(row,line),old=heldUnits(previous,previous.lines[i]);
      if (values.action==='allocate' && values.index!==i || !old && !held) return [];
      return [{...line,qty:String((Math.abs(held-old) || held)/1000)}];
    });
  }
  if (scaled.has(kind)) lines=lines.map(l=>({...l,qty:String(l.qty/1000)}));
  const locations=compact([row.location,row.source,row.wip,row.target,row.to,row.transit,op?.rejectedLocation,
    ...lines.flatMap(l=>[l.location,l.to,l.wip,l.target,l.rejectedLocation])]);
  const qty=op?.qty ?? (scaled.has(kind)?null:row.qty) ?? sumQty(lines);
  const returned=op?.action==='return-rejected';
  // Use each validated line's rounded base value. A contractor commitment
  // uses the actual estimates generated for its component orders.
  const factor=moneyScale(data),money=moneyFor(data);
  const total=rows=>rows.reduce((sum,l)=>sum+(kind===purchase?money(l.amount):
    divRound(BigInt(quantity(l.qty))*BigInt(scale(l.price ?? l.rate,4,'سعر الوحدة'))*BigInt(factor),10000000n)),0);
  let amount=op?.serviceCredit ?? op?.extra ?? (returned?'0':undefined);
  const trade=isTradeOrder(kind) || orderForNote(kind)?tradeEffect(row,op,data):{};
  if (trade.amount==null && amountCondition(kind,action) && action!=='receive') {
    const minor=kind==='stock-landed-cost'?row.amount:total(row.operations?[row]:lines);
    amount=String(minor/factor);
    money(amount);
  }
  return {kind,code,date:op?.date || (action==='receive'?values.date:date),action,purpose,item,
    qty:String(qty),locations,lines,party:supplier || party,rate,ref:op?.ref,
    rejectedQty:returned?op.qty:op?.rejectedQty ?? sumQty(lines.map(l=>({qty:l.rejectedQty}))),
    amount,note:op?.reason || reason || op?.note || note,rejectionReason:op?.rejectionReason,
    supplierBill:op?.supplierBill,receipt:op?.receipt,supplierCredit:op?.supplierCredit,
    order:row.order || row.salesOrder,...(isTradeOrder(kind) && {dueDate:op?.dueDate ?? row.dueDate}),
    ...trade,
    source:row.source || row.location,target:row.target || row.to,wip:row.wip,transit:row.transit,
    inventoryDimensions:row.inventoryDimensions,toInventoryDimensions:row.toInventoryDimensions,
    goodQty:op?.goodQty,rejectedLocation:op?.rejectedLocation,tracking:op?.tracking,
    rejectedTracking:returned?op.tracking:op?.rejectedTracking};
}

function operationOf(body,data) {
  const action=body.values?.action;
  if (body.kind==='stock-request' && action==='reorder') return 'submit';
  if (body.kind==='stock-request' && action==='allocate') {
    const previous=data.professional.find(r=>r.kind===body.kind && r.code===body.code);
    const line=previous?.lines[body.values.index];
    return line && quantity(body.values.reservedQty)<heldUnits(previous,line)?'release':'reserve';
  }
  return action;
}

async function snapshot(ctx,before,body) {
  const old=new Map(before.professional.map(r=>[key(r),r.version]));
  const changed=(await ctx.load(ctx.mode)).professional.filter(r=>targets(r.kind) && old.get(key(r))!==r.version)
    .sort((a,b)=>key(a)<key(b)?-1:key(a)>key(b)?1:0);
  if (!changed.some(r=>r.kind===body.kind && r.code===body.code)) stale();
  // The final posting is attributed to the actual approving user. All
  // material fields, including allocations and generated orders, must match.
  const material=changed.map(({modifiedBy,submittedBy,updatedBy,cancelledBy,...row})=>{
    for (const name of ['operations','invoices','directInvoices','returns','history']) if (Array.isArray(row[name]))
      row[name]=row[name].map(({actor,cancelledBy,...fields})=>fields);
    return row;
  });
  const fingerprint=createHash('sha256').update(JSON.stringify(material)).digest('hex');
  const action=operationOf(body,before);
  return {fingerprint,effects:changed.map(row=>effectOf(row,action,body.values,before))};
}

async function preview(ctx,data,command) {
  // The isolated store shares the tenant lock and database transaction, but
  // no translation queue or after-commit callbacks. No ledger writes survive.
  await ctx.db.exec('SAVEPOINT stock_approval_preview');
  try {
    if (!await ctx.simulate(structuredClone(command))) return null;
    return await snapshot(ctx,data,command);
  } finally {
    await ctx.db.exec('ROLLBACK TO SAVEPOINT stock_approval_preview');
    await ctx.db.exec('RELEASE SAVEPOINT stock_approval_preview');
  }
}

function review(ctx,row,v) {
  if (!roles.includes(ctx.role)) forbidden();
  const {action}=v;
  const stage=row.steps[row.step];
  const transition=action==='transition';
  if (!['approve','reject','withdraw','transition'].includes(action) ||
      action!=='withdraw' && !!stage.transitions!==transition ||
      Object.keys(v).some(k=>!['action','reason'].includes(k) && !(transition && k==='transition'))) invalid();
  if (action==='withdraw'?ctx.actor!==row.requester && ctx.role!=='owner':
      !mayReview(row,{role:ctx.role,username:ctx.actor})) forbidden();
  const route=transition && reviewChoices(row,{username:ctx.actor,role:ctx.role}).find(t=>t.index===v.transition);
  if (transition && !route) forbidden();
  const rejected=action==='reject' || route?.to==='rejected';
  const back=route && route.to<row.step;
  const reason=txt(v.reason,'السبب',500,action!=='withdraw' && !rejected && !back);
  return {action,route,rejected,back,reason};
}

async function decide(ctx,{code:id,version,values:v},data) {
  const row=data.professional.find(r=>r.kind===approval && r.code===id);
  if (!row || row.version!==version || !pending(row)) return null;
  const {action,route,rejected,back,reason}=review(ctx,row,v);
  const decision=stamp(ctx,action,reason,row.step);
  if (route) Object.assign(decision,{transition:route.index,label:route.action,to:route.to});
  const history=[...row.history,decision];
  const next={...row,version:version+1,history};
  if (route?.script || Number.isInteger(route?.pythonTask)) {
    const step=row.steps[row.step];
    const rule=data.professional.find(r=>enabled(r) && r.code===step.policy && r.version===step.version);
    if (!rule) stale();
    const doc=workflowDocument(selectedEffects(rule,row.effects),row.requester);
    const state=Number.isInteger(route.to)?row.steps[route.to].name:route.to;
    if (rule.workflow.runtime==='python') {
      const transition=rule.workflow.transitions[route.pythonTask];
      if (!transition?.script || transition.action!==route.action) stale();
      await runPythonTask(transition.script,doc,next,decision,step.policy,state,step.name,route.action);
    } else runWorkflowScript(route.script,doc,next,decision,step.policy,state,step.name,route.action);
  }
  if (rejected || action==='withdraw') next.status=rejected?'rejected':'withdrawn';
  else {
    const users=(await ctx.users()).filter(active);
    const assigned=(username,role)=>users.some(u=>u.username===username && u.role===role);
    const changed=async effects=>JSON.stringify(
      await stepsFor(data.professional,effects,row.requester,row.pythonChecks ?? [],true))!==JSON.stringify(row.steps);
    if (history.some(h=>!assigned(h.actor,h.role)) || await changed(row.effects)) stale();
    next.step=route?route.to==='approved'?nextPolicy(row.steps,row.step):route.to:row.step+1;
    const path=row.path ?? row.steps.slice(0,row.step).map((_,index)=>index);
    next.path=back?path.slice(0,path.indexOf(next.step)):[...path,row.step];
    if (next.step===row.steps.length) {
      // Never accept a replacement command from the approver. A stale version
      // aborts before posting. A changed calculated result aborts the whole
      // transaction, including any nested stock events, holds, and audit rows.
      // The immutable command was entered by the requester. Field grants
      // still belong to that account, even when a different role approves.
      const posted=await ctx.execute(structuredClone(row.command),undefined,row.history[0]);
      if (!posted) return null;
      const result=await snapshot(ctx,data,row.command);
      if (result.fingerprint!==row.fingerprint || await changed(result.effects)) stale();
      next.status='approved';
      next.postedVersion=posted.version;
    }
  }
  return write(ctx,next,action);
}

// Frappe intersects the available action names across documents. A
// quantity condition can change the index or destination for each document.
// Earlier policies can also shift the same stage within the combined steps.
async function bulkDecision(ctx,body,data) {
  const {decisions,reason}=body.values;
  if (Object.keys(body.values).some(k=>!['action','decisions','reason'].includes(k)) ||
      !Array.isArray(decisions) || decisions.length<2 || decisions.length>50) invalid();
  const requests=new Map(data.professional.filter(pending).map(row=>[row.code,row]));
  const commands=new Map();
  let common;
  for (const entry of decisions) {
    if (!entry || typeof entry!=='object' || Array.isArray(entry) ||
        Object.keys(entry).some(k=>!['code','version','action','transition'].includes(k)) ||
        !Number.isSafeInteger(entry.version) || entry.version<1 ||
        !['approve','reject','transition'].includes(entry.action)) invalid();
    const id=code(entry.code);
    if (commands.has(id) || !commands.size && id!==body.code) invalid();
    const row=requests.get(id);
    if (!row || row.version!==entry.version || !commands.size && body.version!==entry.version) return null;
    const {action,version}=entry;
    const values={action,reason,...(entry.transition!==undefined && {transition:entry.transition})};
    const {route}=review(ctx,row,values);
    // If the same reviewer sees two routes with this label, the common
    // action does not identify a unique decision. Review this row separately.
    if (route && reviewChoices(row,{role:ctx.role,username:ctx.actor})
      .some(t=>t.action===route.action && t.index!==route.index)) invalid();
    const stage=row.steps[row.step];
    const ordinal=row.step-row.steps.findIndex(s=>s.policy===stage.policy);
    const signature=JSON.stringify([stage.policy,stage.version,ordinal,action,route?.action]);
    if (common && common!==signature) invalid();
    common=signature;
    commands.set(id,{code:id,version,values});
  }

  // The tenant transaction encloses every decision and ledger posting.
  // Reload after each write so later validations see updated stock and holds.
  // Beyond this point a conflict must throw to roll back earlier decisions.
  const results=[];
  for (const command of commands.values()) {
    if (results.length) data=await ctx.load(ctx.mode);
    const result=await decide(ctx,command,data);
    if (!result) stale();
    const {code,version,status,step}=result;
    results.push({code,version,status,step});
  }
  return {kind:approval,code:body.code,version:results[0].version,decisions:results};
}

export async function approvalGate(body,ctx) {
  const kind=body?.kind;
  // Service purchases are generated by a work order only. Keep the normal
  // invalid-document response for attempts to post one directly.
  if (kind===purchase) return ctx.execute(body);
  if (kind!==approval && kind!==policy && !targets(kind)) return ctx.execute(body);
  if (!roles.includes(ctx.role) && (ctx.role!=='warehouse' || !['stock-request','stock-voucher'].includes(kind))) forbidden();
  const {version,values}=body;
  if (!Number.isSafeInteger(version) || version<0 || !values || typeof values!=='object' || Array.isArray(values)) invalid();
  const command={kind,code:code(body.code),version,values};
  const data=await ctx.load(ctx.mode);
  if (kind===policy) return savePolicy(ctx,command,data);
  if (kind===approval) return values.action==='bulk'?bulkDecision(ctx,command,data):decide(ctx,command,data);
  const action=operationOf(command,data);
  const records=data.professional;
  const locked=new Set(records.filter(pending).flatMap(r=>r.effects.map(key)));
  if (locked.has(key(command))) return null;
  // A pending stop or cancellation must not race its own delivery. Keep
  // unrelated orders with the same code in their separate namespaces.
  const related=orderForNote(kind) || (kind==='stock-work-order' && salesOrder);
  if (related && locked.size) {
    const prior=records.find(r=>key(r)===key(command));
    const source=orderForNote(kind)?values.order ?? prior?.order:values.salesOrder ?? prior?.salesOrder;
    if (source && locked.has(related+':'+source)) return null;
  }
  if (isTradeOrder(kind) && records.some(r=>pending(r) && r.effects.some(e=>
    e.order===command.code && (orderForNote(e.kind)===kind || e.kind==='stock-work-order' && kind===salesOrder)))) return null;
  const grouped=kind==='stock-work-order' && ['submit','cancel'].includes(action) ||
    ['stock-delivery-note','stock-purchase-receipt'].includes(kind) && ['bill','cancel-bill'].includes(action);
  const candidates=records.some(r=>enabled(r) && applies(r,action) &&
    (r.target===kind || grouped && kind==='stock-work-order' && ['stock-subcontract-order',purchase].includes(r.target)));
  if (!approvalTargets[kind].includes(action) || !candidates && !(grouped && locked.size)) return ctx.execute(body,data);
  const result=await preview(ctx,data,command);
  if (!result || result.effects.some(e=>locked.has(key(e)))) return null;
  const pythonChecks=[];
  const steps=await stepsFor(records,result.effects,ctx.actor,pythonChecks);
  if (!steps.length) return ctx.execute(body,data);
  const users=(await ctx.users()).filter(active);
  ensureReviewers(steps,users,ctx.actor);
  const request={kind:approval,code:'APR-'+randomUUID(),version:1,status:'pending',steps,step:0,
    requester:ctx.actor,history:[stamp(ctx,'submit')],target:kind,document:command.code,operation:action,
    command,...result,...(pythonChecks.length && {pythonChecks})};
  for (const id of new Set(steps.map(step=>step.policy))) {
    const rule=records.find(r=>enabled(r) && r.code===id);
    if (rule.workflow?.validate) {
      const doc=workflowDocument(selectedEffects(rule,result.effects),ctx.actor);
      const run=rule.workflow.runtime==='python'?runPythonTask:runWorkflowScript;
      await run(rule.workflow.validate,doc,request,request.history[0],rule.code,rule.workflow.states[0]);
    }
  }
  return write(ctx,request,'submit');
}
