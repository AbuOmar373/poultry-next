import { stockReport } from '../../../public/stock-reports.js';
import { batchStatus, stockTrace } from '../../../public/stock-trace.js';
import { matchesSearch } from '../../../public/search-text.js';
import { moneyScale, currencyPrecision } from '../../../public/base-currency.js';
import { stockControls } from './shared.js';

const colours = ['#286347','#ca9c50','#749a7a','#63899a','#99684d','#82954d','#bf897e'];

function valueChart(ui,financial) {
  const {model,format:{F,E,M},i18n:{tr}} = ui;
  const state = model.state;
  const groups = new Map();
  const names = new Map(state.itemGroups.map(g=>[g.code,g.name]));
  for (const row of state.inventory) {
    const id = row.itemGroup || row.group;
    groups.set(id,(groups.get(id) || 0)+(financial ? row.value : Number(row.qty>0)));
  }
  const ranked = [...groups].filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1]);
  if (!ranked.length) return ui.widgets.empty(tr('لا توجد حركات في الفترة'),tr('ابدأ برصيد افتتاحي أو استلام مشتريات.'));
  const total = ranked.reduce((n,[,v])=>n+v,0);
  let offset=0;
  const circles = ranked.map(([,value],i)=>{
    const size = value/total*100;
    const circle = `<circle cx="60" cy="60" r="49" pathLength="100" fill="none" stroke="${colours[i%colours.length]}"
      stroke-width="15" stroke-dasharray="${size} 100" stroke-dashoffset="-${offset}" />`;
    offset += size;
    return circle;
  }).join('');
  const legend = ranked.map(([id,value],i)=>`<div><i style="background:${colours[i%colours.length]}"></i>
    ${ui.stock.link('stock-balance',names.get(id) ?? model.GROUP[id] ?? id,{group:id},'stock-text')}
    <b>${financial?M(value):F(value)}</b><small>${F(value/total*100,1)}%</small></div>`).join('');
  return `<div class="stock-chart"><div><svg viewBox="0 0 120 120" aria-hidden="true">${circles}</svg>
    <strong>${F(ranked.length)}<small>${E(tr('مجموعات الأصناف'))}</small></strong></div><section>${legend}</section></div>`;
}

function trend(ui) {
  const { model, format:{E,F,M}, i18n:{tr}, widgets:{panel} } = ui;
  const history=model.state.history.slice(-6);
  const max=Math.max(1,...history.map(m=>m.stockValue));
  return panel(tr('قيمة المخزون'),model.state.baseCurrency,
    history.map(m=>`<div class="barline"><bdi>${E(m.month)}</bdi>
      <div class="track"><span style="width:${m.stockValue/max*100}%"></span></div>${M(m.stockValue)}</div>`).join(''));
}

