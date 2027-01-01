import { matchesSearch } from '../../../../public/search-text.js';
import { moneyScale } from '../../../../public/base-currency.js';
import { accountGroups,accountLabel } from './account-scope.js';
import { openCategory } from './category-editor.js';
import { shareDocument } from './share-document.js';
import { openChartForm } from './chart-dialog.js';
import { categoryImport, categoryImportPayload, categoryExport } from './category-transfer.js';

const kind='account-category';
const edit='acc-pconfig-account-category';
const categories=state=>(state.professional ?? []).filter(row=>row.kind===kind && !row.deleted);
const find=(state,code)=>categories(state).find(row=>row.code===code || row.aliases?.includes(code));
const status=(tr,row)=>row.disabled?tr('معطّل'):tr('نشط');
const title=(tr,group)=>accountGroups(tr)[group] || tr('جميع الأنواع');
const badge=({pill,tr},row)=>pill(status(tr,row),row.disabled?'closed':'open');
const route=({link},label,params={},css='btn small')=>link('settings',label,{...params,section:kind},css);
const links=(state,row)=>(state.setup ?? []).filter(t=>t.type==='statement_template' &&
  t.categories?.some(code=>code===row.code || row.aliases?.includes(code)));

export function categoryList({state,params,tr}) {
  const group=params.get('acGroup'), term=params.get('acSearch'), id=params.get('acId');
  const order=params.get('acOrder'), filter=params.get('acStatus');
  const accounts=new Map(state.chartOfAccounts.map(a=>[a.code,accountLabel(a)]));
  return categories(state).filter(row=>{
    if (group && (row.group || 'any')!==group) return false;
    if (filter && filter!==(row.disabled?'disabled':'active') && filter!==(row.accounts.length?'assigned':'empty')) return false;
    return matchesSearch(id,row.code,row.aliases) && matchesSearch(term,row.name,row.description,row.code,
      title(tr,row.group),row.previousNames,row.accounts.map(code=>accounts.get(code)));
  }).sort((a,b)=>{
    const byName=a.name.localeCompare(b.name,'ar',{numeric:true});
    if (order==='asc' || order==='desc') return order==='asc'?byName:-byName;
    if (order==='group') return title(tr,a.group).localeCompare(title(tr,b.group),'ar') || byName;
    return (b.createdAt ?? '').localeCompare(a.createdAt ?? '')*(order==='oldest'?-1:1) || byName;
  });
}

function filters(ctx) {
  const {E,tr,params}=ctx;
  const input=(key,label)=>'<label>'+E(label)+'<input name="'+key+'" type="search" maxlength="160" value="'+
    E(params.get(key) || '')+'"></label>';
  const select=(key,label,options)=>'<label>'+E(label)+'<select name="'+key+'">'+
    options.map(([value,text])=>'<option value="'+value+'"'+(params.get(key)===value?' selected':'')+'>'+E(text)+'</option>').join('')+
    '</select></label>';
  return '<form class="ac-filters" id="acc-ac-filters">'+input('acId',tr('الرمز'))+input('acSearch',tr('اسم التصنيف أو الحساب'))+
    select('acGroup',tr('النوع الجذري'),[['',tr('الكل')],...Object.entries(accountGroups(tr)),['any',tr('جميع الأنواع')]])+
    select('acStatus',tr('الحالة'),[['',tr('الكل')],['active',tr('نشط')],['disabled',tr('معطّل')],
      ['assigned',tr('مرتبط بحسابات')],['empty',tr('دون حسابات')]])+
    select('acOrder',tr('الترتيب'),[['',tr('الأحدث أولًا')],['oldest',tr('الأقدم أولًا')],['asc',tr('الاسم تصاعديًا')],
      ['desc',tr('الاسم تنازليًا')],['group',tr('النوع الجذري')]])+
    '<div class="actions"><button class="btn small" type="submit">'+E(tr('تطبيق'))+'</button>'+
    route(ctx,tr('مسح الفلاتر'),{},'btn small ghost')+'</div></form>';
}

const sum=(rows,key)=>rows.reduce((total,row)=>total+(row[key] || 0),0);
function balances(state) {
  const trial=new Map(state.trial.map(a=>[a.account,a]));
  return new Map(state.chartOfAccounts.map(a=>[a.code,{...a,debit:trial.get(a.code)?.debit || 0,credit:trial.get(a.code)?.credit || 0}]));
}
function roots({panel,tr,btn,link,E,state,table}) {
  const rows=Object.entries(accountGroups(tr)).map(([group,label])=>{
    const all=state.chartOfAccounts.filter(row=>row.group===group);
    const parents=all.filter(row=>row.isGroup).length;
    return [E(label),parents,all.length-parents,'<div class="actions">'+
      btn(tr('إضافة تصنيف'),edit,'group:'+group,'small','plus')+
      btn(tr('إضافة حساب'),'acc-account',group,'small','plus')+'</div>'];
  });
  return '<div class="ac-roots">'+panel(tr('دليل الحسابات'),'',table([tr('النوع الجذري'),tr('المجموعات'),
    tr('الحسابات'),tr('الإجراءات')],rows,{mobileLabels:true}),
    link('chart-of-accounts',tr('الشجرة المحاسبية'),{},'btn small'))+'</div>';
}

