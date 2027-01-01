import { stockControls } from './shared.js';
import { createCarrierDesk } from './carriers.js';

export function createShipping(ui) {
  const { model,format:{E,F,Q,M},i18n:{tr},widgets:{btn,header,panel,pill,table,list,itemName},
    fields:{tf,df,sf,newRef,noteField,formHTML} }=ui;
  const { rows,attrs,filters,matches,asOf }=stockControls(ui);
  const carriers=createCarrierDesk(ui);
  const title = trip=>trip?tr('رحلات التسليم'):tr('الشحنات');
  const record = (trip,code)=>rows(trip?'trip':'shipment').find(r=>r.code===code);
  const labels = ()=>({ready:tr('جاهزة للشحن'),planned:tr('مجدولة'),departed:tr('في الطريق'),
    delivered:tr('تم التسليم'),cancelled:tr('ملغاة')});
  const print = ()=>btn(tr('طباعة'),'stock-print','','','audit');
  function related() {
    const sales=new Map(model.state.events.filter(r=>r.type==='sale').map(r=>[r.ref,r.party]));
    const slips=new Map(rows('packing').map(r=>[r.code,r]));
    const shipments=new Map(rows('shipment').map(r=>[r.code,r]));
    const byShipment=new Map();
    for (const trip of rows('trip')) if (!trip.cancelled) for (const ref of trip.refs) byShipment.set(ref,trip);
    const customer=shipment=>sales.get(slips.get(shipment?.refs[0])?.ref);
    const party=row=>sales.get(row.ref);
    const status=(row,trip)=>{
      const route=trip?row:byShipment.get(row.code);
      if (!route && !row.cancelled && row.external) return carriers.statusKey(row.external);
      return row.cancelled?'cancelled':!route?'ready':route.delivered?'delivered':route.departed?'departed':'planned';
    };
    return {customer,party,slips,shipments,byShipment,status};
  }

  function render(view,params) {
    const trip=view==='delivery-trip', kind=trip?'trip':'shipment';
    const {customer,shipments,byShipment,status}=related();
    const states=labels();
    if (trip) delete states.ready;
    else Object.assign(states,carriers.filters());
    const records=rows(kind).filter(r=>matches(params,r.code,r.refs,r.driver,r.vehicle,r.destination,r.tracking,r.carrier,
      ...(trip?r.refs.map(ref=>customer(shipments.get(ref))):[customer(r)])) &&
      (!params.get('status') || params.get('status')===status(r,trip))).sort((a,b)=>b.date.localeCompare(a.date));
    const actions=btn(trip?tr('رحلة جديدة'):tr('شحنة جديدة'),'stock-shipping-submit',kind,'primary','plus')+
      ui.stock.link(trip?'shipment':'delivery-trip',title(!trip))+ui.stock.link('packing-slip',tr('قائمة التعبئة'))+
      ui.stock.link('delivery-settings',tr('إعدادات التسليم'));
    const columns=trip?[tr('السائق'),tr('المركبة'),title(false)]:[tr('العميل'),tr('الوجهة'),tr('الناقل'),tr('رقم التتبع'),
      tr('تكلفة الشحن التقديرية'),tr('رحلة تسليم')];
    const data=records.map(r=>{
      const route=byShipment.get(r.code);
      const stage=status(r,trip);
      const details=trip?[E(r.driver),E(r.vehicle),r.refs.map(E).join(' · ')]:
        [E(customer(r)),E(r.destination),E(r.carrier),E(r.tracking||'—'),r.shipping?M(r.shipping.amount):'—',E(route?.code||'—')];
      const action=(key,label,style='')=>btn(label,'stock-shipping-'+key,JSON.stringify([kind,r.code]),'small '+style);
      const next=trip && stage==='planned'?action('dispatch',tr('انطلاق الرحلة'),'primary'):
        trip && stage==='departed'?action('deliver',tr('تأكيد التسليم'),'primary'):'';
      const remote=!trip && !r.cancelled && !route;
      const cancel=(trip?stage==='planned':remote && !carriers.active(r))?action('cancel',tr('إلغاء'),'danger'):'';
      const controls=next+(remote?carriers.actions(r):'')+cancel;
      return [action('detail',r.code,'ghost'),E(r.date),...details,pill(states[stage],stage==='delivered'?'closed':'neutral'),controls||'—'];
    });
    const connection=model.state.shippingConnection;
    const info=trip?'':`<p class="stock-carrier-info">EasyPost · ${E(connection?carriers.environment(connection.environment):
      tr('للحجز الخارجي، اضبط اتصال شركة الشحن لهذه المزرعة على الخادم.'))}</p>`;
    return header(title(trip),model.state.name,actions)+panel(title(trip)+' · '+F(data.length),
      trip?tr('تضم الرحلة شحنة واحدة أو أكثر بترتيب محطات التسليم.'):tr('اجمع قوائم التعبئة لعميل واحد في شحنة.'),
      info+filters(params,states)+table([tr('المرجع'),tr('التاريخ'),...columns,tr('الحالة'),tr('الإجراءات')],data,
        {empty:tr('لا توجد نتائج'),hint:''}));
  }

  function detail(trip,row) {
    const {customer,shipments,slips,status,byShipment}=related();
    const route=trip?row:byShipment.get(row.code);
    const facts=[[tr('الشركة'),E(model.state.name)],[tr('المرجع'),E(row.code)],[tr('التاريخ'),E(row.date)],
      [tr('الحالة'),E((trip?labels():{...labels(),...carriers.filters()})[status(row,trip)])]];
    if (!trip) facts.push([tr('العميل'),E(customer(row))],[tr('الوجهة'),E(row.destination)],
      [tr('الناقل'),E(row.carrier)],[tr('رقم التتبع'),E(row.tracking||'—')]);
    if (row.parcel) facts.push([tr('قالب الطرد'),E(row.parcel.name)],[tr('عدد الطرود'),F(row.parcel.packages)],
      [tr('وزن الشحنة'),Q(row.parcel.totalWeight)+' '+E(tr('كجم'))]);
    if (row.shipping) {
      facts.push([tr('قاعدة الشحن'),E(row.shipping.name)],[tr('تكلفة الشحن التقديرية'),M(row.shipping.amount)]);
      if (row.shipping.basis==='net') facts.push([tr('صافي المبيعات'),M(row.shipping.value)]);
    }
    if (route) facts.push([tr('رحلة تسليم'),E(route.code)],[tr('السائق'),E(route.driver)],[tr('المركبة'),E(route.vehicle)]);
    if (route?.stopDelay) facts.push([tr('مدة التوقف بالدقائق'),F(route.stopDelay)],
      [tr('إجمالي دقائق التوقف'),F(route.stopDelay*route.refs.length)]);
    if (route?.instructions) facts.push([tr('تعليمات التسليم'),E(route.instructions)]);
    if (route?.departed) facts.push([tr('انطلاق الرحلة'),E(route.departed)]);
    if (route?.delivered) facts.push([tr('تم التسليم'),E(route.delivered)],[tr('مستلم الشحنة'),E(route.receivedBy)]);
    if (row.note) facts.push([tr('ملاحظة'),E(row.note)]);
    if (row.cancelled) facts.push([tr('سبب الإلغاء'),E(row.reason)]);
    const detailRows=trip?
      table([tr('الترتيب'),tr('شحنة'),tr('العميل'),tr('الوجهة')],row.refs.map((ref,i)=>{
        const stop=shipments.get(ref);
        return [F(i+1),E(ref),E(customer(stop)),E(stop?.destination)];
      })):
      table([tr('قائمة التعبئة'),tr('الفاتورة'),tr('الصنف'),tr('الكمية'),tr('عدد الطرود')],row.refs.map(ref=>{
        const slip=slips.get(ref);
        return [E(ref),E(slip?.ref),E(itemName(slip?.item)),Q(slip?.qty),F(slip?.packages)];
      }));
    ui.fields.dialog(title(trip),row.code,`<article class="stock-paper"><h2>${E(title(trip))}</h2>${list(facts)}${carriers.details(row.external)}${detailRows}</article>${print()}`);
  }

  function dialog(name,id) {
    const action=name.slice('stock-shipping-'.length);
    if (action.startsWith('carrier-')) return carriers.dialog(name,id);
    const [kind,code]=action==='submit'?[id]:JSON.parse(id);
    const trip=kind==='trip', row=code && record(trip,code);
    if (code && !row) return;
    if (action==='detail') return detail(trip,row);
    const fields=[df('date',tr('التاريخ'),asOf())];
    let extra='',hint='';
    if (action==='submit') {
      const {customer,party}=related();
      const used=new Set(rows(kind).filter(r=>!r.cancelled).flatMap(r=>r.refs));
      const available=rows(trip?'shipment':'packing').filter(r=>!r.cancelled && !used.has(r.code) &&
        !(trip && (r.externalBooking || carriers.active(r))));
      hint=trip?tr('حدّد ترتيب التوقف لكل شحنة واترك البقية فارغة.'):tr('اجمع قوائم التعبئة لعميل واحد في شحنة.');
      if (!available.length) return ui.fields.dialog(title(trip),'',ui.widgets.empty(tr('لا توجد نتائج'),
        trip?tr('أنشئ شحنة أولًا.'):tr('أنشئ قائمة تعبئة أولًا.')));
      fields.unshift({...tf('code',tr('المرجع'),newRef(trip?'TRIP':'SHIP')),maxLength:50});
      if (trip) fields.push(tf('driver',tr('السائق')),tf('vehicle',tr('المركبة')));
      else {
        const settings=rows('delivery-settings')[0];
        const parcels=rows('shipment-parcel-template').map(r=>[r.code,r.name+' · '+r.weight/1000+' '+tr('كجم')]);
        const rules=rows('shipping-rule').filter(r=>!r.disabled).map(r=>[r.code,r.name]);
        if (model.state.shippingConnection) fields.push(ui.fields.flag('externalBooking',tr('الحجز عبر EasyPost')));
        fields.push(tf('carrier',tr('الناقل'),settings?.carrier),tf('tracking',tr('رقم التتبع'),'',settings?.requireTracking ?? false),
          tf('destination',tr('الوجهة')));
        if (parcels.length) fields.push(sf('parcel',tr('قالب الطرد'),parcels,settings?.parcel,false));
        if (rules.length) fields.push(sf('rule',tr('قاعدة الشحن'),rules,settings?.rule,false));
      }
      fields.push(noteField());
      extra=`<div class="stock-stops">${available.map(r=>{
        const value=trip?[r.code,customer(r),r.destination]:[r.code,party(r),r.ref,itemName(r.item),F(r.packages)+' '+tr('طرود')];
        return `<label><input name="target-${E(r.code)}" data-target="${E(r.code)}" ${trip?'type="number" min="1" max="100" step="1"':'type="checkbox"'}><span>${E(value.join(' · '))}</span></label>`;
      }).join('')}</div>`;
    } else if (action==='cancel') fields.push(tf('reason',tr('سبب الإلغاء')));
    else if (action==='deliver') fields.push(tf('receivedBy',tr('مستلم الشحنة')));
    const captions={dispatch:tr('انطلاق الرحلة'),deliver:tr('تأكيد التسليم'),cancel:tr('إلغاء')};
    const snapshot=action==='submit'?{code:JSON.stringify(['delivery-settings','shipping-rule','shipment-parcel-template']
      .flatMap(type=>rows(type).map(item=>[type,item.code,item.version])))}:row;
    const meta=attrs(snapshot)+' data-kind="stock-'+kind+'"';
    ui.fields.dialog(captions[action]??title(trip),hint||code,formHTML(name,fields,extra,meta));
    if (action==='submit' && !trip && model.state.shippingConnection) {
      const f=document.getElementById(name).elements;
      f.externalBooking.addEventListener('change',()=>{
        const external=f.externalBooking.value==='yes';
        for (const control of [f.carrier,f.tracking]) control.disabled=external;
      });
    }
  }
  function submit(form,raw) {
    const {kind,original,version}=form.dataset;
    const action=form.id.slice('stock-shipping-'.length);
    if (action.startsWith('carrier-')) return carriers.submit(form,raw);
    const values={...raw,action};
    if (action==='submit') {
      delete values.code;
      const inputs=[...form.querySelectorAll('[data-target]')];
      for (const field of inputs) delete values[field.name];
      const trip=kind==='stock-trip';
      if (values.externalBooking==='yes') Object.assign(values,{externalBooking:true,carrier:'EasyPost',tracking:''});
      else delete values.externalBooking;
      if (values.rule) values.ruleVersion=rows('shipping-rule').find(r=>r.code===values.rule)?.version;
      if (values.parcel) values.parcelVersion=rows('shipment-parcel-template').find(r=>r.code===values.parcel)?.version;
      const selected=inputs.filter(field=>trip?!!field.value:field.checked);
      if (trip) selected.sort((a,b)=>a.valueAsNumber-b.valueAsNumber);
      if (!selected.length || (trip && new Set(selected.map(f=>f.valueAsNumber)).size!==selected.length)) {
        form.querySelector('.form-error').textContent=tr('اختر مستندًا واحدًا على الأقل وتجنّب تكرار ترتيب التوقف.');
        return;
      }
      values.refs=selected.map(f=>f.dataset.target);
    }
    return ui.stock.save({kind,code:action==='submit'?raw.code:original,version:Number(version),values});
  }
  return {render,dialog,submit,action:(name,id)=>ui.dialogs.openDialog(name,id)};
}
