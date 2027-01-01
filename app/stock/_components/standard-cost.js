import { stockControls } from './shared.js';
import { currencyPrecision,currencyStep,moneyScale } from '../../../public/base-currency.js';
import { stockReport } from '../../../public/stock-reports.js';
import { compareStandardCost,standardCostsAt } from '../../../public/stock-standard-cost.js';

export function createStandardCost(ui) {
  const {model,format:{E,M,Q,today},fields,widgets,i18n:{tr},permissions:{finance}}=ui;
  const {sf,tf,df,nf,newRef,noteField,formHTML}=fields;
  const {header,btn,panel,list,table,itemName,locName,pill,refText}=widgets;
  const {rows,asOf,attrs,chooseItems,filters,matches}=stockControls(ui);
  const records=()=>rows('standard-cost');
  // A cancelled entry may predate a change to the company's base currency.
  const amount=(row,value)=>value==null || !row.currency || row.currency===model.state.baseCurrency?M(value):
    ui.format.N(value/moneyScale(row.currency),currencyPrecision(row.currency))+' '+E(row.currency);
  const title=()=>tr('التكلفة المعيارية للصنف');
  const posting=()=>model.state.valuationMethod==='Standard Cost';
  const explanation=()=>posting()?
    tr('يعتمد الدفتر التكلفة المعيارية. يُعاد تقييم الرصيد عند تغيير التكلفة وتُرحّل الفروق إلى الحسابات دون تغيير الكميات.'):
    tr('للمقارنة فقط. تُحسب الفروق بطرح القيمة الدفترية من القيمة المعيارية دون تعديل قيود المخزون أو الحسابات.');
  const guidance=()=>posting()?
    tr('سجّل التكلفة الأولى قبل أول حركة للصنف. يجب أن يسري التعديل بعد آخر تكلفة وآخر حركة للصنف.'):
    tr('سجّل أول تكلفة قبل أول حركة للصنف. اختر لكل تعديل تاريخًا بعد التكلفة السابقة لا يسبق آخر حركة.');
  const button=(key,label,id='',style='small')=>btn(label,'stock-standard-'+key,id,style);
  const comparisonHeads=()=>[tr('الصنف'),tr('المستودع'),tr('الكمية'),tr('تكلفة الوحدة'),tr('القيمة الدفترية'),
    tr('القيمة المعيارية'),tr('الفرق')];
  const statuses=()=>({active:tr('سارية'),previous:tr('سابقة'),cancelled:tr('ملغاة')});
  function projections() {
    const params=new URLSearchParams(model.stockPath.split('?')[1]);
    const current=standardCostsAt(records(),asOf());
    const chosen=params.get('item');
    const keep=r=>(!chosen || chosen===r.item) && matches(params,r.code,r.item,itemName(r.item),r.note,r.submittedBy);
    const history=records().map(r=>({...r,status:r.cancelled?'cancelled':current.get(r.item)?.code===r.code?'active':'previous'}))
      .filter(r=>keep(r) && (!params.get('status') || params.get('status')===r.status))
      .sort((a,b)=>b.date.localeCompare(a.date));
    const lines=[];
    const {bins}=stockReport(model.state,{from:model.state.start,to:asOf(),item:chosen});
    const byItem=new Map();
    for (const bin of bins) {
      if (!byItem.has(bin.item)) byItem.set(bin.item,[]);
      byItem.get(bin.item).push(bin);
    }
    for (const rate of current.values()) if (keep(rate)) {
      for (const line of compareStandardCost(byItem.get(rate.item) ?? [],rate.rate))
        lines.push({...line,item:rate.item,rate:rate.rate});
    }
    return {params,history,lines};
  }
  const comparison=lines=>table(comparisonHeads(),lines.map(r=>[
    ui.stock.link('stock-ledger',itemName(r.item),{item:r.item,location:r.location,from:model.state.start},'stock-text'),
    E(locName(r.location)),Q(r.qty),amount(r,r.rate),amount(r,r.value),amount(r,r.expected),amount(r,r.difference)
  ]),{mobileLabels:true,hint:tr('تظهر المستودعات ذات الرصيد فقط.')});
  function render() {
    if (!finance()) return '';
    const {params,history,lines}=projections();
    const states=statuses();
    const actions=button('new',tr('إضافة'),'','primary')+
      ui.stock.link('stock-valuation-comparison',tr('مقارنة تقييم المخزون'))+
      (lines.length?button('export',tr('تصدير CSV')):'')+btn(tr('طباعة'),'stock-print','','small','print');
    const captions=[tr('المرجع'),tr('الصنف'),tr('تاريخ السريان'),tr('الوحدة'),tr('تكلفة الوحدة'),
      tr('التكلفة السابقة'),tr('الحالة'),tr('الإجراءات')];
    const entries=history.map(r=>{
      const active=r.status==='active';
      const cancel=active && !model.state.materialMoves.some(m=>m.item===r.item && !m.revaluation && m.date>=r.date);
      return [button('detail',r.code,r.code,'small ghost'),E(itemName(r.item)),E(r.date),E(r.unit),amount(r,r.rate),
        amount(r,r.previousRate),pill(states[r.status],active?'closed':'neutral'),
        active?button('new',tr('تحديث التكلفة'),r.item)+(cancel?button('cancel',tr('إلغاء'),r.code,'small danger'):''):'—'];
    });
    return header(title(),model.state.name+' · '+model.state.baseCurrency,actions)+
      filters(params,states,[sf('item',tr('الصنف'),chooseItems(),params.get('item'),false)])+
      panel(tr('سجل التكلفة المعيارية'),guidance(),
        table(captions,entries,{mobileLabels:true,hint:tr('أضف تكلفة معيارية لصنف مخزني.')}))+
      panel(tr('المقارنة حسب المستودع')+' · '+asOf(),explanation(),comparison(lines));
  }
  function dialog(name,id) {
    if (!finance()) return;
    if (name==='stock-standard-new') {
      const through=asOf()>today()?today():asOf();
      const current=standardCostsAt(records(),through);
      const controls=[tf('code',tr('المرجع'),newRef('ISC')),df('date',tr('تاريخ السريان'),through),
        sf('item',tr('الصنف'),chooseItems(),id),
        nf('rate',tr('تكلفة الوحدة')+' · '+model.state.baseCurrency,'',currencyStep(model.state),currencyStep(model.state)),noteField()];
      fields.dialog(title(),explanation(),formHTML(name,controls,'<div class="caption" data-standard-hint></div>',
        attrs()+' data-method="'+E(model.state.valuationMethod || 'Moving Average')+'"'));
      const form=document.getElementById(name);
      const itemField=form.elements.namedItem('item');
      form.elements.date.max=today();
      const select=()=>{
        const item=itemField.value;
        const last=current.get(item);
        const move=model.state.materialMoves.reduce((max,m)=>m.item===item && !m.revaluation && m.date>max?m.date:max,'');
        let minimum=model.state.start;
        if (last) minimum=ui.format.nextDay(last.date);
        if (move && move>=minimum) minimum=posting()?ui.format.nextDay(move):move;
        form.elements.date.min=minimum || '';
        form.dataset.previous=last?.code ?? '';
        form.elements.rate.value=last?String(last.rate/moneyScale(model.state)):'';
        const hint=form.querySelector('[data-standard-hint]');
        hint.textContent=[guidance(),last && [tr('التكلفة السابقة'),last.date,last.rate/moneyScale(model.state)].join(' · '),
          move && [tr('آخر حركة للصنف'),move].join(' · '),
          move && !last && tr('سجّل أول تكلفة معيارية للصنف قبل أول حركة مخزون له.')].filter(Boolean).join(' • ');
      };
      itemField.addEventListener('change',select);
      form.addEventListener('draft-restored',()=>{
        const value=form.elements.rate.value;
        select();
        form.elements.rate.value=value;
      });
      select();
      return;
    }
    const row=records().find(r=>r.code===id);
    if (!row) return;
    if (name==='stock-standard-cancel')
      return fields.dialog(tr('إلغاء'),id,formHTML(name,[{...tf('reason',tr('سبب الإلغاء')),maxLength:500}],'',attrs(row)));
    const details=[[tr('المرجع'),refText(row.code)],[tr('الصنف'),E(itemName(row.item))],[tr('تاريخ السريان'),E(row.date)],
      [tr('تكلفة الوحدة'),amount(row,row.rate)],[tr('التكلفة السابقة'),amount(row,row.previousRate)],
      [tr('القيمة الدفترية'),amount(row,row.value)],[tr('القيمة المعيارية'),amount(row,row.expected)],[tr('الفرق'),amount(row,row.difference)],
      [tr('اعتمد بواسطة'),E(row.submittedBy)+' · '+E(row.submittedOn)]];
    if (row.previous) details.push([tr('المرجع السابق'),refText(row.previous)]);
    if (posting()) {
      if (row.revaluationRef && row.lines.length && !row.cancelled)
        details.push([tr('مرجع إعادة التقييم'),ui.stock.link('stock-ledger',row.revaluationRef,
          {item:row.item,ref:row.revaluationRef,from:row.date,to:row.date},'stock-text')]);
      details.push([tr('حساب تسوية المخزون'),E(row.stockAdjustmentAccount || '515')],
        [tr('حساب فروق أسعار الشراء'),E(row.varianceAccount || '5200')]);
    }
    if (row.note) details.push([tr('ملاحظة'),E(row.note)]);
    if (row.cancelled) details.push([tr('سبب الإلغاء'),E([row.reason,row.cancelledBy,row.cancelledOn].join(' · '))]);
    fields.dialog(title(),row.code,`<article class="stock-paper"><h2>${E(tr('الأرصدة عند اعتماد التكلفة'))}</h2>
      ${list(details)}${comparison(row.lines.map(l=>({...l,item:row.item,rate:row.rate,currency:row.currency})))}
      <p class="caption">${E(explanation())}</p></article>`+btn(tr('طباعة'),'stock-print','','small','print'));
  }
  function action(name,id) {
    if (!finance()) return;
    if (name==='stock-standard-export') {
      const scale=moneyScale(model.state);
      return widgets.csv('standard-cost-'+asOf(),comparisonHeads(),projections().lines.map(r=>
        [r.item,r.location,r.qty/1000,r.rate/scale,r.value/scale,r.expected/scale,r.difference/scale]));
    }
    return ui.dialogs.openDialog(name,id);
  }
  function submit(form,raw) {
    if (!finance()) return;
    const kind='stock-standard-cost';
    if (form.id==='stock-standard-cancel') return ui.stock.save({kind,version:Number(form.dataset.version),
      code:form.dataset.original,values:{action:'cancel',reason:raw.reason}});
    const {code,...values}=raw;
    return ui.stock.save({kind,version:0,code,values:{...values,action:'submit',
      valuationMethod:form.dataset.method,currency:model.state.baseCurrency,previous:form.dataset.previous}});
  }
  return {render,action,dialog,submit};
}
