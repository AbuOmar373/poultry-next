import { dimensionDefinitions, dimensionEntries, dimensionKey } from '../../../../public/accounting-dimensions.js';
import { dimensionFieldname, dimensionSources } from '../../../../public/dimension-sources.js';
import { matchesSearch } from '../../../../public/search-text.js';
import { moneyScale } from '../../../../public/base-currency.js';
import { dimensionSourceLabel, openDimension } from './dimension-editor.js';
import { shareDocument } from './share-document.js';

const section='accounting-dimension';
const editor='acc-pconfig-custom-dimension';
const kind='custom-dimension';
const source=row=>row.documentType || 'Custom';
const fieldname=row=>row.fieldname || dimensionFieldname(row.name) || row.code;
const status=(tr,disabled)=>disabled?tr('معطّل'):tr('نشط');
const selected=(ctx,code)=>dimensionDefinitions(ctx.state).find(row=>row.code===code);
const directoryLink=(ctx,label,filters,css='btn small')=>ctx.link('settings',label,{section,...filters},css);

function mandatory(tr,row) {
  if (row.required) return tr('إلزامي لكل المستندات');
  const scopes=[];
  if (row.mandatoryForBS) scopes.push(tr('المركز المالي'));
  if (row.mandatoryForPL) scopes.push(tr('الأرباح والخسائر'));
  return scopes.join(' · ') || tr('اختياري');
}

export function dimensionList({state,params,tr}) {
  const term=params.get('adSearch'), type=params.get('adType'), order=params.get('adOrder');
  const result=dimensionDefinitions(state).filter(row=>
    (!type || source(row)===type) &&
    (!params.has('adStatus') || params.get('adStatus')===(row.disabled?'disabled':'active')) &&
    (!term || matchesSearch(term,row.code,row.name,fieldname(row),dimensionSourceLabel(tr,source(row))) ||
      row.options.some(o=>matchesSearch(term,o.code,o.name))));
  if (order==='asc' || order==='desc') result.sort((a,b)=>a.name.localeCompare(b.name,'ar',{numeric:true})*(order==='desc'?-1:1));
  else result.sort((a,b)=>(a.createdAt || '').localeCompare(b.createdAt || '')*(order==='newest'?-1:1));
  return result;
}

function filters(ctx) {
  const {tr,E,params}=ctx;
  const select=(key,label,options)=>'<label>'+E(label)+'<select name="'+key+'">'+options.map(([value,text])=>
    '<option value="'+E(value)+'"'+(params.get(key)===value?' selected':'')+'>'+E(text)+'</option>').join('')+'</select></label>';
  return '<form id="acc-ad-filters" class="ad-filters"><label>'+E(tr('بحث'))+
    '<input type="search" name="adSearch" maxlength="160" placeholder="'+E(tr('الرمز أو الاسم أو القيمة'))+
    '" value="'+E(params.get('adSearch') || '')+'"></label>'+
    select('adType',tr('نوع المستند المرجعي'),[['',tr('الكل')],...dimensionSources.map(key=>[key,dimensionSourceLabel(tr,key)])])+
    select('adStatus',tr('الحالة'),[['',tr('الكل')],['active',tr('نشط')],['disabled',tr('معطّل')]])+
    select('adOrder',tr('الترتيب'),[['',tr('الترتيب الافتراضي')],['newest',tr('الأحدث أولًا')],['asc',tr('الاسم تصاعديًا')],['desc',tr('الاسم تنازليًا')]])+
    '<div class="actions"><button class="btn small" type="submit">'+E(tr('تطبيق'))+'</button>'+
    directoryLink(ctx,tr('مسح الفلاتر'),{},'btn small ghost')+'</div></form>';
}

const fieldTitles=tr=>[tr('اسم البُعد'),tr('نوع المستند المرجعي'),tr('القيمة الافتراضية'),tr('الإلزام'),tr('الحساب المقابل'),tr('الحالة')];
const defaultLabel=row=>row.options.find(o=>o.code===row.defaultRef)?.name || row.defaultRef || '—';

