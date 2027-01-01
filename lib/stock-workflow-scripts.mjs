import {customName,tableDepth} from '../public/stock-custom-fields.js';
import {fail} from './engine.mjs';
import {createHash} from 'node:crypto';

// A small language, not a Python or JavaScript sandbox. Names are literal
// keys in Maps. No property traversal, dynamic calls or host objects.
const doctypes=new Map([
  ['stock-request','Material Request'],['stock-voucher','Stock Entry'],
  ['stock-sales-order','Sales Order'],['stock-purchase-order','Purchase Order'],
  ['stock-purchase-receipt','Purchase Receipt'],['stock-delivery-note','Delivery Note'],
  ['stock-work-order','Work Order'],['stock-bom','BOM'],
  ['stock-subcontract-order','Subcontracting Order'],['stock-subcontract-purchase','Purchase Order'],
  ['stock-landed-cost','Landed Cost Voucher'],['stock-standard-cost','Item Standard Cost'],
]);
const facts=new Set(['name','doctype','kind','operation','owner','posting_date','transaction_date','purpose','qty','total_qty','accepted_qty',
  'rejected_qty','amount','net_total','total_taxes_and_charges','grand_total','supplier','party','item_code','warehouse','item_codes','warehouses',
  'base_net_total','base_grand_total','base_total_taxes_and_charges','currency','conversion_rate','payment_terms_template',
  'line_count','workflow_state','customer','due_date','order','receipt','source_warehouse','target_warehouse']);
const writable=new Set(['priority','review_note']);
const lineFields=['idx','item_code','qty','rejected_qty','rate','warehouse','s_warehouse','t_warehouse','uom',
  'delivery_date','schedule_date','amount','base_amount'];
const localName=name=>/^[a-zA-Z]\w{0,39}$/.test(name) && !literals.has(name) &&
  !['doc','frappe','import','exec','eval','return','if','else','elif','or','and','not','in','is','for','while','def','class','pass','len','abs','str'].includes(name);
const context=new Set(['reason','action','previous_state']);
const literals=new Map([['None',null],['True',true],['False',false]]);
const syntax=line=>fail('راجع صيغة نص الموافقة أو الحقول المسموحة في السطر {line}.',{line});
const invalid=line=>fail('راجع قيم نص الموافقة وأنواعها في السطر {line}.',{line});
const limit=()=>fail('تجاوز نص الموافقة حدود الطول أو التعقيد المسموح بها.');
const unit=1000000n;
const max=10n**24n;
const bounded=x=>x>max || x< -max?limit():x;
const decimal=s=>{
  const [whole,fraction='']=String(s).split('.');
  const part=BigInt(fraction.padEnd(6,'0'));
  return bounded(BigInt(whole)*unit+(whole.startsWith('-')?-part:part));
};
const number=(x,line)=>typeof x==='bigint'?x:invalid(line);
function divide(x,y,line) {
  if (!y) invalid(line);
  const a=x<0n?-x:x,b=y<0n?-y:y;
  return bounded(((a+b/2n)/b)*((x<0n)!==(y<0n)?-1n:1n));
}
function string(x,line) {
  if (Array.isArray(x)) invalid(line);
  if (typeof x==='bigint') {
    const a=x<0n?-x:x;
    return (x<0n?'-':'')+String(a/unit)+('.'+String(a%unit).padStart(6,'0')).replace(/\.?0+$/,'');
  }
  return x===null?'None':x===true?'True':x===false?'False':x;
}
const truth=x=>Array.isArray(x)?!!x.length:!!x;
const text=(x,line,max=500)=>{
  if (typeof x!=='string' || !x.trim() || x.length>max) invalid(line);
  return x.trim();
};

