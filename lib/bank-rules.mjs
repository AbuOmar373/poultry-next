import {randomUUID} from 'node:crypto';
import {In} from 'typeorm';
import {date,monthEnd,fail} from './engine.mjs';
import {compileRule,ruleLimit,rulePreferences,validRule,validTargets} from '../public/bank-rules.js';

const invalid=()=>fail('راجع شروط قاعدة المطابقة والحسابات والمبالغ المحددة.');
const keys=(obj,names)=>obj && typeof obj==='object' && !Array.isArray(obj) &&
  Object.keys(obj).every(key=>names.includes(key));
const actions={
  save:['id','rule'],remove:['id'],move:['id','priority'],run:['month','from'],preferences:['preferences'],
};

function validate(rule,state) {
  if (!validRule(rule) || !validTargets(rule,state) ||
      !keys(rule,['name','description','checks','direction','min','max','kind','account','lines','partyRef']) ||
      !rule.checks.every(check=>keys(check,['check','value'])) ||
      rule.lines?.some(line=>!keys(line,['account','center','remark','debit','credit']))) invalid();
  return {...rule,name:rule.name.trim()};
}

// A rule never authorizes a clearance or posting. Save a manual run by
// transaction ID and settings revision. Reimporting a deleted row, changing
// priorities or adding rules cannot silently apply stale classifications.
export function bankRuleStore({db,scope,audit,ledger,feedStatus}) {
  const masters=db.manager.getRepository('masters');
  const key=(mode,code='settings')=>({...scope(mode),kind:'bankRules',code});
  const write=(mode,code,data)=>masters.upsert({...key(mode,code),payload:JSON.stringify(data)},
    ['tenant_id','mode','kind','code']);
  async function status(mode,rows) {
    const saved=await masters.findOneBy(key(mode));
    if (!saved) return {};
    const rules=JSON.parse(saved.payload);
    if (rows?.length && !rules.preferences.automatic) {
      const months=[...new Set(rows.map(r=>r.date.slice(0,7)))];
      const stored=await masters.findBy(key(mode,In(months)));
      const visible=new Set(rows.map(r=>r.id));
      rules.evaluated=stored.map(v=>JSON.parse(v.payload)).filter(run=>run.version===rules.version)
        .flatMap(run=>run.ids.filter(id=>visible.has(id)));
    }
    return {rules};
  }
  async function save(mode,body,actor,language) {
    const {action,version,id}=body ?? {};
    if (typeof action!=='string' || !Object.hasOwn(actions,action) || !Number.isSafeInteger(version) || version<0 ||
        !keys(body,['action','version',...actions[action]])) invalid();
    const config=(await status(mode)).rules ?? {version:0,items:[],preferences:rulePreferences};
    if (version!==config.version) return null;
    const {items}=config;
    const index=items.findIndex(r=>r.id===id);
    if (index<0 && (id!==undefined || ['move','remove'].includes(action))) invalid();
    let name=items[index]?.name;
    if (action==='preferences') {
      const p=body.preferences;
      if (!keys(p,Object.keys(rulePreferences)) || !Number.isInteger(p.transferDays) || p.transferDays<0 || p.transferDays>5 ||
          ['automatic','partyMatching','fuzzy'].some(k=>typeof p[k]!=='boolean') || p.fuzzy && !p.partyMatching) invalid();
      config.preferences=p;
    } else if (action==='run') {
      if (!items.length) invalid();
      const to=monthEnd(body.month),from=date(body.from);
      if (from>to || Date.parse(to)-Date.parse(from)>366*86400000) invalid();
      const state=await ledger(mode,language);
      const {rows}=await feedStatus(mode,body.month,state.fx?.accounts,state.baseCurrency,from);
      const tests=items.filter(rule=>validTargets(rule,state)).map(rule=>compileRule(rule,state));
      const matches=new Map();
      let count=0;
      for (const row of rows) {
        const month=row.date.slice(0,7);
        if (!matches.has(month)) matches.set(month,[]);
        if (row.date<from || row.date<=state.closedThrough || !tests.some(check=>check(row))) continue;
        matches.get(month).push(row.id);
        count++;
      }
      if (!config.preferences.automatic)
        for (const [month,ids] of matches) await write(mode,month,{version,ids});
      await audit(mode,'bankRules',actor,[action,from,to,count].join(' · '));
      return {version,count};
    } else if (action==='remove') items.splice(index,1);
    else if (action==='move') {
      if (!Number.isInteger(body.priority) || body.priority<1 || body.priority>items.length) invalid();
      items.splice(body.priority-1,0,...items.splice(index,1));
    } else {
      const rule=validate(body.rule,await ledger(mode,language));
      if (items.some(item=>item.id!==id && item.name.toLowerCase()===rule.name.toLowerCase()) ||
          index<0 && items.length>=ruleLimit) invalid();
      name=rule.name;
      const item={...rule,id:id ?? randomUUID()};
      if (index<0) items.push(item);
      else items[index]=item;
    }
    config.version++;
    await write(mode,'settings',config);
    await audit(mode,'bankRules',actor,[action,name,body.priority].filter(Boolean).join(' · '));
    return {version:config.version,count:items.length};
  }
  return {status,save};
}