export function dimensionDirectory(ctx) {
  const {tr,E,params,btn,table,panel,pill}=ctx;
  const rows=dimensionList(ctx);
  const active=selected(ctx,params.get('adCode'));
  const actions=btn(tr('إضافة بُعد محاسبي'),editor,'','primary','plus')+
    (rows.length?btn(tr('تصدير'),'acc-ad-export','','small','download'):'');
  const content=table(fieldTitles(tr),rows.map(row=>[
    '<div class="ad-label'+(row===active?' is-active':'')+'">'+
      directoryLink(ctx,row.name,{...Object.fromEntries(params),adCode:row.code},'ad-select')+
      '<small><bdi>'+E(row.code)+'</bdi></small></div>',
    E(dimensionSourceLabel(tr,source(row))),E(defaultLabel(row)),E(mandatory(tr,row)),
    row.autoBalance?E(row.offsettingAccount):'—',pill(status(tr,row.disabled),row.disabled?'closed':'open'),
  ]),{mobileLabels:true,empty:dimensionDefinitions(ctx.state).length?tr('لا توجد نتائج'):tr('لم تُضف أبعادًا محاسبية بعد.'),
    hint:dimensionDefinitions(ctx.state).length?'':tr('أضف بُعدًا من دليل موجود أو عرّف قيمًا مخصصة.')});
  return '<div class="ad-directory">'+panel(tr('الأبعاد المحاسبية المخصصة')+' · '+rows.length,
    tr('صنّف القيود والفواتير والمصروفات وسندات القبض والصرف حسب المشروع أو الفرع أو أي بُعد تضيفه.'),
    filters(ctx)+content,actions)+(active?detail(ctx,active):'')+'</div>';
}

// Count a voucher once for each value it touched even when its lines are non-contiguous.
export function dimensionUsage(ctx,row) {
  const usage=new Map(row.options.map(o=>[o.code,{refs:new Set(),debit:0,credit:0}]));
  for (const entry of ctx.periodRows(ctx.state.journal).flatMap(dimensionEntries)) {
    const item=usage.get(entry.dimensions?.[row.code]);
    if (!item) continue;
    item.refs.add(entry.ref);
    for (const line of entry.lines) {
      item.debit+=line.debit || 0;
      item.credit+=line.credit || 0;
    }
  }
  return usage;
}

function sourceLink(ctx,row) {
  const {tr,link,E,withPeriod}=ctx;
  const type=source(row), label=tr('عرض السجل المرجعي');
  if (type==='Branch') return link('settings',label,{section:'company',coTab:'branches'},'btn small');
  if (type==='Cost Item') return link('cost-items',label,{},'btn small');
  const path={Item:'/items','Item Group':'/item-groups',Barn:'/assets',Warehouse:'/stock/warehouse',UOM:'/units',
    Brand:'/stock/brand',Manufacturer:'/stock/manufacturer'}[type];
  return path?'<a class="btn small" href="'+E(withPeriod(path))+'">'+E(label)+'</a>':'';
}

function detail(ctx,row) {
  const {tr,btn,link,table,panel,pill,E,M,isOwner,state,params}=ctx;
  const code=row.code, usage=dimensionUsage(ctx,row);
  const action=(name,key,css='small')=>btn(name,'acc-ad-'+key,code,css);
  const actions=btn(tr('تعديل'),editor,code,'small','edit')+sourceLink(ctx,row)+
    (source(row)==='Custom'?action(tr('نسخ'),'copy'):'')+
    action(row.disabled?tr('تفعيل'):tr('تعطيل'),'toggle')+
    action(tr('مشاركة'),'share')+action(tr('طباعة'),'print')+action(tr('تصدير القيم'),'values')+
    (isOwner?action(tr('حذف'),'delete','small danger'):'');
  const props=[[tr('اسم الحقل'),fieldname(row)],[tr('القيمة الافتراضية'),defaultLabel(row)],[tr('الإلزام'),mandatory(tr,row)],
    [tr('الحساب المقابل'),row.autoBalance?row.offsettingAccount:'—']];
  const facts='<div class="ad-facts">'+props.map(([key,value])=>'<div><small>'+E(key)+'</small><bdi>'+E(value)+'</bdi></div>').join('')+'</div>';
  const cols=[tr('رمز القيمة'),tr('اسم القيمة'),tr('قيود الشهر'),tr('مدين'),tr('دائن'),tr('الحالة'),tr('تقارير')];
  const values=table(cols,row.options.map(o=>{
    const sums=usage.get(o.code), off=row.disabled || o.disabled;
    const scope={[dimensionKey(code)]:o.code};
    const from=ctx.month;
    return [E(o.code),E(o.name)+(o.code===row.defaultRef?' '+pill(tr('افتراضي'),'open'):''),
      link('general-ledger',String(sums.refs.size),{...scope,from}),M(sums.debit),M(sums.credit),pill(status(tr,off),off?'closed':'open'),
      '<div class="ad-links">'+link('general-ledger',tr('دفتر الأستاذ العام'),scope)+
      link('trial-balance',tr('ميزان المراجعة'),scope)+link('profit-and-loss',tr('الأرباح والخسائر'),scope)+
      link('balance-sheet',tr('المركز المالي'),scope)+link('budget',tr('انحراف الميزانية'),
        {section:'budget-variance',bvAgainst:dimensionKey(code),bvTargets:JSON.stringify([o.code])})+'</div>'];
  }),{mobileLabels:true,empty:tr('لا توجد قيم نشطة في هذا الدليل.'),hint:''});
  const back=new URLSearchParams(params);
  back.delete('adCode');
  const company=state.professional.find(c=>c.kind==='company')?.name || state.name;
  return '<div class="ad-detail">'+panel(row.name+' · '+code,
    [company,dimensionSourceLabel(tr,source(row)),status(tr,row.disabled)].join(' · '),facts+values+
    directoryLink(ctx,tr('رجوع'),Object.fromEntries(back),'btn small ghost'),actions)+'</div>';
}