function combine(op,a,b,line) {
  switch (op) {
    case '==':return a===b;
    case '!=':return a!==b;
    case 'in':case 'not in':
      if (!Array.isArray(b) && !(typeof b==='string' && typeof a==='string')) invalid(line);
      return b.includes(a)===(op==='in');
    case '>':case '<':case '>=':case '<=':
      if (typeof a!==typeof b || !['bigint','string'].includes(typeof a)) invalid(line);
      return op==='>'?a>b:op==='<'?a<b:op==='>='?a>=b:a<=b;
    case '+':
      if (typeof a==='string' && typeof b==='string') return a.length+b.length<=1000?a+b:limit();
      return bounded(number(a,line)+number(b,line));
    case '-':return bounded(number(a,line)-number(b,line));
    case '*':return divide(number(a,line)*number(b,line),unit,line);
    case '/':return divide(number(a,line)*unit,number(b,line),line);
    case '%':
      if (!b) invalid(line);
      return (number(a,line)%number(b,line)+b)%b;
    default:syntax(line);
  }
}

function tokenize(source,line) {
  const tokens=[];
  const pattern=/[a-zA-Z][\w]*(?:\.[a-zA-Z]\w*)*|_|[0-9]+(?:\.[0-9]+)?|==|!=|>=|<=|[\[\]()=<>+*/%,:\-]|"(?:[^"\\]|\\["'\\])*"|'(?:[^'\\]|\\["'\\])*'/y;
  for (let pos=0;pos<source.length;) {
    if (source[pos]==='#') break;
    if (source[pos]===' ') {pos++;continue;}
    pattern.lastIndex=pos;
    const token=pattern.exec(source)?.[0];
    if (!token) syntax(line);
    if (tokens.length>=160) limit();
    tokens.push(token);
    pos+=token.length;
  }
  return tokens;
}

