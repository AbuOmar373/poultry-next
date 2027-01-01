import { baseCurrency, moneyScale } from '../../../../public/base-currency.js';
import { fiscalPeriodAt } from '../../../../public/budget-period.js';
import { fiscalStart, fiscalMonthEnd } from '../../../../public/fiscal-year.js';
import { accountGroups } from './account-scope.js';
import { chartModel } from './chart-model.js';

const company = state => state.professional?.find(r=>r.kind==='company')?.name || state.name;
const currency = (state,row) => row.wallet?.currency ?? baseCurrency(state);

function exportChart({state,tr,view,coa,csv}, {rows,showBalances}) {
  const groups = accountGroups(tr);
  const amounts = showBalances ? [tr('الرصيد'),tr('القيمة الدفترية'),tr('العملة الأساسية')] : [];
  return csv(view,[tr('رقم الحساب'),tr('اسم الحساب'),tr('التصنيف'),tr('المجموعة الرئيسية'),tr('نوع الحساب'),
    tr('تصنيف الحساب'),tr('الحالة'),tr('العملة'),...amounts],
    rows.filter(n=>!n.row.root && n.matches && (!n.disabled || coa.disabled)).map(n=>{
      const {row,number,parent,type,category,balance} = n;
      const value = balance / moneyScale(state);
      return [number,row.name,groups[row.group],parent?.number,type,category,
        n.disabled ? tr('معطّل') : n.frozen ? tr('مجمّد') : tr('نشط'),currency(state,row),
        ...(showBalances ? [row.wallet ? row.wallet.units/1000 : value,value,baseCurrency(state)] : [])];
    }));
}

function balanceText({state,tr,E,M,F},{row,balance}) {
  const fx = row.wallet;
  const original = fx ? '<bdi dir="ltr">'+E(F(fx.units/1000,fx.precision)+' '+fx.currency)+'</bdi> / ' : '';
  return '<span class="coa-balance">'+original+'<bdi dir="ltr">'+M(Math.abs(balance))+' '+E(baseCurrency(state))+
    '</bdi> <small>'+E(balance>0 ? tr('مدين') : balance<0 ? tr('دائن') : '')+'</small></span>';
}

function rowTools(ctx,node) {
  const {btn,link,state,tr,month} = ctx;
  const glTo=[ctx.today?.() || '2099-12-31',fiscalMonthEnd(month)].sort()[0];
  const year=fiscalPeriodAt(state,glTo);
  const first=fiscalStart(year);
  const period=first.endsWith('-01') ? {from:year.from} : {glFrom:first<state.start?state.start:first,glTo};
  const {row,hasChildren,disabled} = node;
  const {code,isGroup,root,wallet} = row;
  const parts = [];
  if (wallet) return link('currency-ledger',tr('دفتر العملات'),{fxAccount:wallet.ref},'btn small')+
    link('general-ledger',tr('دفتر الأستاذ العام'),{account:'FX1',fxAccount:wallet.ref,...period},'btn small')+
    btn(tr('عرض التفاصيل'),'detail',wallet.ref,'small')+btn(tr('سعر الصرف'),'acc-fx-rate',wallet.currency,'small');
  if (isGroup && !disabled) parts.push(btn(tr('إضافة حساب فرعي'),'acc-account',root ? code : 'parent:'+code,'small primary','plus'));
  if (code==='FX1') parts.push(btn(tr('فتح حساب عملة أجنبية'),'acc-fx-account','','small','plus'));
  parts.push(link('general-ledger',tr('عرض القيود'),{account:code,...period},'btn small'));
  if (!root) {
    const category=state.professional?.find(r=>r.kind==='account-category' && !r.disabled && r.accounts.includes(code));
    if (category) parts.push(link('settings',category.name,{section:'account-category',acCode:category.code},'btn small'));
    parts.push(btn(tr('تعديل'),'acc-coa-edit',code,'small','edit'),
      btn(tr('نقل إلى مجموعة'),'acc-coa-move',code,'small'),
      btn(tr('تحديث اسم الحساب ورقمه'),'acc-coa-rename',code,'small'));
    if (!row.builtIn && !hasChildren) {
      const used = !isGroup && state.journal.some(j=>j.lines.some(line=>line.account===code));
      if (!used && (isGroup || !row.accountType))
        parts.push(btn(isGroup ? tr('تحويل إلى حساب فرعي') : tr('تحويل إلى مجموعة'),'acc-coa-convert',code,'small'));
      if (!used) parts.push(btn(tr('حذف'),'acc-coa-delete',code,'small bad'));
    }
  }
  return parts.join('');
}

