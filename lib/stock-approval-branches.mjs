import {code,fail,moneyFor,quantity,txt} from './engine.mjs';
import {checkPythonScripts,pythonConditions,workflowCondition,workflowDocument,workflowSource} from './stock-workflow-scripts.mjs';
import {moneyScale} from '../public/base-currency.js';
import {conditionFields,conditionOperators,mayAct} from '../public/stock-approvals.js';

const invalid=()=>fail('راجع حالات المسار والانتقالات وشروطها وصلاحيات كل إجراء.');
const deadEnd=()=>fail('يجب أن تصل كل حالة إلى الاعتماد. راجع الشروط وأضف مسارًا افتراضيًا عند الحاجة.');
const keys=(row,fields)=>row && typeof row==='object' && !Array.isArray(row) &&
  Object.keys(row).every(key=>fields.includes(key));

// Structured filters and expressions both use the validated document effects.
function conditionOf(condition,rule,data) {
  if (!keys(condition,['field','operator','value'])) invalid();
  const {field,operator,value}=condition;
  if (!conditionFields(rule.target,rule.operation).includes(field) || !conditionOperators(field).includes(operator)) invalid();
  let normalized;
  if (field==='amount') normalized=String(moneyFor(data)(value)/moneyScale(data));
  else if (field==='qty' || field==='rejectedQty') normalized=String(quantity(value)/1000);
  else if (field==='supplier') normalized=txt(value,'المورد',160);
  else {
    normalized=code(value);
    if (!(field==='item'?data.items:data.locations).some(row=>row.code===normalized)) invalid();
  }
  return {field,operator,value:normalized};
}

export async function branchPolicy(rule,data,users) {
  const w=rule.workflow;
  if (!keys(w,['states','transitions','validate','runtime']) || w.runtime!==undefined && w.runtime!=='python' ||
      rule.steps!==undefined || !Array.isArray(w.states) || !w.states.length ||
      w.states.length>10 || !Array.isArray(w.transitions) || !w.transitions.length || w.transitions.length>60) invalid();
  const states=w.states.map(state=>txt(state,'الاسم',80));
  if (new Set(states).size!==states.length) invalid();
  const isState=n=>Number.isInteger(n) && n>=0 && n<states.length;
  const python=w.runtime==='python';
  const validate=workflowSource(w.validate,false,python);
  let size=validate.length;
  const seen=new Set(),expressions=new Set();
  const transitions=w.transitions.map(raw=>{
    if (!keys(raw,['from','to','action','role','username','allowSelf','condition','expression','script'])) invalid();
    const {from,to,role,allowSelf=false}=raw;
    if (!isState(from) || !isState(to) && !['approved','rejected'].includes(to) || from===to ||
      !['owner','accountant'].includes(role) || typeof allowSelf!=='boolean') invalid();
    const action=txt(raw.action,'الاسم',80);
    const username=txt(raw.username,'اسم المستخدم',40,true).toLowerCase();
    if (!rule.disabled && !users.some(u=>u.role===role && (!username || u.username===username))) invalid();
    const condition=raw.condition===undefined?undefined:conditionOf(raw.condition,rule,data);
    const expression=workflowSource(raw.expression,true,python),script=workflowSource(raw.script,false,python);
    if ((size+=expression.length+script.length)>(python?36000:16000)) invalid();
    if (python && expression && expressions.add(JSON.stringify([from,expression])).size>12)
      fail('يمكن استخدام اثني عشر شرط Python مختلفًا كحد أقصى في المسار الواحد.');
    const key=JSON.stringify([from,action,role,username,condition,expression]);
    if (seen.has(key)) invalid();
    seen.add(key);
    return {from,to,action,role,username,allowSelf,...(condition && {condition}),
      ...(expression && {expression}),...(script && {script})};
  });
  // Increasing state numbers form the forward graph. Explicit back actions
  // require a reason and a visited destination when resolving a request.
  const reachable=new Set([0]);
  for (let i=0;i<states.length;i++) {
    const onward=transitions.filter(t=>t.from===i && (t.to==='approved' || t.to>i));
    if (!reachable.has(i) || !onward.length) deadEnd();
    for (const t of onward) if (isState(t.to)) reachable.add(t.to);
  }
  const workflow={states,transitions,...(validate && {validate}),...(python && {runtime:'python'})};
  if (python && !rule.disabled) await checkPythonScripts(workflow);
  return workflow;
}

