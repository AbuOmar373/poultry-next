import { stockControls } from './shared.js';

const id='stock-shipping-notifications';

export function createNotificationDesk(ui) {
  const {model,format:{E},i18n:{tr},widgets:{btn,pill,table},fields:{tf,field,formHTML,confirmAction}}=ui;
  const {rows,attrs}=stockControls(ui);
  const title=()=>tr('إشعارات العملاء');
  const allowed=()=>model.state.mode==='live' && ui.permissions.finance();
  const events=()=>({ready:tr('جاهزة للشحن'),planned:tr('مجدولة'),dispatch:tr('انطلاق الرحلة'),
    booked:tr('تم الحجز'),pre_transit:tr('جاهزة للشحن'),delivered:tr('تم التسليم'),in_transit:tr('في الطريق'),
    cancelled:tr('ألغى الناقل التتبّع'),error:tr('خطأ في التتبّع'),
    out_for_delivery:tr('خرجت للتسليم'),available_for_pickup:tr('جاهزة للاستلام'),
    return_to_sender:tr('إرجاع إلى المرسل'),failure:tr('تعذّر التسليم'),partial:tr('حالات تتبّع مختلفة'),
    refunded:tr('تم الاسترداد')});
  const states=()=>({new:tr('جاهز للإرسال'),queued:tr('بانتظار الإرسال'),sending:tr('جارٍ الإرسال'),
    sent:tr('تم الإرسال'),failed:tr('تعذّر الإرسال'),skipped:tr('تغيّرت بيانات الشحنة'),
    unknown:tr('نتيجة الإرسال غير مؤكدة'),test:tr('شحنة اختبار'),missing:tr('لا يوجد بريد للمستلم'),
    unavailable:tr('لا يتوفر إشعار لهذه الحالة')});
  const badge=s=>pill(states()[s],s==='sent'?'closed':'neutral');
  const mail=value=>value?'<bdi dir="ltr">'+E(value)+'</bdi>':'—';
  const actions=row=>allowed() && !row.cancelled?
    btn(title(),id,JSON.stringify([row.kind,row.code]),'small'):'';

  function settings(row) {
    if (!allowed()) return '';
    const subject={...tf('noticeSubject',tr('موضوع الرسالة'),row?.noticeSubject ?? '',false),maxLength:160,full:true};
    const body={...tf('noticeBody',tr('نص الرسالة'),row?.noticeBody ?? '',false),maxLength:2400,type:'textarea',full:true};
    return `<details class="shipment-review stock-mail-settings"><summary>${E(title())}</summary>
      <label class="stock-carrier-confirm"><input type="checkbox" name="autoNotify" ${row?.autoNotify?'checked':''}>
        ${E(tr('إرسال بريد تلقائي عند انطلاق الرحلة والتسليم والحجز الفعلي وتغيّر حالة التتبّع.'))}</label>
      <label class="stock-carrier-confirm"><input type="checkbox" name="attachDeliveryNote" ${row?.attachDeliveryNote?'checked':''}>
        ${E(tr('إرفاق سند تسليم PDF مع إشعار الانطلاق للشحنات المرتبطة بقوائم تعبئة.'))}</label>
      <p class="caption">${E(tr('اترك الحقول فارغة لاستخدام الرسالة الافتراضية، أو أدرج رموز الحقول في القالب.'))}</p>
      <div class="form-grid">${field(subject)}${field(body)}</div>
      <p dir="ltr" class="caption">{farm} {customer} {contact} {shipment} {trip} {status} {driver} {phone}
        {vehicle} {arrival} {destination} {tracking} {trackingUrl} {receiver} {items}</p></details>`;
  }

  function readSettings(form,values) {
    if (!form.elements.autoNotify) return;
    values.autoNotify=form.elements.autoNotify.checked;
    values.attachDeliveryNote=form.elements.attachDeliveryNote.checked;
    values.noticeSubject=form.elements.noticeSubject.value.trim();
    values.noticeBody=form.elements.noticeBody.value.trim();
  }

  function details(row) {
    if (!allowed() || !row.notices?.length) return '';
    return `<h3>${E(title())}</h3>`+
      table([tr('شحنة'),tr('البريد الإلكتروني'),tr('حالة الشحن'),tr('حالة الإرسال'),tr('آخر تحديث')],
        row.notices.map(n=>[E(n.shipment),mail(n.email),E(events()[n.event] ?? '—')+(n.attached?' · PDF':''),
          badge(n.status)+(n.failure==='attachment'?`<small>${E(tr('تعذّر إنشاء سند التسليم. راجع إعدادات المتصفح على الخادم.'))}</small>`:''),
          mail(n.updatedAt.slice(0,16).replace('T',' ')+' UTC')]));
  }

  function preview({available,items}) {
    const cards=items.map(item=>{
      const input=available && item.token?`<input type="checkbox" name="recipient" value="${E(item.token)}">`:'';
      const header=`<strong>${E(item.shipment)} · ${mail(item.email)}</strong>`;
      const missing=item.status==='missing'?`<div class="shipment-mail-address">
        <input type="email" maxlength="254" autocomplete="off" dir="ltr" placeholder="name@example.com"
          aria-label="${E(tr('البريد الإلكتروني'))}">
        <button type="button" class="btn small" data-notice-shipment="${E(item.shipment)}" data-version="${E(item.version)}">
          ${E(tr('حفظ بريد المستلم'))}</button></div>`:'';
      const uncertain=item.status==='unknown'?`<p class="callout warning">${E(tr('تحقّق من وصول الرسالة قبل اتخاذ أي إجراء.'))}</p>`:'';
      const attachment=item.note?`<details class="shipment-review">
        <summary>${E(tr('سند التسليم المرفق'))} · PDF</summary>
        <p>${[item.note.farm,item.note.date,item.note.trip,item.note.driver,item.note.vehicle,
          item.note.customer,item.note.contact,item.note.destination,item.note.arrival].filter(Boolean).map(E).join(' · ')}</p>
        ${table([tr('قائمة التعبئة'),tr('الصنف'),tr('الكمية'),tr('عدد الطرود')],
          item.note.items.map(i=>[E(i.code),E(i.item),E(i.qty),E(i.packages)]))}</details>`:'';
      return `<section class="stock-mail-item">
        <div>${input?`<label>${input}${header}</label>`:header}${badge(item.status)}</div>
        ${missing}${uncertain}${item.event && item.email?`<p dir="auto"><strong>${E(item.subject)}</strong></p>
        <p dir="auto">${E(item.text)}</p>${attachment}`:''}</section>`;
    }).join('');
    return (!available?`<p class="callout warning">${E(tr('البريد الإلكتروني غير مهيّأ للإرسال. راجع إعدادات البريد مع مدير النظام.'))}</p>`:'')+
      cards+(available && items.some(i=>i.token)?`<label class="stock-carrier-confirm">
        <input type="checkbox" name="confirm" required>${E(tr('راجعت المستلمين وأؤكد إرسال رسالة منفصلة لكل شحنة محددة.'))}</label>`:'');
  }

  async function dialog(name,value) {
    if (!allowed() || name!==id) return;
    const [kind,code]=JSON.parse(value);
    const row=rows(kind.slice(6)).find(r=>r.code===code);
    if (!row || row.cancelled) return;
    const panel=`<div data-notice-preview aria-live="polite">${E(tr('جارٍ التحميل…'))}</div>`;
    ui.fields.dialog(title(),code,formHTML(id,[],panel,attrs(row)+' data-kind="'+E(kind)+'"'));
    const form=document.getElementById(id);
    const send=form.querySelector('button[type=submit]');
    send.textContent=tr('إرسال الإشعارات');
    send.disabled=true;
    const target=form.querySelector('[data-notice-preview]');
    try {
      const result=await ui.http.api('inventory/notifications',{method:'POST',body:{action:'preview',kind,code,version:row.version}});
      if (!form.isConnected) return;
      target.innerHTML=preview(result);
      for (const button of target.querySelectorAll('[data-notice-shipment]')) {
        const input=button.parentElement.querySelector('input');
        button.addEventListener('click',async ()=>{
          if (!input.value.trim() || !input.reportValidity()) return input.focus();
          const email=input.value.trim(), shipment=button.dataset.noticeShipment;
          if (!await confirmAction(tr('حفظ هذا البريد لإشعارات الشحنة دون إرسال رسالة الآن؟')+'\n'+shipment+' · '+email)) return;
          form.inert=true;
          try {
            await ui.http.api('inventory/notifications',{method:'POST',body:{
              action:'recipient',kind:'stock-shipment',code:shipment,version:Number(button.dataset.version),email,confirm:true,
            }});
            form.closest('dialog')?.close();
            await ui.workspace.refresh();
            ui.dialogs.openDialog(id,value);
          } catch (error) {
            form.querySelector('.form-error').textContent=error.message;
          } finally { form.inert=false; }
        });
      }
      const confirm=form.elements.confirm;
      if (!confirm) return;
      const checked=()=>!!form.querySelector('[name=recipient]:checked');
      confirm.disabled=true;
      form.addEventListener('change',({target:input})=>{
        if (input.name==='recipient') confirm.checked=false;
        confirm.disabled=!checked();
        send.disabled=!checked() || !confirm.checked || form.dataset.stale==='yes';
      });
    } catch (error) {
      target.textContent='';
      form.querySelector('.form-error').textContent=error.message;
    }
  }

  async function submit(form) {
    if (!allowed() || !form.elements.confirm?.checked) return;
    const recipients=[...form.querySelectorAll('[name=recipient]:checked')].map(el=>el.value);
    if (!recipients.length) return;
    const {kind,original:code,version}=form.dataset;
    await ui.http.api('inventory/notifications',{method:'POST',body:{
      action:'send',kind,code,version:Number(version),recipients,confirm:true,
    }});
    form.closest('dialog')?.close();
    await ui.workspace.refresh();
    ui.widgets.toast(tr('أُضيفت الرسائل إلى قائمة الإرسال.'));
  }

  return {actions,details,settings,readSettings,dialog,submit};
}
