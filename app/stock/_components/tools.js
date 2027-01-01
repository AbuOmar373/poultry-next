import { batchStatus, movementKey, stockTrace, traceBalances, unassignedStock } from '../../../public/stock-trace.js';
import { stockControls } from './shared.js';

const viewKind = { 'serial-and-batch-bundle':'bundle','quality-inspection':'quality','packing-slip':'packing' };

// Keep the physical line key for submission. A single-line sale uses line
// zero, but a return can explicitly name its first line as line one.
export function unpackedStock(records,moves) {
  const available=new Map(moves.filter(m=>m.type==='sale').map(m=>[movementKey(m),-m.qty]));
  const subtract=(ref,lineNo,qty)=>{
    let key=movementKey({ref,lineNo});
    if (lineNo===1 && !available.has(key)) key=movementKey({ref});
    const rest=(available.get(key) ?? 0)-qty;
    if (rest>0) available.set(key,rest);
    else available.delete(key);
  };
  for (const m of moves) if (m.type==='return_item' && m.qty>0) subtract(m.invoice,m.lineNo,m.qty);
  for (const row of records) if (row.kind==='stock-packing' && !row.cancelled) subtract(row.ref,row.lineNo,row.qty);
  return available;
}

export function createTools(ui) {
  const { model,format:{E,Q,F},widgets:{btn,header,panel,table,itemName,locName,pill,list,refText},
    fields:{tf,sf,nf,df,flag,newRef,noteField,formHTML},i18n:{tr} }=ui;
  const { rows,settings,asOf,chooseItems,locations,attrs,filters,matches }=stockControls(ui);
  const titles=()=>({quality:tr('فحص الجودة'),packing:tr('قائمة التعبئة'),batch:tr('الدفعات المخزنية'),
    bundle:tr('حزمة التسلسل والدفعة'),settings:tr('إعدادات المخزون')});
  const accepted=r=>r.result==='accepted'?tr('مقبول'):tr('مرفوض');
  const unit=code=>model.state.inventory.find(i=>i.code===code)?.unit;
  const quantity=r=>Q(r.qty)+' '+E(unit(r.item));
  const componentLabel=m=>m?.bundle ? tr('حزمة المنتج')+' '+m.bundle+' · '+tr('الصنف')+' ' : '';
  const create=(kind,label=titles()[kind])=>btn(label,'stock-tool-'+kind,'','primary','plus');
  const trace=(key,field='batch')=>ui.stock.link('traceability',key,{[field]:key},'stock-text');
  const ledger=ref=>ui.stock.link('stock-ledger',ref,{from:model.state.start,ref},'stock-text');
  const print=()=>btn(tr('طباعة'),'stock-print','','','audit');
  const traceHint=()=>tr('الأرصدة هنا تخص الحركات المرتبطة بالحزم فقط. راجع دفتر المخزون للرصيد الكامل.');

  function setup() {
    const row=settings(), finance=ui.permissions.finance();
    const facts=[
      [tr('مستودع الطلبات الافتراضي'),E(locName(row.location)||'—')],
      [tr('التنبيه قبل الصلاحية بالأيام'),F(row.expiryDays)],
      [tr('اشتراط فحص الجودة قبل التعبئة'),E(row.requireInspection?tr('نعم'):tr('لا'))],
    ];
    if (finance) facts.push([tr('طريقة التقييم'),E(model.state.valuationMethod)]);
    const controls=finance ? btn(tr('تعديل'),'stock-tool-settings','','primary','edit'):'';
    const links=finance ? `<a class="btn small" href="${E(ui.routing.withPeriod('/accounts/settings?desk=professional&section=company'))}">${E(tr('الشركة'))}</a>`:'';
    return header(titles().settings,model.state.name,controls)+
      panel(tr('الإعدادات'),'',list(facts),links)+
      panel(tr('المخازن'),'',`<div class="actions">${ui.stock.link('warehouse',tr('المستودعات'))}
        ${ui.stock.link('warehouse-type',tr('أنواع المستودعات'))}${ui.stock.link('reorder',tr('إعادة الطلب'))}
        ${ui.stock.link('batch-expiry',tr('صلاحية الدفعات'))}</div>`);
  }

  function comparison(params,exporting=false) {
    const result=stockTrace(model.state.stockRecords,model.state.materialMoves);
    const title=tr('مطابقة أرصدة التتبع');
    if (result.invalid) return header(title,result.invalid);
    const states={matched:tr('مطابق'),difference:tr('يوجد فرق')};
    const data=traceBalances(model.state.inventory,result).filter(r=>
      matches(params,r.item,itemName(r.item),r.location,locName(r.location)) &&
      (!params.get('status') || params.get('status')===(r.difference?'difference':'matched')));
    const heads=[tr('الصنف'),tr('المستودع'),tr('وحدة المخزون'),tr('الرصيد الدفتري'),tr('رصيد الدفعات'),
      tr('عدد الأرقام التسلسلية'),tr('الرصيد المتتبّع'),tr('الفرق')];
    if (exporting) return ui.widgets.csv('stock-trace-balance',heads,data.map(r=>[itemName(r.item),locName(r.location),
      r.unit,r.qty/1000,r.batch/1000,r.serials,r.tracked/1000,r.difference/1000]));
    const actions=ui.stock.link('traceability',tr('كميات بانتظار الربط'),{status:'pending'})+
      btn(tr('تصدير CSV'),'stock-tool-export','','','download')+print();
    const rows=data.map(r=>[ui.stock.link('stock-ledger',itemName(r.item),
      {item:r.item,location:r.location,from:model.state.start},'stock-text'),E(locName(r.location)),E(r.unit),
      Q(r.qty),Q(r.batch),F(r.serials),Q(r.tracked),r.difference ? pill(Q(r.difference),'open') : pill(states.matched,'closed'),
      ui.stock.link('traceability',tr('كميات بانتظار الربط'),{item:r.item,location:r.location,status:'pending'})]);
    return header(title,tr('تظهر الأصناف المرتبطة بحزم. يُحتسب الرقم المرتبط بدفعة مرة واحدة.'),actions)+
      panel(title+' · '+F(rows.length),model.month,filters(params,states)+table([...heads,tr('الإجراءات')],rows,
        {empty:tr('لا توجد نتائج'),hint:tr('اربط الدفعة أو الأرقام التسلسلية ببند حركة مسجّلة.')}));
  }

  function tracking(view,params) {
    const result=stockTrace(model.state.stockRecords,model.state.materialMoves);
    const expiry=view==='batch-expiry', serial=view==='serial-no', audit=view==='traceability';
    const title=expiry?tr('صلاحية الدفعات'):serial?tr('الأرقام التسلسلية'):audit?tr('تتبّع الحركات'):titles().batch;
    const content=header(title,traceHint(),create('bundle')+btn(tr('دفعة جديدة'),'stock-tool-batch','','','plus')+print());
    if (result.invalid) return content+`<div class="callout error">${E(result.invalid)}</div>`;
    const { batches,serials,history }=result;
    const relevant=row=>(!params.has('item') || params.get('item')===row.item) &&
      (!params.has('location') || [row.location,row.to].includes(params.get('location'))) &&
      matches(params,row.code,row.item,itemName(row.item),row.batch,row.serials,row.ref,row.note,row.location);
    let heads,data,states;
    const pending = audit && params.get('status') === 'pending';
    const remaining = audit && unassignedStock(model.state.stockRecords,model.state.materialMoves);
    if (pending) {
      heads=[tr('التاريخ'),tr('المرجع'),tr('الصنف'),tr('العملية'),tr('الموقع'),tr('الكمية'),tr('المتبقي'),tr('الإجراءات')];
      data=model.state.materialMoves.filter(r=>remaining.has(movementKey(r)) && relevant(r)).map(r=>[
        E(r.date),ledger(r.ref)+(r.lineNo?' · '+F(r.lineNo):''),E(itemName(r.item)),E(model.TYPE[r.type]),
        E(locName(r.location)+(r.to?' ← '+locName(r.to):'')),quantity(r),Q(remaining.get(movementKey(r))),
        btn(tr('ربط حزمة'),'stock-tool-assign',movementKey(r),'small')]);
    } else if (audit) {
      heads=[tr('التاريخ'),tr('المرجع'),tr('الصنف'),tr('العملية'),tr('الموقع'),tr('الكمية'),tr('رقم الدفعة'),tr('الأرقام التسلسلية')];
      data=history.filter(relevant).filter(r=>(!params.has('serial') || r.serials.includes(params.get('serial'))) &&
        (!params.has('batch') || r.batch===params.get('batch'))).reverse().map(r=>[E(r.date),ledger(r.ref),E(itemName(r.item)),E(model.TYPE[r.type]),
        E(locName(r.location)+(r.to?' ← '+locName(r.to):'')),quantity(r),E(r.batch||'—'),E(r.serials.join(' · ')||'—')]);
    } else if (serial) {
      states={available:tr('المتاح'),issued:tr('مصروف')};
      heads=[tr('الرقم التسلسلي'),tr('الصنف'),tr('رقم الدفعة'),tr('المستودع'),tr('تاريخ الاستلام'),tr('آخر حركة'),tr('الحالة')];
      data=[...serials.values()].filter(relevant).filter(r=>!params.get('status') ||
        params.get('status')===(r.location?'available':'issued')).map(r=>[
        trace(r.code,'serial'),E(itemName(r.item)),r.batch?trace(r.batch):'—',E(locName(r.location)||'—'),
        E(r.first),ledger(r.ref)+' · '+E(r.date),r.location?pill(states.available,'closed'):pill(states.issued)]);
    } else {
      const last=asOf();
      const {expiryDays}=settings();
      const status=r=>batchStatus(r,last,expiryDays);
      states={valid:tr('ساري'),soon:tr('قريب الانتهاء'),expired:tr('منتهي الصلاحية'),none:tr('غير محدد')};
      heads=[tr('رقم الدفعة'),tr('الصنف'),tr('تاريخ الإنتاج'),tr('تاريخ الانتهاء'),tr('الحالة'),tr('الرصيد'),tr('المستودعات'),tr('الإجراءات')];
      data=[...batches.values()].filter(relevant).filter(r=>(!expiry || r.qty && r.expiry) &&
        (!params.get('status') || params.get('status')===status(r))).sort((a,b)=>(a.expiry||'z').localeCompare(b.expiry||'z'))
        .map(r=>[trace(r.code),E(itemName(r.item)),E(r.manufactured),E(r.expiry||'—'),
          pill(states[status(r)],['expired','soon'].includes(status(r))?'open':'closed'),quantity(r),
          [...r.bins].filter(([,qty])=>qty).map(([loc,qty])=>E(locName(loc))+' · '+Q(qty)).join('<br>')||'—',
          btn(tr('تعديل'),'stock-tool-batch',r.code,'small')]);
    }
    if (audit) states={pending:tr('كميات بانتظار الربط')+' · '+F(remaining.size)};
    const focus=params.get('serial')||params.get('batch');
    const subtitle=audit ? focus || [params.get('item'),params.get('location')].filter(Boolean).join(' · ') : '';
    return content+panel(title+' · '+F(data.length),subtitle,filters(params,states)+
      table(heads,data,{empty:tr('لا توجد نتائج'),hint:tr('اربط الدفعة أو الأرقام التسلسلية ببند حركة مسجّلة.')}));
  }

  function documents(kind,params) {
    const bundle=kind==='bundle',quality=kind==='quality';
    const parts=new Map(model.state.materialMoves.filter(m=>m.bundle).map(m=>[movementKey(m),m]));
    const product=r=>componentLabel(parts.get(movementKey(r)))+itemName(r.item);
    const statuses={active:tr('معتمدة'),cancelled:tr('ملغاة')};
    const records=rows(kind).filter(r=>matches(params,r.code,r.ref,r.item,product(r),r.batch,r.serials,r.note,r.carrier,r.inspection) &&
      (!params.get('status') || params.get('status')===(r.cancelled?'cancelled':'active'))).sort((a,b)=>b.date.localeCompare(a.date));
    const columns=bundle?[tr('رقم الدفعة'),tr('الأرقام التسلسلية')]:quality?[tr('الفحص'),tr('النتيجة')]:[tr('عدد الطرود'),tr('الناقل')];
    const cells=r=>bundle?[r.batch?trace(r.batch):'—',E(r.serials.join(' · ')||'—')]:quality?[E(r.inspection),pill(accepted(r),r.result==='accepted'?'closed':'open')]:
      [F(r.packages),E(r.carrier||'—')];
    const actions=records.map(r=>[
      btn(r.code,'stock-tool-detail',JSON.stringify([kind,r.code]),'small ghost'),E(r.date),ledger(r.ref),E(product(r)),
      quantity(r),...cells(r),r.cancelled?pill(statuses.cancelled):pill(statuses.active,'closed'),
      r.cancelled || r.posted?'—':btn(tr('إلغاء'),'stock-tool-cancel',JSON.stringify([kind,r.code]),'small danger'),
    ]);
    const templates=quality && ui.permissions.finance()?ui.stock.link('quality-inspection-template',tr('قوالب فحص الجودة')):'';
    return header(titles()[kind],bundle?traceHint():tr('ترتبط المستندات بالحركة الأصلية دون تكرار الكمية أو التكلفة.'),create(kind)+templates+print())+
      panel(titles()[kind]+' · '+F(records.length),'',filters(params,statuses)+table(
        [tr('المرجع'),tr('التاريخ'),tr('الحركة'),tr('الصنف'),tr('الكمية'),...columns,tr('الحالة'),tr('الإجراءات')],actions,
        {empty:tr('لا توجد نتائج'),hint:''}));
  }

  function render(view,params) {
    if (view==='stock-settings') return setup();
    if (view==='stock-trace-balance') return comparison(params);
    return viewKind[view]?documents(viewKind[view],params):tracking(view,params);
  }
  function dialog(action,id,preset) {
    if (action==='stock-tool-assign') return dialog('stock-tool-bundle','',id);
    const kind=action.slice('stock-tool-'.length);
    if (kind==='cancel' || kind==='detail') {
      const [type,code]=JSON.parse(id),row=rows(type).find(r=>r.code===code);
      if (!row) return;
      if (kind==='cancel') return ui.fields.dialog(tr('إلغاء'),row.code,formHTML('stock-tool-cancel',
        [tf('reason',tr('سبب الإلغاء'))],'',attrs(row)+' data-kind="'+E(row.kind)+'"'));
      const details=[[tr('الشركة'),E(model.state.name)],[tr('المرجع'),refText(row.code)],[tr('التاريخ'),E(row.date)],
        [tr('الحركة'),E(row.ref)],[tr('الصنف'),E(itemName(row.item))],[tr('الكمية'),quantity(row)]];
      const source=model.state.materialMoves.find(m=>movementKey(m)===movementKey(row));
      if(source?.bundle) details.push([tr('حزمة المنتج'),E(source.bundle)]);
      if(type==='packing') details.push([tr('عدد الطرود'),F(row.packages)],[tr('الناقل'),E(row.carrier)]);
      if(type==='quality') details.push([tr('الفحص'),E(row.inspection)],[tr('النتيجة'),E(accepted(row))]);
      if(type==='bundle') details.push([tr('رقم الدفعة'),E(row.batch)],[tr('الأرقام التسلسلية'),E(row.serials.join(' · '))]);
      if(row.note) details.push([tr('ملاحظة / سبب الحركة'),E(row.note)]);
      if(row.cancelled) details.push([tr('سبب الإلغاء'),E(row.reason)]);
      const readings=row.readings ? table([tr('المعيار'),tr('حدود القبول'),tr('القراءات'),tr('النتيجة')],
        row.readings.map(r=>[E([r.name,r.unit].filter(Boolean).join(' · ')),E(r.expected || r.min+' – '+r.max),
          E(r.samples.join(' · ')),pill(r.accepted?tr('مقبول'):tr('مرفوض'),r.accepted?'closed':'open')])) : '';
      return ui.fields.dialog(titles()[type],row.code,`<article class="stock-paper"><h2>${E(titles()[type])}</h2>${list(details)}${readings}</article>${print()}`);
    }
    let row,fields,hint='',remaining;
    const available=m=>remaining ? remaining.get(movementKey(m)) : Math.abs(m.qty);
    const templates=kind==='quality'?rows('quality-inspection-template').filter(r=>!r.disabled):[];
    const ref=(prefix)=>({...tf('code',tr('المرجع'),id||newRef(prefix)),readOnly:!!id,maxLength:50});
    if(kind==='settings') {
      row=settings();
      fields=[sf('location',tr('مستودع الطلبات الافتراضي'),locations(),row.location,false),
        nf('expiryDays',tr('التنبيه قبل الصلاحية بالأيام'),row.expiryDays,'1'),
        flag('requireInspection',tr('اشتراط فحص الجودة قبل التعبئة'),row.requireInspection?'yes':'no')];
    } else if(kind==='batch') {
      row=rows('batch').find(r=>r.code===id);
      fields=[ref('BATCH'),sf('item',tr('الصنف'),chooseItems(),row?.item),
        df('manufactured',tr('تاريخ الإنتاج'),row?.manufactured || asOf()),df('expiry',tr('تاريخ الانتهاء'),row?.expiry,false),
        {...noteField(),value:row?.note}];
    } else {
      const {stockRecords,materialMoves}=model.state;
      remaining=kind==='bundle' ? unassignedStock(stockRecords,materialMoves)
        : kind==='packing' ? unpackedStock(stockRecords,materialMoves) : null;
      const options=materialMoves.filter(available).reverse().map(m=>[
        movementKey(m),[m.date,m.ref,m.lineNo,model.TYPE[m.type],componentLabel(m)+itemName(m.item),locName(m.location),available(m)/1000,unit(m.item)].filter(Boolean).join(' · ')]);
      if (!options.length) return ui.fields.dialog(titles()[kind],'',ui.widgets.empty(tr('لا توجد حركات مطابقة'),tr('سجّل الحركة أولًا ثم اربطها بالطلب.')));
      const initial=remaining?.get(preset);
      fields=[ref(({packing:'PK',quality:'QC',bundle:'SBB'})[kind]),nf('qty',tr('الكمية'),initial?initial/1000:'','0.001','0.001'),
        {...sf('movement',tr('بند الحركة'),options,preset),full:true}];
      if(kind==='bundle') {
        hint=tr('اختر دفعة أو أدخل رقمًا تسلسليًا لكل وحدة. استخدم طريقة التتبّع نفسها في كل حركات الدفعة.');
        fields.push(sf('batch',tr('رقم الدفعة'),rows('batch').map(r=>[r.code,r.code+' · '+itemName(r.item)]),'',false),
          {...tf('serials',tr('الأرقام التسلسلية'),'',false,tr('اكتب كل قيمة في سطر مستقل.')),type:'textarea',maxLength:16000,full:true});
      } else if(kind==='quality') {
        if (templates.length) {
          hint=tr('يُحدّد القالب النتيجة من القراءات. افصل القراءات الرقمية بفواصل، حتى عشر قراءات لكل معيار.');
          fields.push(sf('template',tr('قالب فحص الجودة'),templates.map(r=>[r.code,r.name]),'',false));
        }
        fields.push(tf('inspection',tr('الفحص')),sf('result',tr('النتيجة'),
          [['accepted',tr('مقبول')],['rejected',tr('مرفوض')]]));
        const parameters=new Set(templates.flatMap(t=>t.criteria.map(c=>c.parameter)));
        for(const param of rows('quality-inspection-parameter')) if(parameters.has(param.code))
          fields.push({...tf('reading-'+param.code,[param.name,param.unit].filter(Boolean).join(' · '),'',true,' '),maxLength:250});
      }
      else {
        if(settings().requireInspection) hint=tr('يجب قبول الكمية في فحص الجودة قبل التعبئة.');
        fields.push(nf('packages',tr('عدد الطرود'),'1','1',1),tf('carrier',tr('الناقل'),'',false));
      }
      fields.push(noteField());
    }
    const snapshot=templates.length ? {code:JSON.stringify(templates.map(t=>[t.code,t.version]))} : row;
    ui.fields.dialog(titles()[kind],hint,formHTML(action,fields,'',attrs(snapshot)));
    const form=document.getElementById(action);
    if (form?.elements.movement) {
      function updateReadings(item) {
        const select=form.elements.template;
        if (!select) return;
        const required=templates.find(r=>r.item===item);
        for(const option of select.options) {
          const template=templates.find(r=>r.code===option.value);
          option.disabled=required ? option.value!==required.code : !!template?.item;
        }
        if (required) select.value=required.code;
        else if(select.selectedOptions[0]?.disabled) select.value='';
        const current=templates.find(t=>t.code===select.value);
        const show=(input,visible)=>{ input.closest('.field').hidden=input.disabled=!visible; };
        show(form.elements.inspection,!current);
        show(form.elements.result,!current);
        for(const input of form.querySelectorAll('input[name^="reading-"]')) {
          const c=current?.criteria.find(c=>c.parameter===input.name.slice(8));
          show(input,!!c);
          if(c) input.closest('.field').querySelector('small').textContent=c.expected || c.min+' – '+c.max;
        }
      }
      const update=()=>{
        const selected=model.state.materialMoves.find(m=>movementKey(m)===form.elements.movement.value);
        if(templates.length) updateReadings(selected?.item);
        if(!selected) return;
        const batch=form.elements.batch;
        if(batch) {
          const allowed=new Set(rows('batch').filter(r=>r.item===selected.item).map(r=>r.code));
          for (const option of batch.options) option.disabled=!!option.value&&!allowed.has(option.value);
          if (batch.value && !allowed.has(batch.value)) batch.value='';
        }
        form.elements.qty.max=String(available(selected)/1000);
        const item=model.state.items.find(i=>i.code===selected.item);
        const whole=item?.wholeUnit || model.state.units.find(u=>u.code===item?.unitCode)?.wholeUnit;
        form.elements.qty.step=form.elements.qty.min=whole?'1':'0.001';
      };
      form.addEventListener('draft-restored',update);
      form.elements.template?.addEventListener('change',update);
      form.elements.movement.addEventListener('change',update);
      update();
    }
  }
  function submit(form,raw) {
    const kind=form.id.slice('stock-tool-'.length);
    const version=Number(form.dataset.version);
    if(kind==='cancel') return ui.stock.save({kind:form.dataset.kind,code:form.dataset.original,version,values:{action:'cancel',reason:raw.reason}});
    const {code,movement,...values}=raw;
    if(movement) [values.ref,values.lineNo]=JSON.parse(movement);
    if(kind==='quality' && values.template) {
      const template=rows('quality-inspection-template').find(t=>t.code===values.template);
      values.templateVersion=template.version;
      values.readings=template.criteria.map(c=>{
        const key='reading-'+c.parameter, reading=values[key];
        delete values[key];
        return {parameter:c.parameter,values:c.expected?[reading]:reading.split(/[,،]/).map(v=>v.trim())};
      });
    }
    return ui.stock.save({kind:'stock-'+kind,code:kind==='settings'?'settings':code,version,values});
  }
  function action(name,id) {
    if (name==='stock-tool-export') return comparison(new URLSearchParams(model.stockPath.split('?')[1]),true);
    return ui.dialogs.openDialog(name,id);
  }
  return {render,dialog,submit,action};
}