function directory(ctx) {
  const {state,tr,E,M,panel,table,btn,params,link,isOwner}=ctx;
  const rows=categoryList(ctx), accounts=balances(state);
  const size=20, pages=Math.ceil(rows.length/size);
  const page=Math.min(Number(params.get('acPage')) || 1,pages || 1);
  const current=Object.fromEntries(params);
  const actions=btn(tr('إضافة تصنيف'),edit,'','primary small','plus')+
    (isOwner?btn(tr('استيراد التصنيفات'),'acc-ac-import','','small','upload'):'')+
    (rows.length?btn(tr('تصدير'),'acc-ac-export','','small','download')+btn(tr('طباعة'),'acc-ac-print','','small','print'):'');
  const content=table([tr('اسم التصنيف'),tr('النوع الجذري'),tr('الحسابات المرتبطة'),tr('الرصيد'),tr('الحالة'),tr('الإجراءات')],
    rows.slice((page-1)*size,page*size).map(row=>{
      const scope={...current,acCode:row.code};
      const values=row.accounts.map(code=>accounts.get(code)).filter(Boolean);
      return ['<div class="ac-label">'+route(ctx,row.name,scope,'ac-select')+'<small><bdi>'+E(row.code)+'</bdi></small></div>',
        E(title(tr,row.group)),route(ctx,String(values.length),scope,'ac-count'),
        row.disabled?'—':M(sum(values,'debit')-sum(values,'credit')),badge(ctx,row),
        '<div class="actions">'+btn(tr('تعديل'),edit,row.code,'small','edit')+
          (!row.disabled && values.length?link('general-ledger',tr('دفتر الأستاذ العام'),{category:row.code},'btn small ghost'):'')+'</div>'];
    }),{mobileLabels:true,empty:categories(state).length?tr('لا توجد نتائج'):tr('أضف تصنيفًا من نوع الحساب المطلوب.'),hint:''});
  const next=(label,n)=>route(ctx,label,{...current,acPage:String(n)});
  const pager=pages>1?'<div class="actions ac-pages">'+(page>1?next(tr('السابق'),page-1):'')+
    '<bdi>'+page+' / '+pages+'</bdi>'+(page<pages?next(tr('التالي'),page+1):'')+'</div>':'';
  return panel(tr('تصنيف الحساب')+' · '+rows.length,tr('صافي رصيد الحسابات المرتبطة يساوي المدين ناقص الدائن.'),
    filters(ctx)+content+pager,actions)+roots(ctx);
}

function mergeTargets(state,row) {
  const types=new Set(state.chartOfAccounts.filter(a=>row.accounts.includes(a.code)).map(a=>a.group));
  return categories(state).filter(other=>!other.disabled && other.code!==row.code &&
    (!other.group || ((!row.group || row.group===other.group) && [...types].every(t=>t===other.group))) &&
    new Set([...other.accounts,...row.accounts]).size<=500);
}

function detail(ctx,row) {
  const {state,E,M,table,panel,btn,tr,isOwner,link,params}=ctx;
  const code=row.code, accounts=balances(state), linked=row.accounts.map(key=>accounts.get(key)).filter(Boolean);
  const commands=(label,id,css='small')=>btn(label,'acc-ac-'+id,code,css);
  const back=new URLSearchParams(params);
  back.delete('acCode');
  const templates=links(state,row);
  const actions=route(ctx,tr('رجوع'),Object.fromEntries(back),'btn small ghost')+btn(tr('تعديل'),edit,code,'small primary','edit')+
    commands(tr('نسخ'),'copy')+commands(row.disabled?tr('تفعيل'):tr('تعطيل'),'toggle')+
    commands(tr('مشاركة'),'share')+commands(tr('طباعة'),'print')+
    (isOwner && mergeTargets(state,row).length?commands(tr('دمج'),'merge'):'')+
    (isOwner && !linked.length && !templates.length?commands(tr('حذف'),'delete','small danger'):'');
  const summary='<div class="ac-info">'+badge(ctx,row)+'<bdi>'+E(code)+'</bdi>'+
    (row.description?'<p>'+E(row.description)+'</p>':'')+'</div>'+
    (templates.length?'<div class="ac-related">'+E(tr('قوالب القوائم المالية'))+templates.map(t=>
      link('custom-financial-statement',t.name,{template:t.ref},'btn small')).join('')+'</div>':'');
  const ledger=row.disabled?{}:{category:code};
  const headings=[tr('الحساب'),tr('النوع الجذري'),tr('مدين'),tr('دائن'),tr('الرصيد'),tr('الإجراءات')];
  const debit=sum(linked,'debit'),credit=sum(linked,'credit');
  const body=table(headings,linked.map(a=>[
    link('general-ledger',accountLabel(a),{...ledger,account:a.code}),E(title(tr,a.group)),
    M(a.debit),M(a.credit),M(a.debit-a.credit),btn(tr('تعديل الحساب'),'acc-ac-account',a.code,'small','edit'),
  ]),{mobileLabels:true,empty:tr('دون حسابات'),hint:'',total:[E(tr('الإجمالي')),'',M(debit),M(credit),M(debit-credit),'']});
  const tools=(!row.disabled?commands(tr('إضافة حساب'),'new'):'')+
    (!row.disabled && linked.length?link('general-ledger',tr('دفتر الأستاذ العام'),ledger,'btn small'):'')+
    link('chart-of-accounts',tr('الشجرة المحاسبية'),{},'btn small')+(linked.length?commands(tr('تصدير'),'accounts'):'');
  return panel(row.name,title(tr,row.group),summary,actions)+panel(tr('الحسابات المرتبطة')+' · '+linked.length,
    tr('صافي رصيد الحسابات المرتبطة يساوي المدين ناقص الدائن.'),body,tools);
}

