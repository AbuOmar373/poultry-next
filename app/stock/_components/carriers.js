import { stockControls } from './shared.js';

const prefix='stock-shipping-carrier-';
const active=row=>['buying','booked','refunding'].includes(row.external?.status);

export function createCarrierDesk(ui) {
  const {model,format:{E},i18n:{tr},fields:{tf,nf,formHTML},widgets:{btn,list}}=ui;
  const {attrs,rows}=stockControls(ui);
  const connection=()=>model.state.shippingConnection;
  const environment=env=>env==='test'?tr('بيئة اختبار'):tr('حجز فعلي');
  const amount=r=>r.amount+' '+r.currency;
  const service=r=>r.carrier+' · '+r.service+' · '+amount(r);
  const stages=()=>({quoted:tr('عروض الشحن'),buying:tr('بانتظار تأكيد الحجز'),booked:tr('تم الحجز'),
    refunding:tr('طلب استرداد قيد المراجعة'),refunded:tr('تم الاسترداد')});
  const tracking=()=>({pre_transit:tr('جاهزة للشحن'),in_transit:tr('في الطريق'),out_for_delivery:tr('خرجت للتسليم'),
    delivered:tr('تم التسليم'),available_for_pickup:tr('جاهزة للاستلام'),return_to_sender:tr('إرجاع إلى المرسل'),
    failure:tr('تعذّر التسليم'),unknown:tr('غير معروف')});
  const hasTracking=ext=>ext.status==='booked' && Object.hasOwn(tracking(),ext.trackingStatus) && ext.trackingStatus!=='unknown';
  const status=ext=>hasTracking(ext)?tracking()[ext.trackingStatus]:stages()[ext.status];
  const statusKey=ext=>hasTracking(ext)
    ? ({pre_transit:'ready',in_transit:'departed'})[ext.trackingStatus] || ext.trackingStatus : ext.status;
  const filters=()=>Object.fromEntries(rows('shipment').filter(row=>!row.cancelled && row.external)
    .map(row=>[statusKey(row.external),status(row.external)]));
  const compatible=ext=>connection() && connection().environment===ext.environment;
  const refundable=ext=>ext.status==='booked' && !['in_transit','out_for_delivery','delivered','available_for_pickup','return_to_sender'].includes(ext.trackingStatus);
  function actions(row) {
    if (!connection()) return '';
    const ext=row.external;
    const button=(action,label,style='')=>btn(label,prefix+action,row.code,'small '+style);
    if (active(row)) return compatible(ext)?button('sync',tr('تحديث التتبع'))+
      (refundable(ext)?button('refund',tr('طلب استرداد')):''):'';
    const rates=ext?.status==='quoted' && compatible(ext)?button('buy',tr('عروض الشحن'),'primary'):'';
    return rates+button('quote',rates?tr('تحديث العروض'):tr('طلب عروض الشحن'));
  }
  function details(ext) {
    if (!ext) return '';
    const url=(href,label)=>href?`<a class="btn small" href="${E(href)}" target="_blank" rel="noreferrer noopener">${E(label)}</a>`:'';
    const {length,width,height,weight}=ext.parcel;
    const facts=[['EasyPost',E(environment(ext.environment))],[tr('حالة الشحن'),E(status(ext))],
      [tr('مرجع شركة الشحن'),E(ext.shipmentId)],[tr('مستلم الشحنة'),E(ext.address.name)],
      [tr('الوجهة'),E([ext.address.street1,ext.address.city,ext.address.state,ext.address.zip,ext.address.country].join(' · '))],
      [tr('أبعاد الطرد (سم)'),E([length,width,height].join(' × '))],[tr('الوزن (كجم)'),E(weight)],
      [tr('آخر تحديث'),E(ext.updatedAt.replace('T',' ').slice(0,16)+' UTC')]];
    if (ext.selected) facts.push([tr('الخدمة'),E(service(ext.selected))]);
    if (ext.refundStatus==='rejected') facts.push([tr('طلب استرداد'),E(tr('مرفوض'))]);
    return list(facts)+url(ext.labelUrl,tr('ملصق الشحن'))+url(ext.trackingUrl,tr('تتبّع الشحنة'));
  }
  function dialog(name,code) {
    const row=rows('shipment').find(r=>r.code===code);
    const config=connection();
    if (!row || !config) return;
    const action=name.slice(prefix.length), ext=row.external;
    const fields=[], env=environment(config.environment);
    const title={quote:tr('طلب عروض الشحن'),buy:tr('شراء ملصق الشحن'),sync:tr('تحديث التتبع'),refund:tr('طلب استرداد')}[action];
    let extra='';
    if (action==='quote') {
      for (const [key,label] of [['name',tr('مستلم الشحنة')],['phone',tr('رقم الهاتف')],['street1',tr('عنوان الشارع')],
        ['city',tr('المدينة')],['state',tr('المنطقة')],['zip',tr('الرمز البريدي')],['country',tr('الدولة')]]) {
        const value=key==='country'?config.from.country:ext?.address[key] ?? '';
        fields.push({...tf(key,label,value),full:key==='street1',readOnly:key==='country',maxLength:key==='phone'?32:120});
      }
      for (const [key,label] of [['length',tr('الطول (سم)')],['width',tr('العرض (سم)')],['height',tr('الارتفاع (سم)')],['weight',tr('الوزن (كجم)')]]) {
        const size=key==='weight'?row.parcel?.totalWeight:row.parcel?.packages===1?row.parcel[key]:null;
        fields.push(nf(key,label,ext?.parcel[key] ?? (size?size/1000:''),'0.001',0.001));
      }
      const from=config.from;
      extra=`<p class="caption">${E(tr('المرسل'))} · ${E([from.name,from.street1,from.city,from.country].join(' · '))}</p>
        <p class="caption">${E(tr('يُرسل العنوان وقياسات طرد خارجي واحد إلى EasyPost لطلب أسعار الشحن المحلي.'))}</p>`;
    } else {
      if (!ext || !compatible(ext)) return;
      if (action==='buy') {
        const {address,parcel}=ext;
        const rates=ext.rates.slice().sort((a,b)=>a.currency.localeCompare(b.currency) || Number(a.amount)-Number(b.amount));
        extra=`<p><bdi>${E([address.name,address.street1,address.city,address.zip].join(' · '))}</bdi> · <bdi>${E(parcel.weight)} ${E(tr('كجم'))}</bdi></p>
          <p class="caption">${E(tr('العروض صالحة لمدة 30 دقيقة.'))} · ${E(tr('آخر تحديث'))} <bdi dir="ltr">${E(ext.quotedAt.replace('T',' ').slice(0,16))} UTC</bdi></p>
          <div class="stock-carrier-rates">${rates.map(r=>`<label>
          <input type="radio" name="rateId" value="${E(r.id)}" required>
          <span><bdi>${E(r.carrier)} · ${E(r.service)}</bdi>${r.days==null?'':`<small>${E(tr('مدة التوصيل بالأيام'))} · ${E(r.days)}</small>`}</span>
          <strong dir="ltr">${E(amount(r))}</strong></label>`).join('')}</div>`;
      } else extra=details(ext);
      if (action==='buy' || action==='refund') {
        const label=action==='refund'?tr('أؤكد طلب استرداد الملصق غير المستخدم.'):tr('أؤكد شراء الملصق بالسعر المحدد.');
        extra+=`<label class="stock-carrier-confirm"><input type="checkbox" name="confirm" required>${E(env)} · ${E(label)}</label>`;
      }
    }
    const meta=attrs(row)+' data-environment="'+config.environment+'"';
    ui.fields.dialog(title,[code,'EasyPost',env].join(' · '),formHTML(name,fields,extra,meta));
    const form=document.getElementById(name);
    form.querySelector('button[type=submit]').textContent=title;
    if (action==='buy') form.addEventListener('change',({target})=>{
      if (target.name==='rateId') form.elements.confirm.checked=false;
    });
  }
  async function submit(form,raw) {
    const action=form.id.slice(prefix.length);
    const {original:code,version,environment}=form.dataset;
    const body={code,version:Number(version),provider:'easypost',environment,action};
    const pick=keys=>Object.fromEntries(keys.map(k=>[k,raw[k]]));
    if (action==='quote') {
      body.address=pick(['name','phone','street1','city','state','zip','country']);
      body.parcel=pick(['length','width','height','weight']);
    } else if (action==='buy' || action==='refund') {
      if (action==='buy') body.rateId=raw.rateId;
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
