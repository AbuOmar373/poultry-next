import { stockControls } from './shared.js';

const prefix='stock-shipping-pickup-';
const pieces=ext=>ext.parcels ?? [ext];
const pending=part=>['buying','canceling'].includes(part.pickup?.status);
const ready=part=>part.status==='booked' && (!part.trackingStatus || ['unknown','pre_transit'].includes(part.trackingStatus));
const refundPending=ext=>ext?.status==='refunding' && ext.parcels?.length &&
  (Date.now()-Date.parse(ext.requestedAt)>=60_000 ||
    ext.parcels.every(p=>p.status!=='refunding' || p.refundStatus==='submitted'));
const dayIn=zone=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(new Date());

export function createPickupDesk(ui) {
  const {model,format:{E},i18n:{tr},fields:{tf,sf,df,formHTML},widgets:{btn,list,pill}}=ui;
  const {attrs,rows}=stockControls(ui);
  const compatible=ext=>(ext?.status==='booked' || refundPending(ext)) &&
    model.state.shippingConnection?.environment===ext.environment;
  const titles=()=>({manage:tr('مواعيد الاستلام'),quote:tr('طلب عروض الاستلام'),buy:tr('حجز موعد الاستلام'),
    sync:tr('تحديث حالة الاستلام'),cancel:tr('إلغاء موعد الاستلام')});
  const stages=()=>({quoted:tr('عروض الاستلام'),buying:tr('بانتظار تأكيد الحجز'),scheduled:tr('تم حجز الاستلام'),
    canceling:tr('بانتظار تأكيد الإلغاء'),canceled:tr('أُلغي موعد الاستلام'),completed:tr('تم الاستلام')});
  const badge=pickup=>pill(stages()[pickup.status],['scheduled','completed'].includes(pickup.status)?'closed':'neutral');
  const ltr=value=>`<bdi dir="ltr">${E(value)}</bdi>`;
  const address=ext=>`<p class="stock-carrier-info">${E(tr('عنوان الاستلام'))} · <bdi>${E([
    ext.from.name,ext.from.street1,ext.from.street2,ext.from.city,ext.from.state,ext.from.zip,ext.from.country,
  ].filter(Boolean).join(' · '))}</bdi></p>`;

  function options(ext,part,locked) {
    const {pickup}=part;
    if (part.status!=='booked') return [];
    if (pending(part)) return ['sync'];
    if (locked) return [];
    if (pickup?.status==='scheduled') return ready(part)?['sync','cancel']:['sync'];
    if (ext.status!=='booked' || !ready(part) || pickup?.status==='completed') return [];
    return pickup?.status==='quoted'?['buy','quote']:['quote'];
  }
  function buttons(row,part,keys) {
    const id=JSON.stringify([row.code,part.shipmentId]);
    return keys.map(key=>btn(titles()[key],prefix+key,id,'small'+(key==='buy'?' primary':key==='cancel'?' danger':''))).join('');
  }
  function actions(row) {
    const ext=row.external;
    if (!compatible(ext) || row.pickupType==='self') return '';
    const locked=pieces(ext).some(pending);
    if (ext.parcels) {
      if (!ext.parcels.some(part=>options(ext,part,locked).length)) return '';
      return btn(titles().manage,prefix+'manage',JSON.stringify([row.code]),'small');
    }
    const keys=options(ext,ext,locked);
    return (ext.pickup?badge(ext.pickup):'')+buttons(row,ext,keys);
  }

  function card(part,index,controls='') {
    const p=part.pickup;
    const facts=[];
    if (p) {
      facts.push([tr('موعد الاستلام'),ltr(p.pickupDate+' · '+p.pickupFrom+' – '+p.pickupTo)+' '+ltr(p.timeZone)],
        [tr('مرجع شركة الشحن'),ltr(p.pickupId)]);
      if (p.confirmation) facts.push([tr('رقم تأكيد الاستلام'),ltr(p.confirmation)]);
      if (p.selected) facts.push([tr('الخدمة'),ltr([p.selected.carrier,p.selected.service,p.selected.amount+' '+p.selected.currency].join(' · '))]);
      if (p.instructions) facts.push([tr('تعليمات الاستلام'),E(p.instructions)]);
      if (p.updatedAt) facts.push([tr('آخر تحديث'),ltr(p.updatedAt.replace('T',' ').slice(0,16)+' UTC')]);
    }
    return `<section class="stock-pickup">
      <div class="stock-pickup-head"><strong>${E(tr('الطرد'))} ${index+1} · ${ltr(part.tracking || part.shipmentId)}</strong>${p?badge(p):''}</div>
      ${facts.length?list(facts):''}
      ${pending(part)?`<p class="caption">${E(tr('حدّث حالة الاستلام للتحقق من رد الناقل قبل أي طلب آخر.'))}</p>`:''}
      ${controls?`<div class="actions">${controls}</div>`:''}
    </section>`;
  }
  function details(row) {
    const ext=row.external;
    if (!ext || !pieces(ext).some(part=>part.pickup)) return '';
    return `<h3>${E(titles().manage)}</h3>`+address(ext)+
      pieces(ext).map((part,i)=>part.pickup?card(part,i):'').join('');
  }

  function quoteFields(row,part) {
    const previous=part.pickup ?? row;
    const local=Intl.DateTimeFormat().resolvedOptions().timeZone;
    const zone=previous.timeZone || (row.external.from.country==='SA'?'Asia/Riyadh':local);
    const zones=Array.from(new Set([zone,local,'UTC',...(Intl.supportedValuesOf?.('timeZone') ?? [])])).sort();
    const min=dayIn(zone);
    return [
      {...sf('timeZone',tr('المنطقة الزمنية'),zones.map(z=>[z,z]),zone,true,tr('اختر التوقيت المحلي لعنوان الاستلام.')),full:true},
      {...df('pickupDate',tr('موعد الاستلام'),previous.pickupDate>=min?previous.pickupDate:''),min,full:true},
      {...tf('pickupFrom',tr('من الساعة'),previous.pickupFrom),type:'time'},
      {...tf('pickupTo',tr('إلى الساعة'),previous.pickupTo),type:'time'},
      {...tf('instructions',tr('تعليمات الاستلام'),previous.instructions,false),type:'textarea',maxLength:255,full:true},
    ];
  }
  function rates(p) {
    const sorted=p.rates.slice().sort((a,b)=>a.currency.localeCompare(b.currency) || Number(a.amount)-Number(b.amount));
    return `<p class="caption">${E(tr('العروض صالحة لمدة 30 دقيقة.'))} · ${ltr(p.quotedAt.replace('T',' ').slice(0,16)+' UTC')}</p>
      <div class="stock-carrier-rates">${sorted.map(rate=>`<label>
        <input type="radio" name="rateId" value="${E(rate.id)}" required>
        <span>${ltr(rate.carrier+' · '+rate.service)}</span>
        <strong dir="ltr">${E(rate.amount+' '+rate.currency)}</strong></label>`).join('')}</div>`;
  }
  function dialog(name,id) {
    const [code,shipmentId]=JSON.parse(id);
    const row=rows('shipment').find(r=>r.code===code);
    const ext=row?.external;
    if (!compatible(ext) || row.pickupType==='self') return;
    const action=name.slice(prefix.length), title=titles()[action];
    const env=ext.environment==='test'?tr('بيئة اختبار'):tr('حجز فعلي');
    const subtitle=[code,'EasyPost',env].join(' · ');
    const parts=pieces(ext), locked=parts.some(pending);
    if (action==='manage') {
      const cards=parts.map((part,i)=>{
        const keys=options(ext,part,locked);
        return keys.length || part.pickup?card(part,i,buttons(row,part,keys)):'';
      }).join('');
      return ui.fields.dialog(title,subtitle,address(ext)+`<p class="caption">${E(tr('يُحجز موعد مستقل لكل طرد وقد تُحتسب رسوم لكل موعد.'))}</p>`+cards);
    }
    const index=parts.findIndex(part=>part.shipmentId===shipmentId), part=parts[index];
    if (!part || !options(ext,part,locked).includes(action)) return;
    const fields=action==='quote'?quoteFields(row,part):[];
    let extra=address(ext);
    if (action==='quote') {
      extra+=`<label class="stock-carrier-confirm"><input type="checkbox" name="isAccountAddress" ${part.pickup?.isAccountAddress?'checked':''}>
        ${E(tr('عنوان الاستلام مسجّل في حسابي لدى الناقل.'))}</label>
        <p class="caption">${E(tr('يُرسل طلب العروض إلى EasyPost دون حجز الموعد.'))}</p>`;
    } else extra+=card(part,index);
    if (action==='buy') extra+=rates(part.pickup);
    if (action==='buy' || action==='cancel') {
      const message=action==='buy'?tr('أؤكد حجز موعد الاستلام بالسعر المحدد.'):tr('أؤكد إلغاء موعد الاستلام لدى الناقل مع إبقاء ملصق الشحن.');
      extra+=`<label class="stock-carrier-confirm"><input type="checkbox" name="confirm" required>${E(env)} · ${E(message)}</label>`;
    }
    const meta=attrs(row)+` data-environment="${E(ext.environment)}" data-shipment-id="${E(shipmentId)}"`;
    ui.fields.dialog(title,subtitle+' · '+(part.tracking || shipmentId),formHTML(name,fields,extra,meta));
    const form=document.getElementById(name);
    form.querySelector('button[type=submit]').textContent=title;
    form.addEventListener('change',({target})=>{
      if (target.name==='rateId') form.elements.confirm.checked=false;
      if (target.name==='timeZone' && target.value) form.elements.pickupDate.min=dayIn(target.value);
      if (target.name==='pickupFrom') form.elements.pickupTo.min=target.value;
    });
  }

  async function submit(form,raw) {
    const action=form.id.slice(prefix.length);
    const {original:code,version,environment,shipmentId}=form.dataset;
    const body={code,version:Number(version),provider:'easypost',environment,action,shipmentId};
    if (action==='quote') {
      for (const key of ['pickupDate','pickupFrom','pickupTo','timeZone','instructions']) body[key]=raw[key];
      body.isAccountAddress=form.elements.isAccountAddress.checked;
    }
    if (action==='buy') body.rateId=raw.rateId;
    if (action==='buy' || action==='cancel') body.confirm=form.elements.confirm.checked;
    try {
      await ui.http.api('inventory/pickup',{method:'POST',body});
    } catch (error) {
      if (body.confirm) await ui.workspace.refresh();
      throw error;
    }
    form.closest('dialog')?.close();
    await ui.workspace.refresh();
    if (action==='quote') ui.dialogs.openDialog(prefix+'buy',JSON.stringify([code,shipmentId]));
    else ui.widgets.toast(tr('تم الحفظ بنجاح'));
  }
  return {actions,details,dialog,submit};
}