function testCondition({field,operator,value},effects) {
  if (field==='supplier' || field==='item' || field==='location') {
    const found=effects.some(e=>field==='supplier'?e.party===value:field==='location'?e.locations.includes(value):
      e.item===value || e.lines.some(l=>l.item===value));
    return operator==='eq'?found:!found;
  }
  // All affected orders under the same policy form one approval. Summing
  // in thousandths covers the supported quantities and currency precisions.
  const fixed=x=>{
    const [n,d='']=String(x ?? 0).split('.');
    return BigInt(n)*1000n+BigInt(d.padEnd(3,'0'));
  };
  const actual=effects.reduce((n,e)=>n+fixed(field==='amount'?e.baseAmount ?? e.amount:e[field]),0n),expected=fixed(value);
  return {eq:actual===expected,ne:actual!==expected,lt:actual<expected,lte:actual<=expected,
    gt:actual>expected,gte:actual>=expected}[operator];
}

export async function branchSteps(rule,effects,offset,owner,checks,replay) {
  const {states,transitions,runtime}=rule.workflow;
  const doc=transitions.some(t=>t.expression) && workflowDocument(effects,owner);
  const candidates=transitions.filter(t=>!t.condition || testCondition(t.condition,effects));
  const python=runtime==='python';
  const matched=python && doc && await pythonConditions(rule,doc,
    candidates.filter(t=>t.expression).map(t=>transitions.indexOf(t)),checks,replay);
  return states.map((name,i)=>{
    const eligible=candidates.filter(t=>t.from===i && (!t.expression ||
      (python?matched.includes(transitions.indexOf(t)):workflowCondition(t.expression,doc,name))));
    // Matching conditional branches displace the default forward route for
    // everyone, before permissions. A junior cannot choose a fallback when
    // a high-value document qualifies for a senior review.
    const onward=t=>t.to==='approved' || t.to>i;
    const conditional=eligible.some(t=>onward(t) && (t.condition || t.expression));
    const routes=eligible.filter(t=>!conditional || t.condition || t.expression || !onward(t));
    return {name,transitions:routes.map(t=>{
      const {from,to,...fields}=t;
      if (python) {
        // No executable code in a request. Resolve the rule and its exact
        // version from the tenant at the time of the review.
        if (t.script) fields.pythonTask=transitions.indexOf(t);
        delete fields.script;
        delete fields.expression;
      }
      return {...fields,to:Number.isInteger(to)?offset+to:to};
    })};
  });
}

export function nextPolicy(steps,index) {
  const current=steps[index].policy;
  while (index<steps.length && steps[index].policy===current) index++;
  return index;
}

export function ensureReviewers(steps,users,requester) {
  const reachable=new Set([0]);
  for (let i=0;i<steps.length;i++) {
    if (!reachable.has(i)) continue;
    const step=steps[i];
    const choices=step.transitions?.filter(t=>t.to==='approved' || t.to>i) ?? [step];
    if (!choices.length) deadEnd();
    const possible=choices.filter(t=>users.some(u=>mayAct(t,u,requester)));
    if (!possible.length)
      fail('لا يوجد مستخدم نشط يمكنه اعتماد إحدى المراحل. راجع المكلّفين والموافقة الذاتية.');
    for (const route of possible)
      reachable.add(route.to==='approved'?nextPolicy(steps,i):route.to ?? i+1);
  }
}