export function categoryDirectory(ctx) {
  const row=find(ctx.state,ctx.params.get('acCode'));
  return '<div class="ac-directory">'+(row?detail(ctx,row):directory(ctx))+'</div>';
}

export function open(ctx,id,code) {
  const {tr,E,formHTML,dialog,url,state,isOwner,sf,csv}=ctx;
  if (id==='acc-ac-import' && isOwner) return categoryImport(ctx);
  if (id==='acc-ac-export') return categoryExport(ctx,categoryList(ctx));
  if (id==='acc-ac-print') return window.print();
  if (id==='acc-ac-account') return openChartForm(ctx,'acc-coa-edit',code);
  const row=find(state,code);
  if (!row) return;
  if (id==='acc-ac-new' && !row.disabled) {
    openChartForm(ctx,'acc-account',row.group || 'asset');
    document.getElementById('acc-account').elements.category.value=code;
    return;
  }
  if (id==='acc-ac-copy') return openCategory(ctx,edit,undefined,row.group,row);
  if (id==='acc-ac-share') return shareDocument(ctx,row.name,new URL(url('settings',{section:kind,acCode:row.code}),location.href).href);
  if (id==='acc-ac-accounts') {
    const byId=balances(state),scale=moneyScale(state);
    return csv('category-'+code,[tr('تصنيف الحساب'),tr('رقم الحساب'),tr('اسم الحساب'),tr('النوع الجذري'),tr('مدين'),tr('دائن'),tr('الرصيد')],
      row.accounts.map(key=>byId.get(key)).filter(Boolean).map(a=>[row.name,a.number ?? a.code,a.name,title(tr,a.group),
        a.debit/scale,a.credit/scale,(a.debit-a.credit)/scale]));
  }
  const merge=id==='acc-ac-merge',remove=id==='acc-ac-delete';
  if (merge || remove ? !isOwner : id!=='acc-ac-toggle') return;
  const heading=remove?tr('حذف التصنيف'):merge?tr('دمج التصنيفات'):row.disabled?tr('تفعيل'):tr('تعطيل');
  const hint=remove?tr('هل تريد حذف هذا التصنيف غير المستخدم؟'):merge?
    tr('ستنتقل الحسابات ومراجع القوالب إلى التصنيف المختار وسيُحذف التصنيف الحالي.'):
    row.disabled?tr('سيعود التصنيف إلى خيارات الحسابات.'):tr('سيُخفى التصنيف من خيارات الحسابات مع الاحتفاظ بروابطه.');
  const targets=merge?mergeTargets(state,row):[];
  const fields=merge?[sf('target',tr('التصنيف المستهدف'),targets.map(t=>[t.code,t.name]),'',true)]:[];
  dialog(heading,row.name,formHTML(id,fields,'<p>'+E(hint)+'</p>',
    'data-code="'+E(code)+'" data-version="'+row.version+'" data-disabled="'+(!row.disabled)+'"'));
  const form=document.getElementById(id);
  if (merge) for (const option of form.elements.target.options)
    option.dataset.version=targets.find(t=>t.code===option.value)?.version ?? '';
  const button=form.querySelector('[type=submit]');
  button.textContent=heading;
  if (remove || merge) button.className='btn danger';
}

export function payload(form,raw) {
  if (form.id==='acc-ac-import') return categoryImportPayload(form);
  const {code,version,disabled}=form.dataset;
  const values=form.id==='acc-ac-delete'?{action:'delete'}:form.id==='acc-ac-merge'?
    {action:'merge',target:raw.target,targetVersion:Number(form.elements.target.selectedOptions[0].dataset.version)}:
    {action:'toggle',disabled:disabled==='true'};
  return ['accounting/professional',{kind,code,version:Number(version),values}];
}