function renderNode(ctx,n,showBalances) {
  const {E,tr,I,coa} = ctx;
  const {row,branch,open,number,depth,visible} = n;
  const selected = coa.selected===row.code;
  const tree = coa.display==='tree', code = E(row.code);
  const badge = (label,style='')=>'<span class="coa-tag '+style+'">'+E(label)+'</span>';
  const arrow = tree && branch ? '<button type="button" class="coa-toggle" data-action="acc-coa-toggle" data-value="'+code+
    '" aria-label="'+E((open?tr('طي'):tr('توسيع'))+' · '+row.name)+'" aria-expanded="'+open+'">'+I('arrow')+'</button>' : '';
  const detail = tree ? '' : '<small class="coa-type">'+E(n.type)+
    (coa.display==='report' ? ' · '+E(n.parent?.row.name || '')+(n.category?' · '+E(n.category):'') : '')+'</small>';
  const title = [n.type,n.category,row.taxRate ? row.taxRate+'%' : '',row.number && row.number!==row.code ? row.code : '']
    .filter(Boolean).join(' · ');
  const wallet = row.wallet ? badge(row.wallet.currency,'currency') : '';
  return '<div class="coa-node'+(selected?' is-selected':'')+(row.root?' coa-root':'')+'" data-coa-code="'+code+
    '" style="--depth:'+Math.min(depth,8)+'"'+(visible?'':' hidden')+
    (tree?' role="treeitem" aria-level="'+(depth+1)+'" aria-selected="'+selected+'"'+(branch?' aria-expanded="'+open+'"':''):'')+'>'+
    '<div class="coa-row">'+arrow+
    '<button type="button" class="coa-name" title="'+E(title)+'" data-action="acc-coa-select" data-value="'+code+'" aria-pressed="'+selected+'">'+
    (arrow?'':I(branch?'tree':row.cash||row.wallet?'wallet':'journal'))+
    '<span dir="auto">'+E(row.name)+'</span>'+badge(number,'coa-number')+wallet+
    (n.frozen ? badge(tr('مجمّد'),'frozen') : '')+(n.disabled ? badge(tr('معطّل'),'off') : '')+detail+'</button>'+
    (showBalances ? balanceText(ctx,n) : '')+'</div>'+
    (selected ? '<div class="coa-tools actions">'+rowTools(ctx,n)+'</div>' : '')+'</div>';
}

export function chartContent(ctx,model=chartModel(ctx)) {
  const {coa,tr,E,link,state} = ctx;
  const {rows,showBalances} = model;
  const items = rows.filter(n=>n.visible);
  if (!items.length) return '<p class="coa-empty" role="status">'+E(tr('لا توجد حسابات مطابقة'))+'</p>';
  const render = n=>renderNode(ctx,n,showBalances);
  if (coa.display==='board') return '<div class="coa-board">'+Object.entries(accountGroups(tr)).map(([group,label])=>{
    const groupRows = items.filter(n=>n.row.group===group);
    return groupRows.length ? '<section><h3>'+E(label)+'</h3>'+groupRows.map(render).join('')+'</section>' : '';
  }).join('')+'</div>';
  const tree = coa.display==='tree';
  const heading = tree ? '<div class="coa-company">'+ctx.I('tree')+
    link('settings',company(state),{section:'company'})+'</div>' : '';
  return heading+'<div class="coa-rows '+(tree?'coa-tree':'coa-flat')+'"'+
    (tree?' role="tree" aria-label="'+E(tr('الشجرة المحاسبية'))+'"':'')+'>'+rows.map(render).join('')+'</div>';
}

