import { accountChildren, accountGroups } from './account-scope.js';
import { accountTypeLabels } from './account-types.js';

export function treeOptions() {
  return { expanded:new Set(), selected:'', query:'', sort:'', disabled:false, display:'tree' };
}

export function showNode(options,state,code) {
  const byCode = new Map(state.chartOfAccounts.map(row=>[row.code,row]));
  options.selected = code;
  options.query = '';
  let row = byCode.get(code.startsWith('fx:') ? 'FX1' : code);
  const visited = new Set();
  while (row && !visited.has(row.code)) {
    visited.add(row.code);
    if (row.disabled) options.disabled = true;
    const parent = row.parent || row.group;
    options.expanded.add(parent);
    row = byCode.get(parent);
  }
  if (code.startsWith('fx:')) options.expanded.add('FX1');
}

const normalized = value => value.normalize('NFKC').toLowerCase().replace(/[\u064B-\u065F\u0640]/g,'')
  .replace(/[أإآ]/g,'ا').replace(/[٠-٩]/g,ch=>String(ch.charCodeAt(0)-1632));

export function chartModel({state,tr,coa = treeOptions()}) {
  const labels = accountTypeLabels(tr);
  const categories = new Map();
  for (const c of state.professional ?? []) {
    if (c.kind==='account-category' && !c.disabled) for (const code of c.accounts) categories.set(code,c.name);
  }
  const roots = Object.entries(accountGroups(tr)).map(([group,name],i)=>({
    group,name,code:group,number:String(i+1),root:true,isGroup:true,
  }));
  // FX1 is the posting account. Its wallets are a breakdown, not additional assets.
  const wallets = (state.fx?.accounts ?? []).map(wallet=>({
    code:'fx:'+wallet.ref,number:wallet.ref,name:wallet.fxName,group:'asset',parent:'FX1',wallet,
  }));
  const children = accountChildren([...state.chartOfAccounts,...wallets]);
  const collator = new Intl.Collator(globalThis.document?.documentElement.lang || 'ar',{numeric:true});
  const sort = (a,b)=>coa.sort ? collator.compare(a.name,b.name)*(coa.sort==='desc'?-1:1)
    : collator.compare(a.number ?? a.code,b.number ?? b.code);
  for (const siblings of children.values()) siblings.sort(sort);
  const query = normalized(coa.query.trim());
  const stack = roots.sort(sort).reverse().map(row=>({row}));
  const rows = [];
  // Pre-order keeps all descendants together even if groups are renumbered.
  while (stack.length) {
    const {row,parent} = stack.pop();
    const kids = children.get(row.code) ?? [];
    const number = row.number ?? row.code;
    const type = labels[row.accountType] || (row.isGroup ? tr('مجموعة') :
      row.wallet ? tr('حساب العملة') : row.cash ? tr('حساب نقدي') : row.manual ? tr('حساب فرعي') : tr('ترحيل تلقائي'));
    const category = categories.get(row.code) || '';
    const disabled = !!(row.disabled || parent?.disabled);
    const frozen = !!(row.frozen || parent?.frozen);
    const branch = !!(row.isGroup || kids.length);
    const balance = row.isGroup ? 0 : row.wallet ? row.wallet.book : state.balances[row.code] ?? 0;
    const matches = !query || normalized([row.name,number,row.code,type,category,row.wallet?.currency].join(' ')).includes(query);
    const node = {row,parent,number,type,category,disabled,frozen,branch,balance,
      depth:parent ? parent.depth+1 : 0, hasChildren:kids.length>0, matches,
      visible:matches && (coa.disabled || !disabled), open:coa.expanded.has(row.code)};
    rows.push(node);
    for (let i=kids.length-1;i>=0;i--) stack.push({row:kids[i],parent:node});
  }
  // Hidden accounts still contribute to both the trial balance and their parent.
  for (let i=rows.length-1;i>=0;i--) {
    const node = rows[i];
    if (!node.parent) continue;
    if (!node.row.wallet) node.parent.balance += node.balance;
    if (query && node.visible && coa.display==='tree') {
      node.parent.visible = true;
      node.parent.open = true;
    }
  }
  for (const node of rows) {
    if (coa.display==='tree') {
      if (node.parent && (!node.parent.visible || !node.parent.open)) node.visible = false;
    } else if (node.row.root) node.visible = false;
  }
  if (coa.display==='list' || coa.display==='report') rows.sort((a,b)=>sort(a.row,b.row));
  return {rows,showBalances:!state.professional?.some(r=>r.kind==='policy' && r.showBalances===false)};
}