const unquote=token=>token.slice(1,-1).replace(/\\(["'\\])/g,'$1');
const isString=t=>t?.startsWith('"') || t?.startsWith("'");
const levels=[['or'],['and'],['not'],['==','!=','>=','<=','>','<','in','not','is'],['+','-'],['*','/','%']];
function expression(tokens,line,names,condition) {
  let cursor=0,depth=0;
  const peek=()=>tokens[cursor];
  const take=()=>tokens[cursor++];
  function requireToken(expected) { if (take()!==expected) syntax(line); }
  function field(key) {
    if (customName.test(key) && key!=='custom_fields') return env=>env.doc.get(key) ?? null;
    if (!facts.has(key) && (condition || !context.has(key) && !writable.has(key))) syntax(line);
    return env=>env.doc.get(key);
  }
  function atom() {
    const token=take();
    if (!token) syntax(line);
    if (token==='[') {
      const values=[];
      while (peek()!==']') {
        if (values.length===32) limit();
        values.push(parse());
        if (peek()!==',') break;
        take();
      }
      requireToken(']');
      return env=>values.map(value=>{
        const item=value(env);
        return Array.isArray(item)?invalid(line):item;
      });
    }
    if (token==='(') {
      const inner=parse();
      requireToken(')');
      return inner;
    }
    if (token==='-' || token==='+') {
      const inner=parse(levels.length);
      return env=>number(inner(env),line)*(token==='-'?-1n:1n);
    }
    if (isString(token)) return ()=>unquote(token);
    if (/^\d/.test(token)) {
      if (!/^\d{1,18}(\.\d{1,6})?$/.test(token)) syntax(line);
      const value=decimal(token);
      return ()=>value;
    }
    if (literals.has(token)) return ()=>literals.get(token);
    if (token==='doc.get') {
      requireToken('(');
      if (!isString(peek())) syntax(line);
      const value=field(unquote(take()));
      requireToken(')');
      return value;
    }
    if (token.startsWith('doc.')) return field(token.slice(4));
    if (token==='frappe.session.user' && !condition) return env=>env.actor;
    if (token==='len' && peek()==='(' && tokens[cursor+1]==='doc.items' && tokens[cursor+2]===')') {
      cursor+=3;
      return field('line_count');
    }
    if (['str','len','abs','_'].includes(token)) {
      requireToken('(');
      const arg=parse();
      requireToken(')');
      return env=>{
        const x=arg(env);
        if (token==='str') return string(x,line);
        if (token==='_') return text(x,line);
        if (token==='abs') return number(x,line)<0n?-x:x;
        if (!Array.isArray(x) && typeof x!=='string') invalid(line);
        return BigInt(x.length)*unit;
      };
    }
    if (!names.has(token)) syntax(line);
    return env=>env.locals.has(token)?env.locals.get(token):invalid(line);
  }
  function parse(level=0) {
    if (level===0 || level===levels.length) {
      if (++depth>24) limit();
    }
    let result;
    if (level===levels.length) result=atom();
    else if (level===2 && peek()==='not') {
      take();
      const child=parse(level+1);
      result=env=>!truth(child(env));
    } else {
      result=parse(level+1);
      while (level!==2 && levels[level].includes(peek())) {
        const left=result;
        let op=take();
        if (op==='is') {
          const negated=peek()==='not';
          if (negated) take();
          requireToken('None');
          result=env=>(left(env)===null)!==negated;
        } else {
          if (op==='not') {requireToken('in');op='not in';}
          const right=parse(level+1);
          if (op==='and') result=env=>truth(left(env)) && truth(right(env));
          else if (op==='or') result=env=>truth(left(env)) || truth(right(env));
          else result=env=>combine(op,left(env),right(env),line);
        }
        if (level===3 && levels[level].includes(peek())) syntax(line);
      }
    }
    if (level===0 || level===levels.length) depth--;
    return result;
  }
  const compute=parse();
  if (cursor!==tokens.length) syntax(line);
  return compute;
}

function statement(tokens,line,names) {
  let [name,op]=tokens;
  if (['frappe.throw','frappe.msgprint','doc.add_comment','doc.set'].includes(name)) {
    if (op!=='(' || tokens.at(-1)!==')') syntax(line);
    let args=tokens.slice(2,-1);
    if (name==='doc.set') {
      if (!isString(args[0]) || args[1]!==',') syntax(line);
      return statement(['doc.'+unquote(args[0]),'=',...args.slice(2)],line,names);
    }
    if (name==='doc.add_comment' && isString(args[0]) && unquote(args[0])==='Comment' && args[1]===',')
      args=args.slice(2);
    const compute=expression(args,line,names);
    return env=>{
      const message=text(compute(env),line);
      if (name==='frappe.throw') fail('منع مسار الموافقة العملية. {message}',{message});
      if (env.messages.length>=8) limit();
      env.messages.push(message);
    };
  }
  if (op!=='=') syntax(line);
  const compute=expression(tokens.slice(2),line,names);
  if (name.startsWith('doc.')) {
    const key=name.slice(4);
    if (!writable.has(key)) syntax(line);
    return env=>{
      const value=compute(env);
      if (key==='priority' && !['Low','Medium','High','Urgent'].includes(value)) invalid(line);
      env.doc.set(key,text(value,line));
      env.updates[key]=env.doc.get(key);
    };
  }
  if (!localName(name) || names.has(name+'.idx')) syntax(line);
  names.add(name);
  return env=>env.locals.set(name,compute(env));
}

// Parse the whole program, including branches that will not run. The only
// iteration is through a root table or a child of the current row. A
// nested pass may never restart at the root or range over a sibling.
function compile(source,condition) {
  const lines=source.split('\n');
  if (lines.length>(condition?1:64)) limit();
  let count=0;
  const rows=lines.flatMap((row,i)=>{
    const line=i+1;
    const tokens=tokenize(row,line);
    if ((count+=tokens.length)>600) limit();
    return tokens.length?[{line,tokens,indent:row.length-row.trimStart().length}]:[];
  });
  if (!rows.length) syntax(1);
  const names=new Set();
  if (condition) return expression(rows[0].tokens,1,names,true);
  let cursor=0;
  function block(indent,depth,parent='') {
    if (depth>8) limit();
    const statements=[];
    while (cursor<rows.length && rows[cursor].indent>=indent) {
      const {tokens,line,indent:spaces}=rows[cursor];
      if (spaces!==indent) syntax(line);
      if (tokens[0]==='for') {
        const name=tokens[1];
        const prefix=(parent || 'doc')+'.';
        const collection=tokens[3]?.startsWith(prefix)?tokens[3].slice(prefix.length):'';
        const items=!parent && collection==='items';
        if (!localName(name) || names.has(name) || names.has(name+'.idx') || tokens.length!==5 ||
            tokens[2]!=='in' || (!items && !customName.test(collection)) || tokens[4]!==':') syntax(line);
        const child=rows[++cursor];
        if (!child || child.indent<=indent) syntax(line);
        // Accept only literal column identifiers, resolved from the
        // validated row. No property traversal or dynamic lookups.
        const columns=new Set(items?[...lineFields,'description']:['idx']);
        for (let i=cursor;i<rows.length && rows[i].indent>indent;i++) {
          for (const token of rows[i].tokens) {
            if (token.startsWith(name+'.') && customName.test(token.slice(name.length+1)))
              columns.add(token.slice(name.length+1));
          }
        }
        const fields=[...columns],keys=fields.map(key=>name+'.'+key);
        for (const key of keys) names.add(key);
        const run=block(child.indent,depth+1,name);
        for (const key of keys) names.delete(key);
        statements.push(env=>{
          const entries=(parent?env.locals.get(tokens[3]):env.doc.get(collection)) ?? [];
          if (!Array.isArray(entries)) invalid(line);
          if ((env.visits+=entries.length)>1000) limit();
          for (const item of entries) {
            keys.forEach((key,i)=>env.locals.set(key,item[fields[i]] ?? null));
            run(env);
          }
          for (const key of keys) env.locals.delete(key);
        });
        continue;
      }
      if (tokens[0]!=='if') {
        statements.push(statement(tokens,line,names));
        cursor++;
        continue;
      }
      const branches=[];
      do {
        const row=rows[cursor++],parts=row.tokens;
        const fallback=parts[0]==='else';
        if (parts.at(-1)!==':' || fallback && parts.length!==2) syntax(row.line);
        const check=fallback?()=>true:expression(parts.slice(1,-1),row.line,names);
        if (!rows[cursor] || rows[cursor].indent<=indent) syntax(row.line);
        branches.push({check,run:block(rows[cursor].indent,depth+1,parent)});
        if (fallback) break;
      } while (rows[cursor]?.indent===indent && ['elif','else'].includes(rows[cursor].tokens[0]));
      statements.push(env=>branches.find(b=>truth(b.check(env)))?.run(env));
    }
    return env=>{for (const execute of statements) execute(env);};
  }
  return block(0,0);
}

export function workflowSource(value,condition=false,python=false) {
  if (value===undefined || value==='') return '';
  if (typeof value!=='string') syntax(1);
  if (python) {
    if (value.length>(condition?1000:12000)) limit();
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) syntax(1);
    return value.replace(/\r\n?/g,'\n').trimEnd();
  }
  if (value.length>(condition?500:3000)) limit();
  if (/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/.test(value)) syntax(1);
  const source=value.replace(/\r\n?/g,'\n').trimEnd();
  if (source) compile(source,condition);
  return source;
}

// Aggregate only the effects matched by this policy. Never expose request
// bodies, ORM data, application objects or fields from other farms.
export function workflowDocument(effects,owner) {
  const sum=key=>effects.reduce((s,e)=>bounded(s+decimal(e[key] ?? 0)),0n);
  const distinct=values=>[...new Set(values.filter(Boolean))];
  const one=values=>values.length===1?values[0]:null;
  const same=key=>one([...new Set(effects.map(e=>e[key] ?? null))]);
  const itemCodes=distinct(effects.flatMap(e=>[e.item,...e.lines.map(l=>l.item)]));
  const locations=distinct(effects.flatMap(e=>e.locations));
  const qty=sum('qty'),rejected=sum('rejectedQty');
  const amount=effects.every(e=>e.amount!=null)?sum('amount'):null;
  const baseAmount=effects.every(e=>e.baseAmount!=null)?sum('baseAmount'):amount;
  const custom={};
  // Recursively copy only public custom columns, keeping idx local to
  // each parent. A child's own name, parent or permissions never escape.
  function customRows(values,depth) {
    if (depth>tableDepth) limit();
    return values.map((row,index)=>({idx:BigInt(index+1)*unit,...customRow(row,depth)}));
  }
  function customRow(row,depth=0) {
    const fields={};
    for (const [key,value] of Object.entries(row ?? {})) {
      if (!customName.test(key) && !(depth===0 && key==='description')) continue;
      if (Array.isArray(value) && key!=='description') fields[key]=customRows(value,depth+1);
      else if (typeof value==='number') fields[key]=decimal(value);
      else if (typeof value==='string' || typeof value==='boolean') fields[key]=value;
    }
    return fields;
  }
  for (const [key,value] of Object.entries(effects[0]?.customFields ?? {})) {
    if (!customName.test(key) || key==='custom_fields') continue;
    if (Array.isArray(value) && effects.every(e=>JSON.stringify(e.customFields?.[key])===JSON.stringify(value))) {
      custom[key]=customRows(value,1);
    } else if (typeof value!=='object' && effects.every(e=>e.customFields?.[key]===value))
      custom[key]=typeof value==='number'?decimal(value):value;
  }
  const kind=same('kind'),date=same('date');
  const items=[];
  for (const effect of effects) for (const [index,line] of effect.lines.entries()) {
    const rate=line.price ?? line.rate;
    items.push({
      ...customRow(effect.customFields?.items?.[index]),
      idx:BigInt(items.length+1)*unit,item_code:line.item ?? null,
      qty:decimal(line.qty ?? 0),rejected_qty:decimal(line.rejectedQty ?? 0),
      amount:line.amount==null?null:decimal(line.amount),base_amount:line.baseAmount==null?null:decimal(line.baseAmount),
      rate:rate==null || rate===''?null:decimal(rate),uom:line.unit || null,
      delivery_date:effect.kind==='stock-sales-order'?line.dueDate ?? effect.dueDate ?? null:null,
      schedule_date:effect.kind==='stock-purchase-order'?line.dueDate ?? effect.dueDate ?? null:null,
      warehouse:line.location || effect.source || null,s_warehouse:line.location || effect.source || null,
      t_warehouse:line.to || effect.target || null,
    });
  }
  return new Map(Object.entries({
    name:same('code'),doctype:doctypes.get(kind) ?? null,kind,operation:same('action'),owner,
    ...custom,currency:same('currency'),conversion_rate:same('fxRate')?decimal(same('fxRate')):null,
    payment_terms_template:same('termRef') || null,base_net_total:baseAmount,
    base_total_taxes_and_charges:effects.every(e=>e.baseTax!=null)?sum('baseTax'):null,
    base_grand_total:effects.every(e=>e.baseGrandTotal!=null)?sum('baseGrandTotal'):baseAmount,
    posting_date:date,transaction_date:date,purpose:same('purpose'),
    due_date:same('dueDate'),order:same('order'),receipt:same('receipt'),source_warehouse:same('source'),target_warehouse:same('target'),
    qty,total_qty:qty,accepted_qty:effects.every(e=>e.goodQty!=null)?sum('goodQty'):qty-rejected,
    rejected_qty:rejected,amount,net_total:amount,
    total_taxes_and_charges:effects.every(e=>e.tax!=null)?sum('tax'):null,
    grand_total:effects.every(e=>e.grandTotal!=null)?sum('grandTotal'):amount,party:same('party'),
    customer:['stock-sales-order','stock-delivery-note'].includes(kind)?same('party'):null,
    supplier:['stock-sales-order','stock-delivery-note'].includes(kind)?null:same('party'),
    item_code:one(itemCodes),warehouse:one(locations),item_codes:itemCodes,warehouses:locations,
    items,line_count:BigInt(items.length)*unit,
  }));
}

export function workflowCondition(source,doc,state) {
  doc.set('workflow_state',state);
  return truth(compile(source,true)({doc}));
}

// Keep the default interpreter independent of the optional Python runtime.
async function isolatedPython(input) {
  const {pythonWorkflow}=await import('./stock-workflow-python.mjs');
  return pythonWorkflow(input);
}

export async function checkPythonScripts(workflow) {
  const checks=[];
  const add=(source,mode='validate')=>{
    if (source && !checks.some(c=>c.source===source && c.mode===mode)) checks.push({source,mode});
  };
  add(workflow.validate);
  for (const t of workflow.transitions) {
    add(t.expression,'check-condition');
    add(t.script);
  }
  if (checks.length) await isolatedPython({mode:'validate-all',checks});
}

// Only send the whitelisted simulation fields, preserving scaled integers
// as exact JSON number literals. Neither the command nor ORM data is copied.
function pythonDocument(doc) {
  function convert(value) {
    if (typeof value==='bigint') return JSON.rawJSON(string(value));
    if (Array.isArray(value)) return value.map(convert);
    if (value && typeof value==='object') return fields(Object.entries(value));
    return value;
  }
  const fields=entries=>Object.fromEntries(entries.map(([key,value])=>[key,convert(value)]));
  const result=fields([...doc]);
  result.custom_fields=Object.fromEntries(Object.entries(result).filter(([key])=>customName.test(key)));
  return result;
}

// Python conditions can depend on time or randomness. Snapshot their answers
// once during submission and bind them to the exact policy and simulation.
// On every replay a different document or policy must go back for review.
export async function pythonConditions(rule,doc,eligible,checks,replay) {
  const {states,transitions}=rule.workflow;
  const input=pythonDocument(doc);
  const hash=createHash('sha256').update(JSON.stringify([rule.code,rule.version,rule.workflow,input,eligible])).digest('hex');
  if (replay) {
    const prior=checks.find(row=>row.hash===hash);
    if (!prior) fail('تغيّر المستند أو مسار الموافقة. اسحب الطلب وأعد تقديمه بعد المراجعة.');
    return prior.matched;
  }
  const results=new Map(),matched=[];
  for (const index of eligible) {
    const {expression,from}=transitions[index];
    const id=JSON.stringify([from,expression]);
    if (!results.has(id)) {
      const {result}=await isolatedPython({source:expression,mode:'condition',
        doc:{...input,workflow_state:states[from]},actor:input.owner});
      if (typeof result!=='boolean') invalid(1);
      results.set(id,result);
    }
    if (results.get(id)) matched.push(index);
  }
  checks.push({hash,matched});
  return matched;
}

function taskFields(doc,request,decision,state,previous,action) {
  doc.set('workflow_state',state).set('previous_state',previous).set('action',action).set('reason',decision.reason);
  doc.set('priority',request.workflowFields?.priority ?? 'Medium');
  doc.set('review_note',request.workflowFields?.review_note ?? '');
}

export async function runPythonTask(source,doc,request,decision,policy,state,previous='',action='submit') {
  taskFields(doc,request,decision,state,previous,action);
  const {updates,messages}=await isolatedPython({source,mode:'run',doc:pythonDocument(doc),actor:decision.actor});
  if (Object.keys(updates).length) request.workflowFields={...request.workflowFields,...updates};
  (decision.tasks ??=[]).push({policy,state,runtime:'python',updates,messages});
}

export function runWorkflowScript(source,doc,request,decision,policy,state,previous='',action='submit') {
  taskFields(doc,request,decision,state,previous,action);
  const env={actor:decision.actor,doc,locals:new Map(),updates:{},messages:[],visits:0};
  compile(source,false)(env);
  if (Object.keys(env.updates).length) request.workflowFields={...request.workflowFields,...env.updates};
  (decision.tasks ??=[]).push({policy,state,updates:env.updates,messages:env.messages});
}
