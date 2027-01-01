import { stockControls } from './shared.js';
import { createCarrierDesk } from './carriers.js';
import { createPickupDesk } from './pickups.js';
import { createRouteDesk } from './routes.js';
import { createNotificationDesk } from './notifications.js';
import { createShipmentParties } from './shipment-parties.js';
import { createCarrierSettings } from './carrier-settings.js';
import { createParcelEditor } from './parcels.js';
import { countryOptions, shipmentIncoterms } from '../../../public/shipping-countries.js';
import { packingCustomer, shippingDocuments } from '../../../public/stock-party-address.js';

export function createShipping(ui) {
  const { model,format:{E,F,Q,M},i18n:{tr},widgets:{btn,header,panel,pill,table,list,itemName},
    fields:{tf,df,sf,newRef,noteField,formHTML} }=ui;
  const { rows,attrs,filters,matches,asOf }=stockControls(ui);
  const carriers=createCarrierDesk(ui);
  const pickups=createPickupDesk(ui);
  const routes=createRouteDesk(ui);
  const notifications=createNotificationDesk(ui);
  const parties=createShipmentParties(ui);
  const settings=createCarrierSettings(ui), parcelEditor=createParcelEditor(ui);
  const title = trip=>trip?tr('رحلات التسليم'):tr('الشحنات');
  const pickupTypes=()=>({self:tr('التسليم في فرع الناقل'),pickup:tr('الاستلام من المرسل')});
  const shipmentTypes=()=>({goods:tr('بضائع'),documents:tr('مستندات')});
  const record = (trip,code)=>rows(trip?'trip':'shipment').find(r=>r.code===code);
  const labels = ()=>({ready:tr('جاهزة للشحن'),planned:tr('مجدولة'),departed:tr('في الطريق'),
    delivered:tr('تم التسليم'),cancelled:tr('ملغاة')});
  const print = ()=>btn(tr('طباعة'),'stock-print','','','audit');
  const receipt=(route,ref)=>route?.receipts?.find(r=>r.shipment===ref) ??
    (route?.delivered && route.receivedBy?{date:route.delivered,receivedBy:route.receivedBy}:undefined);
  const progress=route=>'<bdi dir="ltr">'+F(route.delivered?route.refs.length:route.receipts?.length ?? 0)+' / '+F(route.refs.length)+'</bdi>';
  function related() {
    const sales=shippingDocuments(model.state);
    const slips=new Map(rows('packing').map(r=>[r.code,r]));
    const shipments=new Map(rows('shipment').map(r=>[r.code,r]));
    const byShipment=new Map();
    for (const trip of rows('trip')) if (!trip.cancelled) for (const ref of trip.refs) byShipment.set(ref,trip);
    const customer=shipment=>shipment?.deliveryParty?.name ?? packingCustomer(sales,slips.get(shipment?.refs[0])?.ref);
    const party=row=>packingCustomer(sales,row.ref);
    const status=(row,trip)=>{
      const route=trip?row:byShipment.get(row.code);
      if (!route && !row.cancelled && row.external) return carriers.statusKey(row.external);
      if (!trip && receipt(route,row.code)) return 'delivered';
      return row.cancelled?'cancelled':!route?'ready':route.delivered?'delivered':route.departed?'departed':'planned';
    };
    return {customer,party,slips,shipments,byShipment,status};
  }

  function render(view,params) {
    const trip=view==='delivery-trip', kind=trip?'trip':'shipment';
    const {customer,shipments,byShipment,status,slips}=related();
    const states=labels();
    if (trip) delete states.ready;
    else Object.assign(states,carriers.filters());
    const records=rows(kind).filter(r=>matches(params,r.code,r.refs,r.driver,r.vehicle,r.destination,r.destinationCountry,r.tracking,r.carrier,
      r.driverPhone,r.driverEmail,r.pickupParty?.name,r.pickupParty?.contact,r.pickupParty?.phone,r.pickupParty?.email,
      r.deliveryParty?.contact,r.deliveryParty?.email,r.deliveryParty?.phone,r.notificationEmail,
      ...(trip?r.refs.map(ref=>customer(shipments.get(ref))):[customer(r),r.external?.address.country,
        r.external?.shipmentId,...(r.external?.parcels ?? [r.external]).flatMap(p=>
          [p?.tracking,p?.shipmentId,p?.pickup?.pickupId,p?.pickup?.confirmation])])) &&
      (!params.get('status') || params.get('status')===status(r,trip))).sort((a,b)=>b.date.localeCompare(a.date));
    const actions=btn(trip?tr('رحلة جديدة'):tr('شحنة جديدة'),'stock-shipping-submit',kind,'primary','plus')+
      ui.stock.link(trip?'shipment':'delivery-trip',title(!trip))+ui.stock.link('packing-slip',tr('قائمة التعبئة'))+
      ui.stock.link('delivery-settings',tr('إعدادات التسليم'))+(trip?'':settings.button());
    const columns=trip?[tr('السائق'),tr('المركبة'),title(false),tr('المحطات المكتملة')]:[tr('طرف التسليم'),tr('الوجهة'),tr('الناقل'),tr('رقم التتبع'),
      tr('عدد الطرود'),tr('تكلفة الشحن التقديرية'),tr('رحلة تسليم')];
    const data=records.map(r=>{
      const route=byShipment.get(r.code);
      const stage=status(r,trip);
      const details=trip?[E(r.driver),E(r.vehicle),r.refs.map(E).join(' · '),progress(r)]:
        [E(customer(r)),E([r.destination,r.destinationCountry].filter(Boolean).join(' · ')),E(r.carrier),E(r.tracking||'—'),
          F(r.external?.parcels?.length ?? (r.external?1:r.packages ?? r.parcel?.packages ??
            r.refs.reduce((n,ref)=>n+(slips.get(ref)?.packages || 0),0))),
          r.shipping?M(r.shipping.amount):'—',E(route?.code||'—')];
      const action=(key,label,style='')=>btn(label,'stock-shipping-'+key,JSON.stringify([kind,r.code]),'small '+style);
      let next=trip && stage==='planned'?action('dispatch',tr('انطلاق الرحلة'),'primary'):'';
      if (trip && stage==='departed') {
        next=action('deliverstop',tr('تأكيد تسليم شحنة'),'primary');
        if (r.refs.length>1 && !r.receipts?.length) next+=action('deliver',tr('تسليم الرحلة كاملة'));
      }
      const remote=!trip && !r.cancelled && !route;
      const cancel=(trip?stage==='planned':remote && !carriers.active(r))?action('cancel',tr('إلغاء'),'danger'):'';
      const controls=(trip?routes.actions(r):'')+next+(remote?carriers.actions(r)+pickups.actions(r):'')+notifications.actions(r)+cancel;
      return [action('detail',r.code,'ghost'),E(r.date),...details,pill(states[stage],stage==='delivered'?'closed':'neutral'),controls||'—'];
    });
    const connection=model.state.shippingConnection;
    const info=trip?'':`<p class="stock-carrier-info">EasyPost · ${E(connection?carriers.environment(connection.environment)+' · '+
      (connection.autoTracking?tr('تتبّع تلقائي كل 15 دقيقة'):tr('تتبّع يدوي')):
      tr('لم يُفعّل ربط شركات الشحن لهذه المزرعة.'))}</p>`;
    return header(title(trip),model.state.name,actions)+panel(title(trip)+' · '+F(data.length),
      trip?tr('تضم الرحلة شحنة واحدة أو أكثر بترتيب محطات التسليم.'):tr('اجمع قوائم التعبئة أو أنشئ شحنة مستقلة بين طرفين.'),
      info+filters(params,states)+table([tr('المرجع'),tr('التاريخ'),...columns,tr('الحالة'),tr('الإجراءات')],data,
        {empty:tr('لا توجد نتائج'),hint:''}));
  }

  function detail(trip,row) {
    const {customer,shipments,slips,status,byShipment}=related();
    const route=trip?row:byShipment.get(row.code);
    const facts=[[tr('الشركة'),E(model.state.name)],[tr('المرجع'),E(row.code)],[tr('التاريخ'),E(row.date)],
      [tr('الحالة'),E((trip?labels():{...labels(),...carriers.filters()})[status(row,trip)])]];
    if (!trip) facts.push([tr('طرف التسليم'),E(customer(row))],[tr('الوجهة'),E(row.destination)],
      [tr('الناقل'),E(row.carrier)],[tr('رقم التتبع'),E(row.tracking||'—')]);
    if (row.destinationCountry) facts.push([tr('دولة الوجهة'),E(row.destinationCountry)]);
    if (row.notificationEmail) facts.push([tr('بريد إشعارات الشحنة'),'<bdi dir="ltr">'+E(row.notificationEmail)+'</bdi>']);
    if (row.pickupType) facts.push([tr('طريقة تسليم الشحنة للناقل'),E(pickupTypes()[row.pickupType])]);
    if (row.shipmentType) facts.push([tr('نوع الشحنة'),E(shipmentTypes()[row.shipmentType])]);
    if (row.contentDescription) facts.push([tr('وصف المحتويات'),E(row.contentDescription)]);
    if (row.pallets!==undefined) facts.push([tr('منصات تحميل'),E(row.pallets?tr('نعم'):tr('لا'))]);
    if (row.incoterm) facts.push([tr('شرط التجارة الدولية'),E(row.incoterm)]);
    if (row.valueOfGoods!==undefined) facts.push([tr('قيمة البضائع'),M(row.valueOfGoods)]);
    if (row.parcel) facts.push([tr('قالب الطرد'),E(row.parcel.name)],[tr('عدد الطرود'),F(row.parcel.packages)],
      [tr('وزن الشحنة'),Q(row.parcel.totalWeight)+' '+E(tr('كجم'))]);
    if (row.parcels) facts.push([tr('عدد الطرود'),F(row.packages)],[tr('وزن الشحنة'),Q(row.totalWeight)+' '+E(tr('كجم'))]);
    if (row.pickupDate) facts.push([tr('موعد الاستلام المخطط'),'<bdi dir="ltr">'+E(row.pickupDate+' · '+row.pickupFrom+' – '+row.pickupTo)+'</bdi>']);
    if (row.shipping) {
      facts.push([tr('قاعدة الشحن'),E(row.shipping.name)],[tr('تكلفة الشحن التقديرية'),M(row.shipping.amount)]);
      if (row.shipping.basis==='net' && !row.standalone) facts.push([tr('صافي المبيعات'),M(row.shipping.value)]);
    }
    if (route) facts.push([tr('رحلة تسليم'),E(route.code)],[tr('السائق'),E(route.driver)],[tr('المركبة'),E(route.vehicle)]);
    if (route?.driverPhone) facts.push([tr('هاتف السائق'),'<bdi dir="ltr">'+E(route.driverPhone)+'</bdi>']);
    if (route?.driverEmail) facts.push([tr('بريد السائق'),E(route.driverEmail)]);
    const eta=!trip && route?.route?.stops.find(stop=>stop.shipment===row.code)?.estimatedArrival;
    if (eta) facts.push([tr('الوصول المتوقع بتوقيت الرياض'),'<bdi dir="ltr">'+E(eta.slice(0,16).replace('T',' '))+'</bdi>']);
    if (route?.stopDelay) facts.push([tr('مدة التوقف بالدقائق'),F(route.stopDelay)],
      [tr('إجمالي دقائق التوقف'),F(route.stopDelay*route.refs.length)]);
    if (route?.instructions) facts.push([tr('تعليمات التسليم'),E(route.instructions)]);
    if (route?.departed) facts.push([tr('انطلاق الرحلة'),E(route.departed)]);
    if (trip) facts.push([tr('المحطات المكتملة'),progress(route)]);
    const delivered=trip?route.delivered && {date:route.delivered,receivedBy:route.receivedBy}:receipt(route,row.code);
    if (delivered) {
      facts.push([tr('تم التسليم'),E(delivered.date)]);
      if (delivered.deliveryTime) facts.push([tr('وقت التسليم بتوقيت الرياض'),E(delivered.deliveryTime)]);
      if (delivered.receivedBy) facts.push([tr('مستلم الشحنة'),E(delivered.receivedBy)]);
    }
    if (row.note) facts.push([tr('ملاحظة'),E(row.note)]);
    if (row.cancelled) facts.push([tr('سبب الإلغاء'),E(row.reason)]);
    const detailRows=trip?
      table([tr('الترتيب'),tr('شحنة'),tr('طرف التسليم'),tr('الوجهة'),tr('تم التسليم'),tr('وقت التسليم بتوقيت الرياض'),tr('مستلم الشحنة')],row.refs.map((ref,i)=>{
        const stop=shipments.get(ref),proof=receipt(row,ref);
        return [F(i+1),E(ref),E(customer(stop)),E(stop?.destination),E(proof?.date || '—'),
          E(proof?.deliveryTime || '—'),E(proof?.receivedBy || '—')];
      })):
      row.standalone?'':table([tr('قائمة التعبئة'),tr('الفاتورة'),tr('الصنف'),tr('الكمية'),tr('عدد الطرود')],row.refs.map(ref=>{
        const slip=slips.get(ref);
        return [E(ref),E(slip?.ref),E(itemName(slip?.item)),Q(slip?.qty),F(slip?.packages)];
      }));
    const parcels=row.parcels?table([tr('عدد الطرود'),tr('أبعاد الطرد (سم)'),tr('الوزن (كجم)')],
      row.parcels.map(p=>[F(p.count),'<bdi dir="ltr">'+E([p.length,p.width,p.height].join(' × '))+'</bdi>',E(p.weight)])):'';
    ui.fields.dialog(title(trip),row.code,`<article class="stock-paper"><h2>${E(title(trip))}</h2>${list(facts)}
      ${trip?routes.details(row):parties.details(row)}${parcels}${carriers.details(row.external,row.trackingSchedule)}
      ${pickups.details(row)}${detailRows}${notifications.details(row)}</article>${print()}`);
  }

  function shipmentFields() {
    const fields=[
      sf('pickupType',tr('طريقة تسليم الشحنة للناقل'),Object.entries(pickupTypes()),'',false),
      sf('shipmentType',tr('نوع الشحنة'),Object.entries(shipmentTypes()),'',false),
      sf('incoterm',tr('شرط التجارة الدولية'),shipmentIncoterms.map(code=>[code,code]),'',false),
      sf('pallets',tr('منصات تحميل'),[['yes',tr('نعم')],['no',tr('لا')]],'',false),
      {...tf('contentDescription',tr('وصف المحتويات'),'',false),full:true,maxLength:255},
    ];
    return `<details class="shipment-review"><summary>${E(tr('بيانات الشحنة'))}</summary>
      <fieldset class="form-grid">${fields.map(ui.fields.field).join('')}</fieldset></details>`;
  }

  function bindShipment(form) {
    const {pickupType,pickupDate,pickupFrom,pickupTo}=form.elements;
    const togglePickup=()=>{
      for (const control of [pickupDate,pickupFrom,pickupTo])
        control.closest('.field').hidden=control.disabled=pickupType.value==='self';
    };
    pickupType.addEventListener('change',togglePickup);
    form.addEventListener('draft-restored',togglePickup);
    togglePickup();
    const {rule,destinationCountry:country}=form.elements;
    if (!country) return;
    const update=()=>{
      const allowed=rows('shipping-rule').find(r=>r.code===rule.value)?.countries ?? [];
      country.closest('.field').hidden=country.disabled=!allowed.length;
      for (const option of country.options) {
        option.hidden=option.disabled=!!option.value && !allowed.includes(option.value);
      }
      if (!allowed.includes(country.value)) country.value=allowed.length===1?allowed[0]:'';
    };
    rule.addEventListener('change',update);
    form.addEventListener('draft-restored',update);
    update();
  }

  function dialog(name,id) {
    const action=name.slice('stock-shipping-'.length);
    if (action==='settings') return settings.dialog();
    if (action==='route') return routes.dialog(name,id);
    if (action==='notifications') return notifications.dialog(name,id);
    if (action.startsWith('carrier-')) return carriers.dialog(name,id);
    if (action.startsWith('pickup-')) return pickups.dialog(name,id);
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
      if (trip && !available.length) return ui.fields.dialog(title(trip),'',ui.widgets.empty(tr('لا توجد نتائج'),tr('أنشئ شحنة أولًا.')));
      if (!trip && !available.length) hint=tr('شحنة مستقلة دون قوائم تعبئة');
      fields.unshift({...tf('code',tr('المرجع'),newRef(trip?'TRIP':'SHIP')),maxLength:50});
      if (trip) fields.push(tf('driver',tr('السائق')),tf('vehicle',tr('المركبة')),
        {...tf('driverPhone',tr('هاتف السائق'),'',false),type:'tel',maxLength:32},
        {...tf('driverEmail',tr('بريد السائق'),'',false),type:'email'});
      else {
        const defaults=rows('delivery-settings')[0];
        const parcels=rows('shipment-parcel-template').map(r=>[r.code,r.name+' · '+r.weight/1000+' '+tr('كجم')]);
        const rules=rows('shipping-rule').filter(r=>!r.disabled).map(r=>[r.code,r.name]);
        if (model.state.shippingConnection) fields.push(ui.fields.flag('externalBooking',tr('الحجز عبر EasyPost')));
        fields.push(tf('carrier',tr('الناقل'),defaults?.carrier),tf('tracking',tr('رقم التتبع'),'',defaults?.requireTracking ?? false),
          tf('destination',tr('الوجهة')));
        if (parcels.length) fields.push(sf('parcel',tr('قالب الطرد'),parcels,defaults?.parcel,false));
        if (rules.length) fields.push(sf('rule',tr('قاعدة الشحن'),rules,defaults?.rule,false));
        if (rows('shipping-rule').some(r=>!r.disabled && r.countries?.length))
          fields.push(sf('destinationCountry',tr('دولة الوجهة'),countryOptions(ui.i18n.locale())));
        fields.push({...df('pickupDate',tr('موعد الاستلام المخطط'),'',false),min:ui.format.today(),full:true},
          {...tf('pickupFrom',tr('من الساعة'),'',false),type:'time'},
          {...tf('pickupTo',tr('إلى الساعة'),'',false),type:'time'});
      }
      fields.push(noteField());
      extra=`<div class="stock-stops">${available.map(r=>{
        const value=trip?[r.code,customer(r),r.destination]:[r.code,party(r),r.ref,itemName(r.item),F(r.packages)+' '+tr('طرود')];
        return `<label><input name="target-${E(r.code)}" data-target="${E(r.code)}" ${trip?'type="number" min="1" max="100" step="1"':'type="checkbox"'}><span>${E(value.join(' · '))}</span></label>`;
      }).join('')}</div>`;
      if (!trip) extra=parties.html(!!available.length)+shipmentFields()+extra+parcelEditor.html();
    } else if (action==='cancel') fields.push(tf('reason',tr('سبب الإلغاء')));
    else if (action==='deliver' || action==='deliverstop') {
      if (!trip || !row?.departed || row.delivered || row.cancelled) return;
      Object.assign(fields[0],{min:row.departed,max:ui.format.today()});
      if (action==='deliverstop') {
        const {customer,shipments}=related();
        const stops=row.refs.flatMap((ref,i)=>{
          const stop=shipments.get(ref);
          return receipt(row,ref)?[]:[[ref,[F(i+1),ref,customer(stop),stop?.destination].join(' · ')]];
        });
        if (!stops.length) return;
        const time=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date());
        fields.unshift({...sf('shipment',tr('شحنة'),stops,stops.length===1?stops[0][0]:''),full:true});
        fields.push({...tf('deliveryTime',tr('وقت التسليم بتوقيت الرياض'),time),type:'time'});
        extra='<p class="caption">'+E(tr('يُغلق النظام الرحلة تلقائيًا عند تسليم آخر شحنة.'))+'</p>';
      } else if (row.receipts?.length) return;
      fields.push({...tf('receivedBy',tr('مستلم الشحنة')),full:action==='deliverstop'});
    }
    const captions={dispatch:tr('انطلاق الرحلة'),deliver:tr('تسليم الرحلة كاملة'),deliverstop:tr('تأكيد تسليم شحنة'),cancel:tr('إلغاء')};
    const snapshot=action==='submit'?{code:JSON.stringify(['delivery-settings','shipping-rule','shipment-parcel-template']
      .flatMap(type=>rows(type).map(item=>[type,item.code,item.version])))}:row;
    const meta=attrs(snapshot)+' data-kind="stock-'+kind+'"';
    ui.fields.dialog(captions[action]??title(trip),hint||code,formHTML(name,fields,extra,meta));
    if (action==='submit' && !trip) {
      const form=document.getElementById(name);
      parcelEditor.mount(form);
      bindShipment(form);
      parties.mount(form);
    }
    if (action==='submit' && !trip && model.state.shippingConnection) {
      const f=document.getElementById(name).elements;
      f.externalBooking.addEventListener('change',()=>{
        const external=f.externalBooking.value==='yes';
        for (const control of [f.carrier,f.tracking]) control.disabled=external;
      });
    }
  }
  function submit(form,raw,submitter) {
    if (form.id==='stock-shipping-route') return routes.submit(form,raw);
    if (form.id==='stock-shipping-notifications') return notifications.submit(form,raw);
    if (form.id.startsWith('stock-shipping-pickup-')) return pickups.submit(form,raw);
    if (form.id==='stock-shipping-settings') return settings.submit(form,raw,submitter);
    const {kind,original,version}=form.dataset;
    const action=form.id.slice('stock-shipping-'.length);
    if (action.startsWith('carrier-')) return carriers.submit(form,raw);
    const values={...raw,action};
    if (action==='submit') {
      delete values.code;
      const inputs=[...form.querySelectorAll('[data-target]')];
      for (const field of inputs) delete values[field.name];
      const trip=kind==='stock-trip';
      if (!trip) {
        parties.read(form,values);
        const parts=parcelEditor.read(form);
        if (parts.length) { values.parcels=parts; delete values.parcel; }
        if (values.pallets) values.pallets=values.pallets==='yes';
        else delete values.pallets;
        for (const key of ['pickupDate','pickupFrom','pickupTo']) if (!values[key]) delete values[key];
      }
      if (values.externalBooking==='yes') Object.assign(values,{externalBooking:true,carrier:'EasyPost',tracking:''});
      else delete values.externalBooking;
      if (values.rule) values.ruleVersion=rows('shipping-rule').find(r=>r.code===values.rule)?.version;
      if (values.parcel) values.parcelVersion=rows('shipment-parcel-template').find(r=>r.code===values.parcel)?.version;
      const selected=inputs.filter(field=>trip?!!field.value:field.checked);
      if (trip) selected.sort((a,b)=>a.valueAsNumber-b.valueAsNumber);
      if ((!selected.length && !values.standalone) || (trip && new Set(selected.map(f=>f.valueAsNumber)).size!==selected.length)) {
        form.querySelector('.form-error').textContent=tr('اختر مستندًا واحدًا على الأقل وتجنّب تكرار ترتيب التوقف.');
        return;
      }
      values.refs=selected.map(f=>f.dataset.target);
    }
    return ui.stock.save({kind,code:action==='submit'?raw.code:original,version:Number(version),values});
  }
  return {render,dialog,submit,action:(name,id)=>ui.dialogs.openDialog(name,id)};
}