export function renderHome(ui,view,params) {
  const { model,format:{F,E,Q,I,monthName},widgets:{panel,table,btn,header,itemName,locName,periodRows},i18n:{tr} } = ui;
  const { rows,asOf,settings,filters } = stockControls(ui);
  const { link, sections } = ui.stock;
  const { state } = model, finance=ui.permissions.finance(), board=view==='dashboard';
  const moves = periodRows(state.materialMoves);
  const disabled=new Set(state.items.filter(item=>item.disabled).map(item=>item.code));
  const items=state.inventory.filter(i=>!disabled.has(i.code));
  const requests=rows('request').filter(r=>['submitted','partial'].includes(r.status));
  const {bins} = stockReport(state,{plan:true,to:asOf()});
  const low=bins.filter(b=>b.reorder>0);
  const overdue=requests.filter(r=>r.requiredBy<asOf());
  const title = board ? tr('لوحة القيادة') : tr('المخازن');
  const actions = btn(tr('طلب مواد'),'stock-request-new','','primary','plus')+
    link('stock-entry',tr('قيد مخزون'),{},'btn','convert')+
    btn(tr('تحديث'),'stock-refresh','','btn ghost','refresh');
  const cards = [
    ...(finance?[[tr('إجمالي قيمة المخزون'),F(state.inventory.reduce((s,i)=>s+i.value,0)/moneyScale(state),currencyPrecision(state)),state.baseCurrency,'wallet','stock-balance']]:[]),
    [tr('المستودعات'),F(state.locations.length),tr('المواقع الفعلية'),'barn','warehouse'],
    [tr('الأصناف النشطة'),F(items.length),tr('وحدات القياس')+' · '+F(new Set(items.map(i=>i.unit)).size),'stock','item'],
    [tr('طلبات مفتوحة'),F(requests.length),tr('الطلبات المتأخرة')+' · '+F(overdue.length),'daily','material-request'],
    ...(!finance?[[tr('حركات الشهر'),F(moves.length),monthName(model.month),'convert','stock-ledger']]:[]),
  ];
  const metrics=`<div class="metrics stock-metrics">${cards.map(([label,value,hint,icon,target])=>`<a data-action="stock-link" class="metric" href="/stock/${target}">
    <div class="metric-head">${E(label)}<span class="metric-icon">${I(icon)}</span></div><div class="value">${E(value)}</div>
    <span class="unit">${E(hint)}</span></a>`).join('')}</div>`;
  const chart=panel(finance?tr('قيمة المخزون حسب مجموعة الأصناف'):tr('الأصناف المتوفرة حسب المجموعة'),
    finance?state.baseCurrency:'',valueChart(ui,finance),link('stock-balance',tr('رصيد المخزون')));
  const alerts=panel(tr('إعادة الطلب'),tr('نواقص الأصناف')+' · '+F(low.length),
    low.length ? table([tr('الصنف'),tr('الموقع'),tr('الكمية'),tr('طلب مواد')],low.slice(0,5).map(bin=>[
      E(itemName(bin.item)),E(locName(bin.location)),Q(bin.reorder)+' '+E(bin.unit),
      btn(tr('طلب مواد'),'stock-request-suggest',JSON.stringify([bin.item,bin.location,bin.reorder]),'small')]),{compact:true})
      : ui.widgets.empty(tr('لا توجد نواقص مسجّلة'),tr('حدّد مستوى إعادة الطلب لكل صنف ومستودع.')),link('reorder',tr('إعادة الطلب')));
  const recent=panel(tr('حركات الشهر'),monthName(model.month),
    table([tr('التاريخ'),tr('المرجع'),tr('العملية'),tr('الصنف'),tr('الموقع'),tr('الكمية')],
      moves.slice(-8).reverse().map(m=>[E(m.date), link('stock-ledger',m.ref,{ref:m.ref},'stock-text'),E(model.TYPE[m.type]),E(itemName(m.item)),
        E(locName(m.location)+(m.to?' ← '+locName(m.to):'')),Q(m.qty)+' '+E(state.inventory.find(i=>i.code===m.item)?.unit)])),
    link('stock-ledger',tr('دفتر المخزون')));
  let html=header(title,monthName(model.month)+' · '+state.name,actions)+metrics;
  if (rows('batch').length) {
    const { batches }=stockTrace(state.stockRecords,state.materialMoves);
    const {expiryDays}=settings();
    const day=asOf();
    const counts={expired:0,soon:0};
    for (const batch of batches?.values() ?? []) {
      const status=batchStatus(batch,day,expiryDays);
      if (batch.qty && Object.hasOwn(counts,status)) counts[status]++;
    }
    const warnings=Object.entries(counts).filter(([,n])=>n).map(([status,n])=>
      link('batch-expiry',(status==='soon'?tr('قريب الانتهاء'):tr('منتهي الصلاحية'))+' · '+F(n),{status},'stock-text'));
    if (warnings.length) html+='<div class="callout stock-expiry">'+E(tr('صلاحية الدفعات'))+warnings.join('')+'</div>';
  }
  if (board) {
    const operations=[...new Set(moves.map(m=>m.type))].map(type=>[model.TYPE[type],
      link('stock-ledger',F(moves.filter(m=>m.type===type).length),{type},'stock-text')]);
    return html+`<div class="grid2">${chart}${finance?trend(ui):alerts}${finance?alerts:''}
      ${panel(tr('حركات الشهر'),monthName(model.month),operations.length?ui.widgets.list(operations):ui.widgets.empty())}</div>`+recent;
  }
  const seen = new Set(state.materialMoves.map(m=>m.type));
  const steps = [
    ['warehouse',tr('المستودعات'),state.locations.length],['item',tr('الأصناف'),items.length],
    ['stock-reconciliation',tr('رصيد افتتاحي'),seen.has('open_stock')||seen.has('adjust')],
    ['purchase-receipt',tr('استلام المشتريات'),seen.has('purchase')],
    ['delivery-note',tr('إشعار التسليم'),seen.has('sale')],
  ];
  const done = steps.filter(s=>s[2]).length;
  if (done<steps.length) html += `<details class="panel stock-steps" ${!state.materialMoves.length?'open':''}>
    <summary>${E(tr('تابع مخزونك'))}<progress value="${done}" max="5"></progress><bdi>${done} / 5</bdi>${I('arrow')}</summary>
    <div>${steps.map(([v,label,ok])=>link(v,label,{},'btn small '+(ok?'ghost':''),ok?'check':'arrow')).join('')}</div></details>`;
  html+=`<div class="grid-wide">${chart}${alerts}</div>`;
  const term=params.get('term');
  const directory=sections().map(group=>{
    const entries=group.links.filter(i=>i.view && matchesSearch(term,group.label,i.label,i.view));
    if(!entries.length) return '';
    return `<section class="panel"><h3>${I(group.icon)}${E(group.label)}</h3>${entries.map(i=>i.view.startsWith('/')?
      `<a href="${i.view}" data-action="nav" data-value="${i.view.slice(1)}">${E(i.label)}</a>`:link(i.view,i.label,{},'')).join('')}</section>`;
  }).join('');
  return html+filters(params)+`<div class="stock-directory">${directory || ui.widgets.empty(tr('لا توجد نتائج'),tr('مسح عوامل التصفية'))}</div>`;
}
