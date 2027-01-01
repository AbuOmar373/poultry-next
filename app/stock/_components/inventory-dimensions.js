import { createDimensionPosting } from './dimension-posting.js';
import { moneyScale } from '../../../public/base-currency.js';
import { movementKey } from '../../../public/stock-trace.js';
import { assignableDimensionMove, dimensionAssignments, dimensionReport } from '../../../public/stock-inventory-dimensions.js';
import { stockControls } from './shared.js';
import { dimensionFields, dimensionText, readDimensions, showDimensionFields } from './dimension-fields.js';

const prefix='stock-inventory-dimension-';
const view='dimension-valuation';
const axisKind='stock-inventory-dimension';
const allocationKind='stock-inventory-allocation';
const unassigned=':none';
const optionRows=form=>[...form.querySelectorAll('[data-dimension-option]')];
const optionValues=form=>optionRows(form).map(row=>({
  code:row.querySelector('[name^="optionCode"]').value.trim(),
  name:row.querySelector('[name^="optionName"]').value.trim(),
}));

export function createInventoryDimensions(ui) {
  const {model,permissions:{finance},format:{E,Q,M,F},i18n:{tr},
    fields:{tf,df,sf,field,formHTML,flag,newRef},widgets:{btn,header,panel,empty,table,pill,csv,itemName,locName}}=ui;
  const {rows,attrs,locations,chooseItems,matches,filters,asOf}=stockControls(ui);
  const posting=createDimensionPosting(ui);
  const axes=()=>rows('inventory-dimension');
  const allocations=()=>rows('inventory-allocation');
  const title=()=>tr('تقييم المخزون حسب الأبعاد');
  const description=()=>tr('فرق التقييم يساوي القيمة المرحلة ناقص القيمة المحسوبة لكل بُعد ومستودع. راجع التسويات التلقائية في قيود فروق الأبعاد.');
  const variance=value=>value?`<strong class="inventory-variance">${M(value)}</strong>`:M(value);
  const link=(label,params,cls)=>ui.stock.link(view,label,params,cls);

  function render(_,params,exporting=false) {
    if (!finance()) return '';
    const state=model.state;
    const all=axes();
    const axis=all.find(d=>d.code===params.get('group')) || all.find(d=>!d.disabled) || all[0];
    const heading=header(title(),description(),
      ui.stock.link('stock-dimension',tr('تجميع الحركات حسب الأبعاد المحاسبية'))+
      (all.length<20?btn(tr('إضافة بُعد مخزون'),prefix+'edit','','primary','plus'):''));
    if (!axis) return heading+empty(tr('لا توجد أبعاد مخزون'),
      tr('أضف بُعدًا مثل الرف، ثم عرّف قيمه لتصنيف الحركات ومقارنة تكلفة المخزون.'));
    const start=state.start, end=asOf();
    const date=(key,fallback)=>{
      const value=params.get(key);
      return value>=start && value<=end?value:fallback;
    };
    const from=date('from',start), to=date('to',end);
    const item=params.get('item') || '', location=params.get('location') || '', status=params.get('status');
    const tag=params.get('tag') || '', ledger=params.get('type')==='ledger' || status==='first';
    const options=axis.options.map(o=>[o.code,o.name+' · '+o.code]);
    const names=new Map(options);
    const label=value=>value?names.get(value) || value:tr('بدون');
    const source=params.get('source') || '';
    const pool=row=>row.rejected?'rejected':'stock';
    const pools={stock:tr('المخزون'),rejected:tr('مرفوضات المقاول')};
    const scope={group:axis.code,from,to,source};
    const tabs=all.map(d=>link(d.name+(d.disabled?' · '+tr('معطّل'):''),
      {from,to,item,location,source,group:d.code,type:ledger?'ledger':''},'btn small'+(d===axis?' primary':''))).join('');
    const controls=filters(params,{
      variance:tr('فروق التقييم فقط'),first:tr('أول فرق لكل صنف ومستودع وقيمة بُعد'),negative:tr('رصيد سالب'),
    },[
      sf('type',tr('العرض'),[['balance',tr('الأرصدة')],['ledger',tr('الحركات')],['postings',tr('قيود فروق الأبعاد')]],params.get('type')==='postings'?'postings':ledger?'ledger':'balance'),
      {...sf('tag',axis.name,[[unassigned,tr('بدون')],...options],tag,false),emptyLabel:tr('الكل')},
      {...sf('source',tr('المصدر'),Object.entries(pools),source,false),emptyLabel:tr('الكل')},
      sf('item',tr('الصنف'),chooseItems(),item,false),sf('location',tr('المستودع'),locations(),location,false),
      {...df('from',tr('من تاريخ'),from),min:start,max:end},{...df('to',tr('إلى تاريخ'),to),min:start,max:end},
    ]).replace('</form>',`<input type="hidden" name="group" value="${E(axis.code)}"></form>`);
    const info=[axis.code,axis.mandatory && tr('إلزامي'),axis.validateNegative && tr('منع الرصيد السالب'),
      axis.disabled && tr('معطّل')].filter(Boolean).join(' · ');
    const top=heading+panel(axis.name,info,`<nav class="inventory-dimension-tabs" aria-label="${E(tr('أبعاد المخزون'))}">${tabs}</nav>`+controls,
      posting.controls(axis)+btn(tr('تعديل البُعد'),prefix+'edit',axis.code,'small','edit'));
    if (from>to) return top+empty(tr('راجع تاريخي البداية والنهاية.'),tr('راجع الفترة والفلاتر المحددة.'));
    if (axis.disabled) return top+empty(tr('هذا البُعد معطّل.'),tr('اختر بُعدًا نشطًا أو فعّل هذا البُعد من شاشة التعديل.'));
    if (params.get('type')==='postings') {
      const history=posting.history(axis,params,from,to,exporting);
      return exporting?history:top+history;
    }
    const result=dimensionReport(state,{dimension:axis.code,from,to});
    const seen=new Set();
    const data=(ledger?result.entries:result.rows).filter(row=>{
      if (source && source!==pool(row)) return false;
      if (item && item!==row.item || location && location!==row.location || tag && tag!==(row.tag || unassigned)) return false;
      if (!matches(params,row.item,itemName(row.item),row.location,locName(row.location),label(row.tag),row.ref)) return false;
      if (status==='negative' && (ledger?row.balance:row.qty)>=0) return false;
      if ((status==='variance' || status==='first') && !row.variance) return false;
      if (status==='first') {
        const key=JSON.stringify([row.item,row.location,row.tag,pool(row)]);
        if (seen.has(key)) return false;
        seen.add(key);
      }
      return true;
    });
    const units=new Map(state.inventory.map(i=>[i.code,i.unit]));
    const headings=[...(ledger?[tr('التاريخ'),tr('المرجع'),tr('نوع الحركة')]:[]),
      tr('الصنف'),tr('المستودع'),axis.name,tr('وحدة المخزون'),
      ...(ledger?[tr('كمية الحركة')]:[tr('الرصيد الافتتاحي'),tr('قيمة الافتتاح حسب البُعد'),tr('قيمة الافتتاح المرحلة'),
        tr('الوارد'),tr('الصادر'),tr('الرصيد')]),
      tr('القيمة حسب البُعد'),tr('القيمة المرحلة'),tr('فرق التقييم'),
      ...(ledger?[tr('الرصيد'),tr('قيمة الرصيد حسب البُعد'),tr('قيمة الرصيد المرحلة'),tr('فرق الرصيد')]:[])];
    const scale=moneyScale(state);
    const num=exporting?n=>n/1000:Q;
    const money=exporting?n=>n/scale:M;
    const diff=exporting?money:variance;
    const columns=row=>[
      ...(ledger?[num(row.qty)]:[num(row.opening),money(row.openingValue),money(row.openingPosted),
        num(row.incoming),num(row.outgoing),num(row.qty)]),
      money(row.value),money(row.posted),diff(row.variance),
      ...(ledger?[num(row.balance),money(row.balanceValue),money(row.balancePosted),diff(row.balanceVariance)]:[])];
    const type=row=>model.TYPE[row.type] || row.type;
    if (exporting) return csv(view+'-'+axis.code+(ledger?'-ledger':''),
      [...(ledger?[tr('رقم البند')]:[]),tr('رمز الصنف'),tr('رمز المستودع'),tr('المصدر'),...headings],
      data.map(row=>[...(ledger?[row.lineNo ?? 0]:[]),row.item,row.location,pools[pool(row)],
        ...(ledger?[row.date,row.ref,type(row)]:[]),itemName(row.item),locName(row.location),label(row.tag),
        units.get(row.item),...columns(row)]));
    const assignments=ledger?dimensionAssignments(state.stockRecords,state.materialMoves):null;
    const protectedRows=ledger?new Map(allocations().filter(r=>r.document).map(r=>[r.code,r])):null;
    const moves=ledger?new Map(state.materialMoves.map(move=>[movementKey(move),move])):null;
    const actions=row=>{
      if (!ledger) return link(tr('الحركات'),{...scope,type:'ledger',source:pool(row),
        item:row.item,location:row.location,tag:row.tag || unassigned});
      const key=movementKey(row);
      const assignment=assignments.get(key);
      if (assignment?.voucher) return btn(assignment.voucher,'stock-voucher-detail',assignment.voucher,'small ghost');
      const details=assignment?`<small>${E(dimensionText(ui,assignment))}</small>`:'';
      const order=protectedRows.get(assignment?.allocation);
      if (order) {
        const target=order.documentKind==='stock-subcontract-order'?'subcontracting-order':
          order.documentKind==='stock-purchase-receipt'?'purchase-receipt':
          order.documentKind==='stock-delivery-note'?'delivery-note':'work-order';
        return ui.stock.link(target,order.document,{ref:order.document},'stock-text')+details;
      }
      const sourceRef=assignment?.inherited?ui.stock.link('stock-ledger',assignment.inherited,
        {ref:assignment.inherited,item:row.item,from:start,to},'stock-text'):'';
      if (!moves.has(key) || !assignableDimensionMove(moves.get(key))) return sourceRef+details || '—';
      return btn(assignment?.allocation?tr('تعديل الإسناد'):tr('إسناد الأبعاد'),prefix+'assign',key,'small')+
        sourceRef+details;
    };
    const entry=row=>[
      ...(ledger?[E(row.date),ui.stock.link('stock-ledger',row.ref,{ref:row.ref,item:row.item,from,to},'stock-text'),E(type(row))]:[]),
      E(itemName(row.item)),E(locName(row.location))+(row.rejected?'<br>'+pill(pools.rejected):''),
      row.tag?E(label(row.tag)):pill(tr('بدون')),
      E(units.get(row.item)),...columns(row),actions(row)];
    const total=data.reduce((a,r)=>a+r.variance,0);
    const mode=ledger?tr('الحركات'):tr('الأرصدة');
    const sub=[axis.name,from,to,state.valuationMethod,state.baseCurrency].filter(Boolean).join(' · ');
    const summary=`<div class="inventory-dimension-total">${E(tr('صافي فرق التقييم'))} ${variance(total)}</div>`;
    return top+panel(mode+' · '+F(data.length),sub,summary+table([...headings,tr('الإجراءات')],data.map(entry),
      {compact:true,mobileLabels:true,empty:tr('لا توجد حركات مطابقة'),hint:tr('راجع الفترة والفلاتر المحددة.')}),
      link(ledger?tr('الأرصدة'):tr('الحركات'),{...scope,item,location,tag,type:ledger?'balance':'ledger'})+
      link(tr('قيود فروق الأبعاد'),{...scope,item,location,tag,type:'postings'})+
      btn(tr('تصدير CSV'),prefix+'export','','small','download')+btn(tr('طباعة'),'stock-print','','small','print'));
  }

  function configure(name,axis) {
    const fields=[
      {...tf('code',tr('الرمز'),axis?.code),maxLength:50,readOnly:!!axis},
      {...tf('name',tr('اسم البُعد'),axis?.name),maxLength:100},
      flag('mandatory',tr('إلزامي في قيود المخزون'),axis?.mandatory?'yes':'no'),
      flag('validateNegative',tr('منع الرصيد السالب'),axis?.validateNegative===false?'no':'yes'),
      ...(axis?[flag('disabled',tr('معطّل'),axis.disabled?'yes':'no')]:[]),
    ];
    const extra=`<div class="inventory-options"><strong>${E(tr('قيم البُعد'))}</strong>
      <div data-option-list></div><button type="button" class="btn small" data-add-option>${E(tr('إضافة قيمة'))}</button></div>`;
    ui.fields.dialog(axis?tr('تعديل البُعد'):tr('إضافة بُعد مخزون'),
      tr('يشمل فحص الرصيد السالب الحركات غير المسندة أيضًا. لا يمكن حذف قيمة مستخدمة أو تعطيل بُعد مستخدم.'),
      formHTML(name,fields,extra,attrs(axis)));
    const form=document.getElementById(name);
    const list=form.querySelector('[data-option-list]');
    const add=form.querySelector('[data-add-option]');
    let index=0;
    function sync() {
      const controls=list.querySelectorAll('[data-remove-option]');
      for (const control of controls) control.disabled=controls.length===1;
      add.disabled=controls.length>=100;
    }
    function append(option={},id=index) {
      const row=document.createElement('div');
      row.dataset.dimensionOption=String(id);
      row.innerHTML=field({...tf('optionCode'+id,tr('رمز القيمة'),option.code),maxLength:50})+
        field({...tf('optionName'+id,tr('اسم القيمة'),option.name),maxLength:100})+
        `<button class="btn small danger ghost" type="button" data-remove-option>${E(tr('حذف'))}</button>`;
      row.querySelector('[data-remove-option]').onclick=()=>{row.remove();sync();};
      index=id+1;
      list.append(row);
      return row;
    }
    add.onclick=()=>{const row=append();sync();row.querySelector('input').focus();};
    form.fillOptions=(options,ids=[])=>{
      list.replaceChildren();
      index=0;
      options.forEach((option,i)=>append(option,ids[i]));
      sync();
    };
    form.fillOptions(axis?.options || [{}]);
  }

  function allocation(name,key) {
    const {state}=model;
    const move=state.materialMoves.find(m=>movementKey(m)===key);
    const assignment=dimensionAssignments(state.stockRecords,state.materialMoves).get(key);
    if (!move || !assignableDimensionMove(move) || assignment?.voucher || !axes().some(d=>!d.disabled)) return;
    const record=allocations().find(r=>r.code===assignment?.allocation);
    if (record?.document) return;
    const transfer=move.type==='transfer';
    const caption=[move.date,move.ref,move.lineNo && '#'+move.lineNo,itemName(move.item),F(move.qty/1000,move.qty%1000?3:0),
      locName(move.location),transfer && locName(move.to),move.rejected && tr('مرفوضات المقاول')].filter(Boolean).join(' · ');
    const fields=record && !record.posted?[
      sf('operation',tr('الإجراء'),[['save',tr('تعديل الإسناد')],['cancel',tr('إلغاء الإسناد')]],'save'),
      tf('reason',tr('سبب الإلغاء')),
    ]:[];
    ui.fields.dialog(record?tr('تعديل الإسناد'):tr('إسناد الأبعاد'),caption,
      formHTML(name,fields,dimensionFields(ui,assignment || {},'allocation',transfer),
        attrs(record)+` data-ref="${E(move.ref)}" data-line="${move.lineNo ?? 0}"`));
    const form=document.getElementById(name);
    const {operation}=form.elements;
    if (operation) {
      const sync=()=>{
        const cancel=operation.value==='cancel';
        const reason=form.elements.reason;
        reason.closest('.field').hidden=reason.disabled=!cancel;
        showDimensionFields(form,transfer,cancel);
      };
      operation.onchange=sync;
      form.addEventListener('draft-restored',sync);
      sync();
    }
  }

  function dialog(name,id) {
    if (!finance()) return;
    if ([prefix+'start',prefix+'stop'].includes(name)) return posting.dialog(name,id);
    if (name===prefix+'assign') return allocation(name,id);
    const axis=axes().find(d=>d.code===id);
    if (name===prefix+'edit' && (!id || axis)) configure(name,axis);
  }

  function action(name,id) {
    if (!finance()) return;
    if (name===prefix+'export') return render(view,new URLSearchParams(model.stockPath.split('?')[1]),true);
    return ui.dialogs.openDialog(name,id);
  }

  async function submit(form,raw) {
    if (!finance()) return;
    if ([prefix+'start',prefix+'stop'].includes(form.id)) return posting.submit(form,raw);
    const version=Number(form.dataset.version);
    if (form.id===prefix+'assign') {
      const values=raw.operation==='cancel'?{action:'cancel',reason:raw.reason}:
        {action:'save',ref:form.dataset.ref,lineNo:Number(form.dataset.line),...readDimensions(form)};
      if (values.action==='save' && !values.inventoryDimensions && !values.toInventoryDimensions)
        throw Error(tr('اختر قيمة بُعد واحدة على الأقل.'));
      return ui.stock.save({kind:allocationKind,code:form.dataset.original || newRef('DIM'),version,values});
    }
    const options=optionValues(form);
    if (new Set(options.map(o=>o.code)).size!==options.length) throw Error(tr('لا تكرر رمز القيمة في البُعد نفسه.'));
    const code=form.dataset.original || raw.code;
    const saved=await ui.stock.save({kind:axisKind,code,version,values:{action:'save',name:raw.name,options,
      mandatory:raw.mandatory==='yes',validateNegative:raw.validateNegative==='yes',disabled:raw.disabled==='yes'}});
    if (!version && saved?.kind!=='stock-approval' && axes().length>1) ui.stock.go(view,{group:code});
    return saved;
  }
  function restore(form,previous) {
    if (form.id===prefix+'edit') form.fillOptions(optionValues(previous),optionRows(previous).map(r=>Number(r.dataset.dimensionOption)));
  }
  return {render,action,dialog,submit,restore};
}
