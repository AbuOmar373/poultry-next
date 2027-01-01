import { stockControls } from './shared.js';
import { stockReport } from '../../../public/stock-reports.js';

const types={purchase:'purchase',transfer:'transfer',issue:'consume'};
const pending = row=>['submitted','partial'].includes(row.status);
const linked = row=>[...new Set(row.lines.flatMap(line=>line.links.map(l=>l.ref)))];

export function createRequests(ui) {
  const { model }=ui;
  const { E,Q,I }=ui.format;
  const { tr }=ui.i18n;
  const { finance }=ui.permissions;
  const { header,panel,table,btn,locName,itemName,pill,refText }=ui.widgets;
  const { tf,nf,sf,df,flag,field,noteField,newRef,defaultDate,formHTML }=ui.fields;
  const { rows,settings,asOf,attrs,locations,chooseItems,filters,matches,quantity }=stockControls(ui);
  const purpose=()=>({purchase:tr('شراء مواد'),transfer:tr('نقل مخزني'),issue:tr('استهلاك فعلي')});
  const statuses=()=>({draft:tr('مسودة'),submitted:tr('معتمدة'),partial:tr('منفّذ جزئيًا'),completed:tr('مكتمل'),cancelled:tr('ملغاة')});
  const late=row=>pending(row) && row.requiredBy<asOf();
  const unit=id=>model.state.inventory.find(i=>i.code===id)?.unit;
  const remaining=line=>quantity(line.qty)-quantity(line.fulfilled);
  const request=id=>rows('request').find(r=>r.code===id);
  const print=()=>btn(tr('طباعة'),'stock-print','','','audit');

  function reorder(params) {
    const { bins }=stockReport(model.state,{plan:true,to:asOf()});
    const current=new Map(bins.map(b=>[b.item+':'+b.location,b]));
    const rules=rows('reorder').filter(r=>matches(params,r.code,r.item,itemName(r.item),locName(r.location)));
    return header(tr('إعادة الطلب'),tr('حدّد مستوى إعادة الطلب لكل صنف ومستودع.'),
      (finance()?btn(tr('إضافة قاعدة'),'stock-request-rule','','primary','plus'):'')+ui.stock.link('item-shortage',tr('نواقص الأصناف')))+
      panel(tr('مستويات إعادة الطلب'),tr('بوحدة المخزون'), filters(params)+
        table([tr('الصنف'),tr('المستودع'),tr('الكمية المتوقعة'),tr('حد إعادة الطلب'),tr('كمية الطلب'),tr('الحالة'),tr('الإجراءات')],
          rules.map(r=>{
            const bin=current.get(r.item+':'+r.location);
            return [E(itemName(r.item))+' · '+E(unit(r.item)),E(locName(r.location)),Q(bin?.projected),Q(quantity(r.level)),Q(quantity(r.orderQty)),
              pill(r.disabled?tr('معطّل'):tr('نشط'),r.disabled?'neutral':'closed'),
              (finance()?btn(tr('تعديل'),'stock-request-rule',r.code,'small'):'')+
              (!r.disabled && bin?.reorder?btn(tr('طلب مواد'),'stock-request-suggest',JSON.stringify([r.item,r.location,bin.reorder]),'small primary'):'')];
          }),{empty:tr('لا توجد نتائج'),hint:tr('حدّد مستوى إعادة الطلب لكل صنف ومستودع.')}));
  }

  function picking(view,params,list) {
    const pick=view==='pick-list';
    const active=list.filter(r=>r.purpose!=='purchase' && pending(r));
    const stocks=stockReport(model.state,{plan:true,to:asOf()}).bins;
    const bins=new Map(stocks.map(b=>[b.item+':'+b.location,b]));
    const lines=active.flatMap(r=>r.lines.filter(remaining).map(l=>({l,r})))
      .sort((a,b)=>a.l.location.localeCompare(b.l.location)||a.r.requiredBy.localeCompare(b.r.requiredBy));
    return header(pick?tr('قائمة الانتقاء'):tr('حجز المخزون'),tr('طلبات النقل والاستهلاك المعتمدة حسب المستودع.'),print()+ui.stock.link('material-request',tr('طلب مواد')))+
      panel(tr('بنود الطلب'),tr('سجّل الحركة من بند الطلب لخصم الكمية من الحجز تلقائيًا.'),filters(params)+
        table([tr('المستودع'),tr('الصنف'),tr('المطلوب'),tr('المتاح'),tr('الموقع المستلم'),tr('طلب مواد'),tr('تاريخ الحاجة'),tr('الحالة'),tr('الإجراءات')],
          lines.map(({l,r})=>{
            const bin=bins.get(l.item+':'+l.location);
            return [E(locName(l.location)),E(itemName(l.item)),Q(remaining(l))+' '+E(unit(l.item)),Q(bin?.available),
              E(l.to?locName(l.to):'—'),ui.stock.link('material-request',r.code,{ref:r.code},'stock-text'),E(r.requiredBy),
              reservation(r),hold(r,pick)];
          }),{empty:tr('لا توجد طلبات مفتوحة'),hint:''}));
  }

  const reservation = row=>row.reserved
    ? pill(tr('محجوز'),'closed')+(row.picked?' '+pill(tr('تم الانتقاء'),'closed'):'')
    : pill(tr('غير محجوز'));
  function hold(row,showPick=true) {
    const pick = showPick && row.reserved ? btn(row.picked?tr('التراجع عن الانتقاء'):tr('تأكيد انتقاء الطلب'),
      row.picked?'stock-request-unpick':'stock-request-pick',row.code,row.picked?'small':'small primary') : '';
    return pick+btn(row.reserved?tr('تحرير الحجز'):tr('حجز المخزون'),
      row.reserved?'stock-request-release':'stock-request-reserve',row.code,'small');
  }
  function detail(row) {
    const links=linked(row);
    const commands=[];
    if (row.status==='draft') commands.push(btn(tr('تعديل'),'stock-request-edit',row.code,'primary','edit'));
    if (pending(row)) {
      if (row.purpose!=='purchase') commands.push(hold(row));
      commands.push(btn(tr('ربط حركة'),'stock-request-fulfill',row.code,'primary','convert'));
    }
    if (!links.length && row.status!=='cancelled') commands.push(btn(tr('إلغاء الطلب'),'stock-request-cancel',row.code,'danger'));
    commands.push(print(),ui.stock.link('material-request',tr('رجوع')));
    return header(tr('طلب مواد')+' · '+row.code,[purpose()[row.purpose],row.date,statuses()[row.status]].join(' · '),commands.join(''))+
      panel(tr('بنود الطلب'),tr('تاريخ الحاجة')+' · '+row.requiredBy,
        (row.reserved?`<div class="callout">${reservation(row)} ${tr('سجّل الحركة من بند الطلب لخصم الكمية من الحجز تلقائيًا.')}</div>`:'')+
        table([tr('الصنف'),tr('المستودع'),tr('الموقع المستلم'),tr('المطلوب'),tr('المنفّذ'),tr('المتبقي'),tr('الحركات')],
          row.lines.map((l,index)=>[
            E(itemName(l.item))+' · '+E(unit(l.item)),E(locName(l.location)),E(l.to?locName(l.to):'—'),
            Q(quantity(l.qty)),Q(quantity(l.fulfilled)),Q(remaining(l)),
            (pending(row) && remaining(l) ? btn(model.TYPE[types[row.purpose]],'stock-request-post',JSON.stringify([row.code,index]),'small','plus'):'')+
            l.links.map(link=>`<div>${refText(link.ref)} · ${Q(quantity(link.qty))}</div>`).join(''),
          ]))+(row.note?`<div class="callout">${E(row.note)}</div>`:''))+
      (links.length?panel(tr('الحركات المرتبطة'),tr('فصل الارتباط لا يلغي حركة المخزون.'),
        ui.widgets.list(links.map(ref=>[ref,ui.stock.link('stock-ledger',tr('دفتر المخزون'),{ref,from:model.state.start})+
          btn(tr('فصل الارتباط'),'stock-request-unlink',JSON.stringify([row.code,ref]),'small danger')]))):'');
  }
  function render(view,params) {
    if (view==='reorder') return reorder(params);
    const selected=request(params.get('ref'));
    if (selected) return detail(selected);
    const delayed=view==='delayed-orders';
    const list=rows('request').filter(row=>(!delayed || late(row)) && (!params.get('status') || params.get('status')===row.status) &&
      matches(params,row.code,row.note,purpose()[row.purpose],...row.lines.flatMap(l=>[l.item,itemName(l.item),locName(l.location),l.to])))
      .sort((a,b)=>b.date.localeCompare(a.date)||a.code.localeCompare(b.code));
    if (view==='stock-reservation' || view==='pick-list') return picking(view,params,list);
    return header(delayed?tr('الطلبات المتأخرة'):tr('طلب مواد'),tr('تابع الطلب حتى اكتماله بربط حركات المخزون المسجّلة.'),
      btn(tr('طلب مواد جديد'),'stock-request-new','','primary','plus')+ui.stock.link('pick-list',tr('قائمة الانتقاء'))+
      ui.stock.link('stock-projected-qty',tr('الكمية المتوقعة')))+
      panel(tr('طلبات المواد')+' · '+list.length,'',filters(params,delayed?null:statuses())+
        table([tr('المرجع'),tr('التاريخ'),tr('الغرض'),tr('تاريخ الحاجة'),tr('الأصناف'),tr('الحالة'),tr('الإجراءات')],
          list.map(r=>[ui.stock.link('material-request',r.code,{ref:r.code},'stock-text'),E(r.date),E(purpose()[r.purpose]),
            `<span class="${late(r)?'bad':''}">${E(r.requiredBy)}</span>`,
            r.lines.map(l=>E(itemName(l.item))+' · '+Q(quantity(l.qty))+' '+E(unit(l.item))).join('<br>'),
            pill(statuses()[r.status],r.status==='completed'?'closed':pending(r)?'open':'neutral')+(r.reserved?' '+reservation(r):''),
            r.status==='draft'?btn(tr('تعديل'),'stock-request-edit',r.code,'small'):ui.stock.link('material-request',tr('التفاصيل'),{ref:r.code})]),
          {empty:tr('لا توجد نتائج'),hint:''}));
  }

  function rowHtml(index,l={}) {
    const loc=l.location || settings().location || (model.state.locations.length===1?model.state.locations[0].code:'');
    return `<fieldset class="stock-line" data-line="${index}">
      ${field(sf('item'+index,tr('الصنف'),chooseItems(),l.item))}
      ${field(nf('qty'+index,tr('الكمية'),l.qty,'0.001','0.001'))}
      ${field(sf('location'+index,tr('المستودع'),locations(),loc))}
      ${field(sf('to'+index,tr('الموقع المستلم'),locations(),l.to))}
      ${btn(tr('حذف'),'stock-request-remove','','small ghost','trash')}</fieldset>`;
  }
  function sync(form) {
    const transfer=form.elements.purpose.value==='transfer';
    const lines=form.querySelectorAll('[data-line]');
    for (const line of lines) {
      const to=line.querySelector('select[name^=to]');
      to.disabled=!transfer;
      to.closest('.field').hidden=!transfer;
      line.querySelector('button').disabled=lines.length===1;
    }
    form.querySelector('[data-action=stock-request-add]').disabled=lines.length>=100;
  }
  function restore(form,previous) {
    const indexes=[...previous.querySelectorAll('[data-line]')].map(el=>Number(el.dataset.line));
    // The shared draft restorer only replaces edited numeric controls.
    form.querySelector('.stock-lines').innerHTML=indexes.map(i=>
      rowHtml(i,{qty:previous.elements.namedItem('qty'+i).value})).join('');
    form.elements.code.value=previous.elements.code.value;
  }
  function editor(row,initial) {
    const lines=row?.lines ?? [initial];
    const fields=[{...tf('code',tr('المرجع'),row?.code || newRef('MR')),readOnly:!!row,maxLength:50},
      sf('purpose',tr('الغرض'),Object.entries(purpose()),row?.purpose || 'purchase'),
      df('date',tr('التاريخ'),row?.date || defaultDate('purchase')),df('requiredBy',tr('تاريخ الحاجة'),row?.requiredBy,false)];
    const extra=`<div class="stock-lines">${lines.map((line,i)=>rowHtml(i,line)).join('')}</div>
      ${btn(tr('إضافة بند'),'stock-request-add','','small','plus')}
      ${field({...noteField(),value:row?.note})}`;
    const html=formHTML('stock-request-form',fields,extra,attrs(row))
      .replace('<div class="form-foot">',`<div class="form-foot"><button class="btn" type="submit" value="draft">${E(tr('حفظ مسودة'))}</button>`);
    ui.fields.dialog(tr('طلب مواد'),tr('بوحدة المخزون'),html);
    const form=document.getElementById('stock-request-form');
    for (const event of ['change','draft-restored']) form.addEventListener(event,()=>sync(form));
    sync(form);
  }

  function dialog(name,id,preset) {
    if (name==='stock-request-rule') {
      const row=rows('reorder').find(r=>r.code===id);
      const fields=[{...tf('code',tr('الرمز'),id||newRef('MIN')),readOnly:!!row},
        sf('item',tr('الصنف'),chooseItems(),row?.item),sf('location',tr('المستودع'),locations(),row?.location || settings().location),
        nf('level',tr('حد إعادة الطلب'),row?.level,'0.001'),nf('orderQty',tr('كمية الطلب'),row?.orderQty,'0.001','0.001'),
        flag('disabled',tr('معطّل'),row?.disabled?'yes':'no')];
      return ui.fields.dialog(tr('إعادة الطلب'),tr('بوحدة المخزون'),formHTML('stock-request-rule',fields,'',attrs(row)));
    }
    const row=request(id);
    if (name==='stock-request-fulfill') {
      const type=types[row.purpose],options=new Map();
      for (const move of model.state.materialMoves) if (type===move.type && move.date>=row.date &&
          row.lines.some(l=>remaining(l) && l.item===move.item && l.location===move.location && l.to===(move.to||'') &&
            !l.links.some(link=>link.ref===move.ref))) options.set(move.ref,move.ref+' · '+move.date);
      return ui.fields.dialog(tr('ربط حركة'),id,options.size?formHTML('stock-request-fulfill',
        [sf('ref',model.TYPE[type],[...options])],'',attrs(row)):ui.widgets.empty(tr('لا توجد حركات مطابقة'),tr('سجّل الحركة أولًا ثم اربطها بالطلب.')));
    }
    return editor(row,preset);
  }
  async function action(name,id,el) {
    if (name==='stock-request-add' || name==='stock-request-remove') {
      const form=el.form;
      if (name==='stock-request-remove') el.closest('[data-line]').remove();
      else {
        const list=form.querySelector('.stock-lines');
        const index=Number(list.lastElementChild.dataset.line)+1;
        list.insertAdjacentHTML('beforeend',rowHtml(index));
        list.lastElementChild.querySelector('select').focus();
      }
      return sync(form);
    }
    if (name==='stock-request-suggest') {
      const [item,location,qty]=JSON.parse(id);
      return ui.dialogs.openDialog('stock-request-new','',{item,location,qty:qty/1000});
    }
    if (name==='stock-request-post') {
      const [code,index]=JSON.parse(id),row=request(code),line=row.lines[index];
      const preset={item:line.item,location:line.location,to:line.to,qty:remaining(line)/1000,note:code,
        stockRequest:{code,version:row.version}};
      ui.dialogs.openDialog('event',types[row.purpose],preset);
      const uom=document.getElementById('event-form')?.elements.uom;
      if (uom) { uom.selectedIndex=0; uom.dispatchEvent(new Event('change',{bubbles:true})); }
      return;
    }
    const command=name.slice('stock-request-'.length);
    if (['reserve','release','pick','unpick','unlink','cancel'].includes(command)) {
      const [code,ref]=command==='unlink'?JSON.parse(id):[id];
      const row=request(code);
      if (!await ui.fields.confirmAction(el.textContent.trim()+' · '+code+'؟')) return;
      return ui.stock.save({kind:'stock-request',code,version:row.version,values:{action:command,ref}});
    }
    return ui.dialogs.openDialog(name,id);
  }
  function submit(form,raw,submitter) {
    const version=Number(form.dataset.version);
    if (form.id==='stock-request-rule') {
      const {code,...values}=raw;
      return ui.stock.save({kind:'stock-reorder',code,version,values:{...values,disabled:values.disabled==='yes'}});
    }
    if (form.id==='stock-request-fulfill') return ui.stock.save({kind:'stock-request',version,
      code:form.dataset.original,values:{action:'fulfill',ref:raw.ref}});
    const {code,date,requiredBy,note,purpose}=raw;
    const lines=[...form.querySelectorAll('[data-line]')].map(({dataset:{line:i}})=>({
      item:raw['item'+i],location:raw['location'+i],qty:raw['qty'+i],to:raw['to'+i],
    }));
    return ui.stock.save({kind:'stock-request',code,version,values:{
      action:submitter?.value==='draft'?'draft':'submit',date,requiredBy,note,purpose,lines,
    }});
  }
  return {render,action,dialog,submit,restore};
}
