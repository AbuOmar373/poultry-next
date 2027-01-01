import { moneyScale } from '../../../../public/base-currency.js';
import { splitEntry } from '../../../../public/center-allocation.js';
import { matchesSearch } from '../../../../public/search-text.js';
import { enabledCenter } from '../../../../public/center-options.js';

const company = state => state.professional?.find(r=>r.kind==='company')?.name || state.name;

function hierarchy(rows) {
  const nodes=new Map(rows.map(r=>[r.ref,r]));
  const children=new Map(), parents=new Map();
  for (const row of rows) {
    // Before the target's first month the original reference stands alone.
    const parent=nodes.has(row.mergedInto)?row.mergedInto:row.parentCenter || '';
    parents.set(row.ref,parent);
    if (!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(row);
  }
  return {children,parents,nodes};
}

export function centerScope(state, center) {
  const {children}=hierarchy(state.setup.filter(row=>row.type==='cost_center'));
  const scope = new Set([center]);
  for (const ref of scope) for (const child of children.get(ref) ?? []) scope.add(child.ref);
  return scope;
}

function totalByCenter({periodRows,state},children,parents) {
  const amounts=new Map([['',[0,0]]]);
  const ordered=[...(children.get('') ?? [])];
  for (const row of ordered) {
    amounts.set(row.ref,[0,0]);
    for (const child of children.get(row.ref) ?? []) ordered.push(child);
  }
  for (const entry of periodRows(state.journal).filter(row=>!row.periodClosing).flatMap(splitEntry)) {
    const total=amounts.get(entry.center);
    if (!entry.center || !total) continue;
    for (const line of entry.lines) {
      const group=state.accounts[line.account][1];
      if (group==='income') total[0]+=line.credit-line.debit;
      if (group==='expense') total[1]+=line.debit-line.credit;
    }
  }
  for (const row of ordered.reverse()) {
    const parent=amounts.get(parents.get(row.ref)), [income,expense]=amounts.get(row.ref);
    parent[0]+=income;
    parent[1]+=expense;
  }
  return ref=>{
    const [income,expense]=amounts.get(ref);
    return [income,expense,income-expense];
  };
}

function filters({tr,E,params,link,btn},list) {
  const sort=params.get('ccOrder');
  const option=(key,label)=>'<option value="'+key+'"'+(sort===key?' selected':'')+'>'+E(label)+'</option>';
  return '<form id="acc-cc-filters" class="cc-filters">'+
    (list?'<input type="hidden" name="ccView" value="list">':'')+
    '<input type="search" aria-label="'+E(tr('بحث'))+'" name="ccSearch" maxlength="160" placeholder="'+
    E(tr('ابحث بالاسم أو الرقم أو المرجع'))+'" value="'+E(params.get('ccSearch') || '')+'">'+
    '<select name="ccOrder" aria-label="'+E(tr('الترتيب'))+'">'+option('',tr('الترتيب الافتراضي'))+
    option('asc',tr('الاسم تصاعديًا'))+option('desc',tr('الاسم تنازليًا'))+option('number',tr('رقم مركز التكلفة'))+'</select>'+
    '<label class="checkbox-row"><input type="checkbox" name="ccAll" value="1"'+(params.has('ccAll')?' checked':'')+'>'+
    E(tr('إظهار المراكز المعطّلة'))+'</label><button type="submit" class="btn small">'+E(tr('تطبيق'))+'</button>'+
    link('cost-centers',tr('مسح الفلاتر'),list?{ccView:'list'}:{},'btn small ghost')+
    (list?'':btn(tr('توسيع الكل'),'acc-cc-expand','','small ghost')+btn(tr('طي الكل'),'acc-cc-fold','','small ghost'))+'</form>';
}

function shortcuts({tr,link},row) {
  const center=row?.ref;
  const jump=(view,label,params)=>link(view,label,params,'btn small ghost');
  return '<div class="actions cc-shortcuts">'+
    (row?jump('general-ledger',tr('دفتر الأستاذ العام'),{center})+
      jump('profit-and-loss',tr('الأرباح والخسائر'),{center}):jump('chart-of-accounts',tr('الشجرة المحاسبية')))+
    jump('budgets',tr('الميزانيات'),center?{bdTerm:center}:{})+
    (row?.isGroup?'':jump('budget',tr('توزيع مركز التكلفة'),{section:'cost-center-allocation',...(center && {ccSource:center})}))+
    (row?'':jump('budget',tr('التوزيع الشهري'),{section:'monthly-distribution'}))+
    jump('budget',tr('انحراف الميزانية'),{section:'budget-variance',...(center && {bvAgainst:'center',bvTargets:JSON.stringify([center])})})+
    '</div>';
}

function detail(ctx,row,tree,amounts,heads) {
  const {tr,btn,E,M,isOwner,link}=ctx;
  const {nodes,children}=tree;
  const ref=row.ref, sub=children.get(ref) ?? [];
  const action=(title,id,style='small')=>btn(title,'acc-cc-'+id,ref,style);
  if (row.mergedInto) return '<section class="cc-focus"><div class="cc-title">'+E(row.name)+
    ' · '+E(tr('الدمج في'))+' '+E(row.mergedInto)+'</div>'+shortcuts(ctx,row)+'</section>';
  const centerScopeForSelection=centerScope(ctx.state,ref);
  const canMerge=[...nodes.values()].some(r=>enabledCenter(r) && !!r.isGroup===!!row.isGroup &&
    !centerScopeForSelection.has(r.ref));
  const parent=nodes.get(row.parentCenter);
  const sources=sub.filter(r=>r.mergedInto);
  const actions=(enabledCenter(row) && row.isGroup?btn(tr('إضافة مركز فرعي'),'acc-setup-cost_center',ref,'primary small','plus'):'')+
    action(tr('تعديل'),'edit')+action(tr('نسخ'),'copy')+
    (!sub.length?action(row.isGroup?tr('تحويل إلى مركز ترحيل'):tr('تحويل إلى مجموعة'),'convert'):'')+
    action(row.disabled?tr('تفعيل'):tr('تعطيل'),'toggle')+
    (isOwner && canMerge?action(tr('دمج'),'merge'):'')+
    action(tr('مشاركة'),'share','small ghost')+
    (isOwner && !sub.length?action(tr('حذف'),'delete','small danger'):'');
  return '<section class="cc-focus"><div class="cc-title"><strong>'+E(row.name)+'</strong>'+
    '<bdi>'+E(row.ref)+'</bdi><span>'+E(row.date)+'</span>'+
    (parent?link('cost-centers',parent.name,{ccRef:parent.ref,...(parent.disabled && {ccAll:'1'})}):'')+'</div>'+
    '<div class="cc-results">'+heads.map((label,i)=>'<div><small>'+E(label)+'</small><bdi>'+M(amounts(ref)[i])+'</bdi></div>').join('')+'</div>'+
    (sources.length?'<p class="caption">'+E(tr('المراكز المدمجة'))+' · '+sources.map(r=>btn(r.name,'detail',r.ref,'small ghost')).join('')+'</p>':'')+
    '<div class="actions">'+actions+'</div>'+shortcuts(ctx,row)+'</section>';
}

export function costCenterChart(ctx,rows,exporting) {
  const {state,tr,E,M,btn,link,csv,panel,table,params=new URLSearchParams()}=ctx;
  const tree=hierarchy(rows), {children,parents,nodes}=tree;
  const heads=[tr('الإيرادات'),tr('المصروفات'),tr('صافي النتيجة')];
  const amounts=totalByCenter(ctx,children,parents);
  const list=params.get('ccView')==='list', order=params.get('ccOrder'), search=params.get('ccSearch');
  const compare=(a,b)=>((order==='number'?a.centerNumber || a.ref:a.name)
    .localeCompare(order==='number'?b.centerNumber || b.ref:b.name,'ar',{numeric:true}))*(order==='desc'?-1:1);
  const sort=items=>order?items.sort(compare):items;
  const current=rows.filter(r=>!r.mergedInto || !nodes.has(r.mergedInto));
  const matches=sort(current.filter(r=>(!r.disabled || params.has('ccAll')) &&
    matchesSearch(search,r.name,r.centerNumber,r.ref)));
  const visible=new Set(matches.map(r=>r.ref));
  if (!list) for (const ref of visible) if (parents.get(ref)) visible.add(parents.get(ref));
  const selected=visible.has(params.get('ccRef'))?nodes.get(params.get('ccRef')):undefined;
  if (exporting) return csv(ctx.view,
    [tr('المرجع'),tr('تاريخ الحركة'),tr('الاسم'),tr('رقم مركز التكلفة'),tr('النوع'),tr('المجموعة الرئيسية'),tr('الحالة'),...heads],
    matches.map(r=>[r.ref,r.date,r.name,r.centerNumber || '',r.isGroup?tr('مجموعة'):tr('مركز تكلفة'),
      r.parentCenter ?? '',r.disabled?tr('معطّل'):tr('نشط'),...amounts(r.ref).map(v=>v/moneyScale(state))]));
  const filtersFor=patch=>({...Object.fromEntries(params),...patch});
  const label=row=>link('cost-centers',row.name,filtersFor({ccRef:row.ref}),'cc-name')+
    (row.centerNumber?'<bdi class="cc-number">'+E(row.centerNumber)+'</bdi>':'')+
    (row.disabled?ctx.pill(tr('معطّل'),'closed'):'');
  const record=selected?detail(ctx,selected,tree,amounts,heads):'';
  function line(row) {
    return '<span class="cc-line'+(row===selected?' selected':'')+'"><span>'+label(row)+'</span>'+
      '<bdi>'+M(amounts(row.ref)[2])+'</bdi></span>';
  }
  function branch(ref) {
    return sort((children.get(ref) || []).filter(row=>visible.has(row.ref))).map(row=>{
      if (!row.isGroup) return '<div class="cc-leaf">'+line(row)+'</div>';
      return '<details class="cc-branch" open><summary>'+line(row)+'</summary><div class="cc-indent">'+
        branch(row.ref)+'</div></details>';
    }).join('');
  }
  const name=company(state);
  const body=list && matches.length?table([tr('الاسم'),tr('المرجع'),tr('النوع'),tr('المجموعة الرئيسية'),...heads],
    matches.map(r=>['<div class="cc-title">'+label(r)+'</div>',E(r.ref),E(r.isGroup?tr('مجموعة'):tr('مركز تكلفة')),
      E(nodes.get(r.parentCenter)?.name || name),...amounts(r.ref).map(M)]),{mobileLabels:true}):
    list?'':'<div class="cc-tree"><div class="cc-root">'+link('settings',name,{section:'company'})+
    '<span>'+E(heads[2])+' &nbsp; <bdi>'+M(amounts('')[2])+'</bdi></span></div>'+branch('')+'</div>';
  const actions=btn(tr('إضافة مركز تكلفة'),'acc-setup-cost_center','','primary','plus')+
    link('cost-centers',list?tr('عرض الشجرة'):tr('عرض القائمة'),filtersFor({ccView:list?'tree':'list'}),'btn small')+
    btn(tr('استيراد'),'acc-cc-import','','small')+(current.length?btn(tr('تصدير'),'acc-cc-export','','small','download'):'');
  return '<div class="cc-desk">'+panel(tr('دليل مراكز التكلفة')+' · '+matches.length,
    tr('تعرض المجموعة مجموع مراكزها الفرعية لهذا الشهر. تُسجّل الحركات على المراكز الفرعية فقط.'),
    shortcuts(ctx)+filters(ctx,list)+record+body+(matches.length?'':ctx.empty(rows.length?tr('لا توجد نتائج'):tr('مراكز التكلفة'),
      rows.length?tr('مسح الفلاتر'):tr('إضافة مركز تكلفة'))),actions)+'</div>';
}