function chartActions(ctx) {
  const {btn,tr,E,link,coa,I} = ctx;
  const menu = (label,items)=>'<details data-dash-menu class="coa-menu"><summary class="btn small">'+E(label)+
    I('arrow')+'</summary><div>'+items.join('')+'</div></details>';
  const jump = (view,label,filters={})=>link(view,label,filters,'btn small');
  const viewMenu = menu(tr('عرض'),[
    btn(tr('عرض التقرير'),'acc-coa-report','','small'),btn(tr('عرض البطاقات'),'acc-coa-board','','small'),
    jump('dashboard',tr('لوحة القيادة')),jump('cost-centers',tr('دليل مراكز التكلفة')),
    jump('opening-invoice-tool',tr('أداة إنشاء فاتورة افتتاحية')),
    jump('trial-balance',tr('ميزان المراجعة')),jump('general-ledger',tr('دفتر الأستاذ العام')),
    jump('balance-sheet',tr('المركز المالي')),jump('profit-and-loss',tr('الأرباح والخسائر')),
    jump('gross-net-profit',tr('مجمل الربح وصافي النتيجة')),jump('cash-flow',tr('التدفق النقدي')),jump('payables',tr('الذمم الدائنة')),jump('receivables',tr('الذمم المدينة')),
  ]);
  const more = menu(tr('الخيارات'),[
    btn(tr('تصدير التقرير'),'acc-export','','small','download'),btn(tr('طباعة'),'acc-print','','small'),
    btn(tr('إعادة بناء الشجرة'),'acc-coa-rebuild','','small','tree'),jump('chart-import',tr('استيراد دليل الحسابات')),
    btn(tr('فتح حساب عملة أجنبية'),'acc-fx-account','','small','plus'),
    jump('settings',tr('الشركة'),{section:'company'}),jump('settings',tr('تصنيف الحساب'),{section:'account-category'}),
    jump('settings',tr('إعدادات الحسابات')),
  ]);
  return btn(tr('إضافة حساب'),'acc-account','','primary small','plus')+
    btn(coa.display==='tree'?tr('عرض القائمة'):tr('عرض الشجرة'),'acc-coa-list','','small',coa.display==='tree'?'list':'tree')+
    viewMenu+btn(tr('تحديث'),'acc-coa-refresh','','small','refresh')+more;
}

export function chartOfAccounts(ctx,exporting=false) {
  const {state,tr,E,coa,header,monthName,month,I,btn} = ctx;
  const model = chartModel(ctx);
  if (exporting) return exportChart(ctx,model);
  const options = [['',tr('الترتيب الافتراضي')],['asc',tr('الاسم تصاعديًا')],['desc',tr('الاسم تنازليًا')]];
  const title = tr('الشجرة المحاسبية');
  const subtitle = [company(state),monthName(month),baseCurrency(state)].join(' · ');
  const controls = '<div class="coa-controls"><label class="coa-search">'+I('search')+
    '<input type="search" id="coa-search" maxlength="160" value="'+E(coa.query)+'" placeholder="'+E(tr('ابحث باسم الحساب أو رقمه'))+
    '" aria-label="'+E(tr('البحث في الشجرة'))+'"></label>'+
    '<label class="checkbox-row"><input type="checkbox" id="coa-disabled"'+(coa.disabled?' checked':'')+'> '+
    E(tr('إظهار الحسابات المعطّلة'))+'</label>'+
    '<select class="select-top" id="coa-sort" aria-label="'+E(tr('ترتيب الحسابات'))+'">'+
    options.map(([key,text])=>'<option value="'+key+'"'+(key===coa.sort?' selected':'')+'>'+E(text)+'</option>').join('')+'</select>'+
    (coa.display==='tree'?'<div class="actions">'+btn(tr('توسيع الكل'),'acc-coa-expand','','small')+
      btn(tr('طي الكل'),'acc-coa-collapse','','small')+'</div>':'')+'</div>';
  return header(title,subtitle,chartActions(ctx))+
    '<section class="panel">'+controls+'<div class="coa-content">'+chartContent(ctx,model)+'</div></section>';
}