export function open(ctx,id,code) {
  const {tr,csv,formHTML,dialog,E,isOwner,url}=ctx;
  if (id==='acc-ad-export') return csv('accounting-dimensions',[tr('الرمز'),tr('اسم الحقل'),...fieldTitles(tr)],
    dimensionList(ctx).map(row=>[row.code,fieldname(row),row.name,dimensionSourceLabel(tr,source(row)),
      row.defaultRef,mandatory(tr,row),row.offsettingAccount || '',status(tr,row.disabled)]));
  const row=selected(ctx,code);
  if (!row) return;
  if (id==='acc-ad-values') {
    const usage=dimensionUsage(ctx,row), scale=moneyScale(ctx.state);
    return csv('dimension-'+code,[tr('الرمز'),tr('الاسم'),tr('القيمة الافتراضية'),tr('الحالة'),tr('قيود الشهر'),tr('مدين'),tr('دائن')],
      row.options.map(o=>{
        const sums=usage.get(o.code);
        return [o.code,o.name,row.defaultRef===o.code?tr('نعم'):tr('لا'),status(tr,row.disabled || o.disabled),
          sums.refs.size,sums.debit/scale,sums.credit/scale];
      }));
  }
  if (id==='acc-ad-copy' && source(row)==='Custom') return openDimension(ctx,editor,undefined,row);
  if (id==='acc-ad-share') return shareDocument(ctx,row.name,new URL(url('settings',{section,adCode:code}),location.href).href);
  if (id==='acc-ad-print') {
    const report=document.querySelector('.ad-directory');
    report.classList.add('ad-print');
    try { window.print(); } finally {report.classList.remove('ad-print');}
    return;
  }
  const remove=id==='acc-ad-delete';
  if (remove ? !isOwner : id!=='acc-ad-toggle') return;
  const title=remove?tr('حذف البُعد المحاسبي'):row.disabled?tr('تفعيل'):tr('تعطيل');
  const message=remove?tr('يمكن حذف البُعد غير المستخدم فقط. هل تريد حذفه؟'):
    row.disabled?tr('سيعود البُعد إلى نماذج الإدخال.'):tr('يبقى البُعد في التقارير السابقة ويُخفى من المستندات الجديدة.');
  dialog(title,row.name,formHTML(id,[],'<p>'+E(message)+'</p>',
    'data-code="'+E(code)+'" data-version="'+row.version+'" data-disabled="'+(!row.disabled)+'"'));
  const submit=document.getElementById(id).querySelector('[type=submit]');
  submit.textContent=title;
  if (remove) submit.className='btn danger';
}

export function payload(form) {
  const {code,version,disabled}=form.dataset;
  const values=form.id==='acc-ad-delete'?{action:'delete'}:{action:'toggle',disabled:disabled==='true'};
  return ['accounting/professional',{kind,code,version:Number(version),values}];
}
