import { stockControls } from './shared.js';
import { moneyScale } from '../../../public/base-currency.js';

export function createReposting(ui) {
  const {model,format:{E,F,Q,M},fields,widgets,i18n:{tr},permissions:{finance}}=ui;
  const {sf,tf,df,newRef,formHTML,noteField}=fields;
  const {header,btn,panel,list,table,itemName,locName,pill}=widgets;
  const {rows,asOf,attrs,chooseItems,locations,matches,filters}=stockControls(ui);
  const button=(key,title,id='',style='small',icon='')=>btn(title,'stock-repost-'+key,id,style,icon);
  const policy=()=>rows('reposting-settings')[0];
  const closeTitle=()=>tr('قيد إقفال المخزون');
  const postTitle=()=>tr('إعادة ترحيل تقييم الصنف');
  const settingsTitle=()=>tr('إعدادات إعادة الترحيل');
  const help=closing=>closing ? tr('يثبّت الإقفال أرصدة جميع المستودعات ويمنع تعديل الحركات حتى تاريخه. يمكن إلغاء آخر إقفال مع ذكر السبب.')
    : tr('يعيد النظام احتساب الدفتر من المستندات الأصلية ويحفظ نتيجة الفترة دون تكرار القيود.');
  const flags=()=>[
    ['requireItem',tr('اشتراط تحديد صنف'),false],
    ['skipUnchanged',tr('استبعاد الأرصدة التي لم تتغير'),true],
    ['requireReconciled',tr('اشتراط مطابقة المخزون مع الأستاذ العام'),false],
  ];
  const latest=()=>rows('closing').filter(r=>!r.cancelled).sort((a,b)=>b.date.localeCompare(a.date))[0];
  const canCancel=row=>row.kind==='stock-closing' && row===latest() && !(row.date<=model.state.closedThrough);
  const lastButton=row=>canCancel(row) ? button('cancel',tr('إلغاء'),row.code,'small danger') : '';
  function render(view,params) {
    if (!finance()) return '';
    const settings=view==='stock-reposting-settings', closing=view==='stock-closing-entry';
    const title=settings?settingsTitle():closing?closeTitle():postTitle();
    const actions=settings ? button('settings',tr('تعديل'),'','primary')+ui.stock.link('repost-item-valuation',postTitle())
      :button(closing?'close':'run',closing?tr('إقفال جديد'):tr('إعادة الترحيل'),'','primary','plus')+
        (closing?ui.stock.link('stock-balance',tr('رصيد المخزون')):ui.stock.link('stock-reposting-settings',settingsTitle()));
    const head=header(title,model.state.name+' · '+model.state.baseCurrency,actions);
    if (settings) return head+panel(title,help(false),list(flags().map(([key,label,fallback])=>
      [label,policy()?.[key] ?? fallback ? tr('نعم'):tr('لا')])));
    const results=rows(closing?'closing':'repost').filter(r=>matches(params,r.code,r.item,r.location,r.note,r.reason))
      .sort((a,b)=>b.date.localeCompare(a.date));
    return head+filters(params)+panel(title+' · '+F(results.length),help(closing),
      table([tr('المرجع'),tr('من تاريخ'),tr('إلى تاريخ'),tr('الصنف'),tr('المستودع'),tr('عدد الحركات'),tr('القيمة'),tr('الحالة'),tr('الإجراءات')],
        results.map(r=>[button(closing?'closing':'snapshot',r.code,r.code,'small ghost'),E(r.from),E(r.date),
          E(r.item?itemName(r.item):tr('الكل')),E(r.location?locName(r.location):tr('الكل')),F(r.count),M(r.value),
          pill(r.cancelled?tr('ملغاة'):tr('معتمدة'),r.cancelled?'neutral':'closed'),lastButton(r)||'—']),
        {empty:tr('لا توجد نتائج'),hint:help(closing)}));
  }
  function details(row,exporting=false) {
    const heads=[tr('الصنف'),tr('المستودع'),tr('الوحدة'),tr('الرصيد الافتتاحي'),tr('الوارد'),tr('الصادر'),tr('الرصيد'),tr('القيمة')];
    if (exporting) return widgets.csv(row.code,heads,row.lines.map(l=>[l.item,l.location,l.unit,l.opening/1000,
      l.incoming/1000,l.outgoing/1000,l.qty/1000,l.value/moneyScale(model.state)]));
    const summary=[[tr('المرجع'),E(row.code)],[tr('الفترة'),E(row.from+' – '+row.date)],
      [tr('عدد الحركات'),F(row.count)],[tr('القيمة'),M(row.value)]];
    if (row.note) summary.push([tr('ملاحظة'),E(row.note)]);
    if (row.cancelled) summary.push([tr('سبب الإلغاء'),E(row.reason)]);
    const title=row.kind==='stock-closing'?closeTitle():postTitle();
    const entries=table(heads,row.lines.map(l=>[ui.stock.link('stock-ledger',itemName(l.item),
      {item:l.item,location:l.location,from:row.from,to:row.date},'stock-text'),E(locName(l.location)),
      E(l.unit),Q(l.opening),Q(l.incoming),Q(l.outgoing),Q(l.qty),M(l.value)]));
    const diff=table([tr('الحساب'),tr('قيمة المخزون'),tr('الأستاذ العام'),tr('الفرق')],
      row.differences.map(r=>[E(r.account+' · '+(model.state.accounts[r.account]?.[0] ?? '')),M(r.value),M(r.ledger),M(r.difference)]));
    fields.dialog(title,row.code,`<article class="stock-paper"><h2>${E(title)}</h2>${list(summary)}${entries}
      <h3>${E(tr('مطابقة حسابات المخزون لجميع المستودعات'))}</h3>${diff}</article>`+
      btn(tr('طباعة'),'stock-print','','small','print')+button(row.kind==='stock-closing'?'export-close':'export-run',
        tr('تصدير CSV'),row.code)+lastButton(row));
  }
  function dialog(name,id) {
    if (!finance()) return;
    if (name==='stock-repost-settings') {
      const current=policy();
      const controls=flags().map(([key,title,fallback])=>({...sf(key,title,[['yes',tr('نعم')],['no',tr('لا')]],
        (current?.[key] ?? fallback)?'yes':'no'),full:true}));
      return fields.dialog(settingsTitle(),help(false),formHTML(name,controls,'',attrs(current)));
    }
    if (['stock-repost-close','stock-repost-run'].includes(name)) {
      const closing=name==='stock-repost-close';
      const controls=[{...tf('code',tr('المرجع'),newRef(closing?'CLOSE':'REPOST')),maxLength:50},
        df('date',tr('إلى تاريخ'),asOf())];
      if (!closing) controls.push(df('from',tr('من تاريخ'),'',false),
        {...sf('item',tr('الصنف'),chooseItems(),'',!!policy()?.requireItem),emptyLabel:tr('الكل')},
        {...sf('location',tr('المستودع'),locations(),'',false),emptyLabel:tr('الكل')});
      controls.push(noteField());
      return fields.dialog(closing?closeTitle():postTitle(),help(closing),formHTML(name,controls,'',attrs()));
    }
    const row=rows(name==='stock-repost-snapshot'?'repost':'closing').find(r=>r.code===id);
    if (!row) return;
    if (name==='stock-repost-cancel') {
      if (canCancel(row)) fields.dialog(tr('إلغاء'),id,formHTML(name,[{...tf('reason',tr('سبب الإلغاء')),maxLength:500}], '',attrs(row)));
      return;
    }
    return details(row);
  }
  function action(name,id) {
    if (!finance()) return;
    if (name.startsWith('stock-repost-export-')) {
      const row=rows(name.endsWith('close')?'closing':'repost').find(r=>r.code===id);
      if (row) return details(row,true);
      return;
    }
    return ui.dialogs.openDialog(name,id);
  }
  function submit(form,raw) {
    if (!finance()) return;
    const version=Number(form.dataset.version);
    if (form.id==='stock-repost-settings') return ui.stock.save({kind:'stock-reposting-settings',code:'settings',version,
      values:Object.fromEntries(flags().map(([key])=>[key,raw[key]==='yes']))});
    if (form.id==='stock-repost-cancel') return ui.stock.save({kind:'stock-closing',code:form.dataset.original,
      version,values:{action:'cancel',reason:raw.reason}});
    const {code,...values}=raw;
    return ui.stock.save({kind:form.id==='stock-repost-run'?'stock-repost':'stock-closing',code,version,values:{...values,action:'submit'}});
  }
  return {render,action,dialog,submit};
}
