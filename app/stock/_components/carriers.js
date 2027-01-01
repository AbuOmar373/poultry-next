import { stockControls } from './shared.js';
import { countryOptions } from '../../../public/shipping-countries.js';
import { createParcelEditor } from './parcels.js';
import { partyAddress } from '../../../public/stock-party-address.js';

const prefix='stock-shipping-carrier-';
const active=row=>['buying','booked','refunding'].includes(row.external?.status);

export function createCarrierDesk(ui) {
  const {model,format:{E},i18n:{tr},fields:{tf,sf,formHTML},widgets:{btn,list,table}}=ui;
  const {attrs,rows}=stockControls(ui);
  const editor=createParcelEditor(ui);
  const pieces=ext=>ext.parcels ?? [ext.parcel];
  const total=ext=>pieces(ext).reduce((sum,p)=>sum+Math.round(p.weight*1000),0)/1000;
  const connection=()=>model.state.shippingConnection;
  const environment=env=>env==='test'?tr('بيئة اختبار'):tr('حجز فعلي');
  const amount=r=>r.amount+' '+r.currency;
  const service=r=>r.carrier+' · '+r.service+' · '+amount(r);
  const stages=()=>({quoted:tr('عروض الشحن'),buying:tr('بانتظار تأكيد الحجز'),booked:tr('تم الحجز'),
    refunding:tr('طلب استرداد قيد المراجعة'),refunded:tr('تم الاسترداد')});
  const tracking=()=>({pre_transit:tr('جاهزة للشحن'),in_transit:tr('في الطريق'),out_for_delivery:tr('خرجت للتسليم'),
    delivered:tr('تم التسليم'),available_for_pickup:tr('جاهزة للاستلام'),return_to_sender:tr('إرجاع إلى المرسل'),
    failure:tr('تعذّر التسليم'),unknown:tr('غير معروف'),partial:tr('حالات تتبّع مختلفة'),
    cancelled:tr('ألغى الناقل التتبّع'),error:tr('خطأ في التتبّع')});
  const hasTracking=ext=>ext.status==='booked' && Object.hasOwn(tracking(),ext.trackingStatus) && ext.trackingStatus!=='unknown';
  const status=ext=>hasTracking(ext)?tracking()[ext.trackingStatus]:stages()[ext.status];
  const statusKey=ext=>hasTracking(ext)
    ? ({pre_transit:'ready',in_transit:'departed',cancelled:'carrier-cancelled'})[ext.trackingStatus] || ext.trackingStatus : ext.status;
  const filters=()=>Object.fromEntries(rows('shipment').filter(row=>!row.cancelled && row.external)
    .map(row=>[statusKey(row.external),status(row.external)]));
  const compatible=ext=>connection() && connection().environment===ext.environment;
  const refundable=ext=>ext.status==='booked' && (ext.parcels?ext.parcels.some(refundable):
    !['scheduled','buying','canceling'].includes(ext.pickup?.status) &&
    !['in_transit','out_for_delivery','delivered','available_for_pickup','return_to_sender'].includes(ext.trackingStatus));
  function actions(row) {
    if (!connection()) return '';
    const ext=row.external;
    if ((ext?.parcels ?? [ext]).some(p=>['buying','canceling'].includes(p?.pickup?.status))) return '';
    const button=(action,label,style='')=>btn(label,prefix+action,row.code,'small '+style);
    if (active(row)) return compatible(ext)?button('sync',tr('تحديث التتبع'))+
      (refundable(ext)?button('refund',tr('طلب استرداد')):''):'';
    const rates=ext?.status==='quoted' && compatible(ext)?button('buy',tr('عروض الشحن'),'primary'):'';
    return rates+button('quote',rates?tr('تحديث العروض'):tr('طلب عروض الشحن'));
  }
  const time=iso=>'<bdi dir="ltr">'+E(iso.replace('T',' ').slice(0,16)+' UTC')+'</bdi>';
  function details(ext,schedule) {
    if (!ext) return '';
    const address=ext.address;
    const facts=[['EasyPost',E(environment(ext.environment))],[tr('حالة الشحن'),E(status(ext))],
      [tr('مرجع شركة الشحن'),E(ext.shipmentId)],[tr('مستلم الشحنة'),E(ext.address.name)],
      [tr('الوجهة'),'<bdi>'+E([address.street1,address.street2,address.city,address.state,address.zip,address.country].filter(Boolean).join(' · '))+'</bdi>'],
      [tr('عدد الطرود'),E(pieces(ext).length)],[tr('الوزن (كجم)'),E(total(ext))],
      [tr('آخر تحديث'),time(ext.updatedAt)]];
    if (schedule?.lastSuccess) facts.push([tr('آخر مزامنة تلقائية ناجحة'),time(schedule.lastSuccess)]);
    if (schedule?.failed && schedule.lastAttempt) facts.push([tr('تعذّرت المزامنة التلقائية'),time(schedule.lastAttempt)]);
    if (schedule?.nextCheckAt) facts.push([tr('الفحص التالي'),time(schedule.nextCheckAt)]);
    if (ext.selected) facts.push([tr('الخدمة'),E(service(ext.selected))]);
    if (ext.refundStatus==='rejected') facts.push([tr('طلب استرداد'),E(tr('مرفوض'))]);
    return list(facts)+labels(ext);
  }
  function history(item) {
    const eta=item.trackingStatus!=='delivered' && item.estimatedDelivery;
    const scans=item.trackingDetails;
    return (eta?`<span>${E(tr('التسليم المتوقع'))} · ${time(eta)}</span>`:'')+
      (item.signedBy?`<span>${E(tr('توقيع المستلم'))} · <bdi>${E(item.signedBy)}</bdi></span>`:'')+
      (scans?.length?`<details class="shipment-review shipment-history">
        <summary>${E(tr('سجل التتبّع'))} · ${time(scans[0].at)}</summary>${
          table([tr('الوقت'),tr('الحالة'),tr('الموقع'),tr('التفاصيل')],scans.map(s=>
            [time(s.at),E(tracking()[s.status] || tracking().unknown),E(s.place || '—'),E(s.message || '—')]))
        }</details>`:'');
  }
  function labels(ext) {
    const url=(href,label)=>href?`<a class="btn small" href="${E(href)}" target="_blank" rel="noreferrer noopener">${E(label)}</a>`:'';
    return pieces(ext).map((p,i)=>{
      const item=ext.parcels?p:ext;
      const c=p.customs;
      const tracking=item.tracking?'<bdi>'+E(item.tracking)+'</bdi> · '+E(status(item)):'';
      const links=url(item.labelUrl,tr('ملصق الشحن'))+url(item.trackingUrl,tr('تتبّع الشحنة'))+
        (item.forms ?? []).map(f=>url(f.url,f.type)).join('');
      const sum=c?.items.reduce((n,r)=>n+Math.round(r.value*1000),0);
      const customs=c?table([tr('وصف البضاعة'),tr('رمز بلد المنشأ'),'HS',tr('الكمية'),tr('الوزن (كجم)'),E(c.currency)],
        c.items.map(r=>[r.description,r.origin,r.tariff || '—',r.qty,r.weight,r.value].map(E)))+
        `<strong>${E(tr('القيمة المصرّح بها'))} · <bdi dir="ltr">${E(sum/1000)} ${E(c.currency)}</bdi></strong>
          <span>${E(tr('اسم الموقّع على البيان'))} · <bdi>${E(c.signer)}</bdi></span>`:'';
      return `<section class="shipment-label"><strong>${E(tr('الطرد'))} ${i+1} · ${E(p.weight)} ${E(tr('كجم'))}</strong>
        <span>${E(tr('أبعاد الطرد (سم)'))} <bdi dir="ltr">${E([p.length,p.width,p.height].join(' × '))}</bdi></span>
        ${tracking?'<div>'+tracking+(item.refundStatus==='rejected'?' · '+E(tr('مرفوض')):'')+'</div>':''}
        ${links?'<div class="actions">'+links+'</div>':''}${history(item)}${customs}</section>`;
    }).join('');
  }
  function dialog(name,code) {
    const row=rows('shipment').find(r=>r.code===code);
    const config=connection();
    if (!row || !config) return;
    const action=name.slice(prefix.length), ext=row.external;
    const fields=[], env=environment(config.environment);
    const title={quote:tr('طلب عروض الشحن'),buy:ext?.parcels?tr('شراء ملصقات الشحن'):tr('شراء ملصق الشحن'),sync:tr('تحديث التتبع'),refund:tr('طلب استرداد')}[action];
    let extra='';
    if (action==='quote') {
      const recipient=partyAddress(row.deliveryParty) ?? ext?.address;
      for (const [key,label] of [['name',tr('مستلم الشحنة')],['phone',tr('رقم الهاتف')],['street1',tr('عنوان الشارع')],
        ['street2',tr('العنوان الإضافي')],['city',tr('المدينة')],['state',tr('المنطقة')],['zip',tr('الرمز البريدي')]]) {
        fields.push({...tf(key,label,recipient?.[key] ?? '',key!=='street2'),readOnly:!!row.deliveryParty,maxLength:key==='phone'?32:120});
      }
      const from=partyAddress(row.pickupParty) ?? config.from;
      const countries=countryOptions(document.documentElement.lang || 'ar');
      fields.push(sf('country',tr('الدولة'),row.destinationCountry?countries.filter(([id])=>id===row.destinationCountry):countries,
        row.destinationCountry ?? ext?.address.country ?? from.country),
        {...tf('email',tr('البريد الإلكتروني'),recipient?.email ?? '',false),readOnly:!!row.deliveryParty,type:'email',full:true});
      extra=`<p class="caption">${E(tr('المرسل'))} · <bdi>${E([from.name,from.street1,from.city,from.country].join(' · '))}</bdi></p>
        ${editor.html()}
        <p class="caption">${E(tr('يُرسل العنوان وقياسات الطرود والبيانات الجمركية إلى EasyPost عند طلب العروض.'))}</p>`;
    } else {
      if (!ext || !compatible(ext)) return;
      if (action==='buy') {
        const {address}=ext;
        const rates=ext.rates.slice().sort((a,b)=>a.currency.localeCompare(b.currency) || Number(a.amount)-Number(b.amount));
        extra=`<p><bdi>${E([address.name,address.street1,address.city,address.zip,address.country].filter(Boolean).join(' · '))}</bdi></p>
          <p>${E(tr('عدد الطرود'))} ${pieces(ext).length} · ${E(tr('وزن الشحنة'))} <bdi>${E(total(ext))} ${E(tr('كجم'))}</bdi></p>
          <details class="shipment-review"><summary>${E(tr('مراجعة تفاصيل الطرود'))}</summary>${labels(ext)}</details>
          <p class="caption">${E(tr('العروض صالحة لمدة 30 دقيقة.'))} · ${E(tr('آخر تحديث'))} <bdi dir="ltr">${E(ext.quotedAt.replace('T',' ').slice(0,16))} UTC</bdi></p>
          <div class="stock-carrier-rates">${rates.map(r=>`<label>
          <input type="radio" name="rateId" value="${E(r.id)}" required>
          <span><bdi>${E(r.carrier)} · ${E(r.service)}</bdi>${r.days==null?'':`<small>${E(tr('مدة التوصيل بالأيام'))} · ${E(r.days)}</small>`}</span>
          <strong dir="ltr">${E(amount(r))}</strong></label>`).join('')}</div>`;
      } else extra=details(ext,row.trackingSchedule);
      if (action==='refund' && ext.parcels) {
        fields.push({...sf('shipmentId',tr('الطرد المطلوب استرداد ملصقه'),ext.parcels.flatMap((p,i)=>
          refundable(p)?[[p.shipmentId,(i+1)+' · '+p.tracking]]:[])),full:true});
      }
      if (action==='buy' || action==='refund') {
        const label=action==='refund'?tr('أؤكد طلب استرداد الملصق غير المستخدم.'):ext.parcels?
          tr('أؤكد شراء ملصقات جميع الطرود بالسعر الإجمالي المحدد.'):tr('أؤكد شراء الملصق بالسعر المحدد.');
        extra+=`<label class="stock-carrier-confirm"><input type="checkbox" name="confirm" required>${E(env)} · ${E(label)}</label>`;
      }
    }
    const meta=attrs(row)+' data-environment="'+config.environment+'"';
    ui.fields.dialog(title,[code,'EasyPost',env].join(' · '),formHTML(name,fields,extra,meta));
    const form=document.getElementById(name);
    if (action==='quote') editor.mount(form,row);
    form.querySelector('button[type=submit]').textContent=title;
    if (action==='buy' || action==='refund') form.addEventListener('change',({target})=>{
      if (['rateId','shipmentId'].includes(target.name)) form.elements.confirm.checked=false;
    });
  }
  async function submit(form,raw) {
    const action=form.id.slice(prefix.length);
    const {original:code,version,environment}=form.dataset;
    const body={code,version:Number(version),provider:'easypost',environment,action};
    const pick=keys=>Object.fromEntries(keys.map(k=>[k,raw[k]]));
    if (action==='quote') {
      body.address=pick(['name','phone','street1','street2','city','state','zip','country','email']);
      const parcels=editor.read(form);
      if (parcels.length===1) body.parcel=parcels[0];
      else body.parcels=parcels;
    } else if (action==='buy' || action==='refund') {
      if (action==='buy') body.rateId=raw.rateId;
      if (action==='refund' && raw.shipmentId) body.shipmentId=raw.shipmentId;
      body.confirm=form.elements.confirm.checked;
    }
    try {
      await ui.http.api('inventory/carrier',{method:'POST',body});
    } catch (error) {
      if (body.confirm) await ui.workspace.refresh();
      throw error;
    }
    form.closest('dialog')?.close();
    await ui.workspace.refresh();
    if (action==='quote') ui.dialogs.openDialog(prefix+'buy',code);
    else ui.widgets.toast(tr('تم الحفظ بنجاح'));
  }
  return {active,actions,details,dialog,submit,statusKey,filters,environment};
}
