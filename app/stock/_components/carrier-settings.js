import { countryOptions, requiresRegion } from '../../../public/shipping-countries.js';

const id='stock-shipping-settings';
const keys=['name','phone','street1','street2','city','state','zip','country','email'];

export function createCarrierSettings(ui) {
  const {model,format:{E,I},i18n:{tr},fields:{field,tf,sf,confirmAction},widgets:{btn,pill}}=ui;
  const current=()=>ui.permissions.owner?.() && model.state.mode==='live' && model.state.shippingSettings;
  const title=()=>tr('ربط شركات الشحن');
  const button=()=>current()?btn(title(),id,'','','settings'):'';

  function dialog() {
    const settings=current();
    if (!settings) return;
    const from=settings.from ?? {};
    const source=settings.source==='environment'?tr('إعدادات الخادم'):tr('إعدادات المزرعة');
    const enabled=pill(settings.enabled?tr('نشط'):tr('معطّل'),settings.enabled?'closed':'neutral');
    const modes=[['test',tr('بيئة اختبار')],['production',tr('حجز فعلي')]];
    const sender=(key,label,required=true,maxLength=120,full=false)=>field({
      ...tf(key,label,from[key] ?? (key==='name'?model.state.name:''),required),maxLength,full,
    });
    // Keep the key outside FormData and draft restoration. Existing keys
    // never leave the server, including when testing a saved connection.
    const content=`<form id="${id}" data-version="${E(settings.version)}" method="post" autocomplete="off">
      <div class="panel-header"><h3>EasyPost</h3><div class="badge-line">
        ${settings.source==='none'?'':`<span class="caption">${E(source)}</span>`}${enabled}</div></div>
      ${settings.locked?`<p class="callout warning">${E(tr('تعذّرت قراءة المفتاح المحفوظ. أدخل مفتاحًا جديدًا.'))}</p>`:''}
      <div class="form-grid">
        ${field(sf('environment',tr('بيئة الربط'),modes,settings.environment || 'test'))}
        <div class="field"><label for="shipping-api-key">${E(tr('مفتاح EasyPost'))} <span class="required-mark">*</span></label>
          <input id="shipping-api-key" type="password" dir="ltr" autocomplete="new-password" spellcheck="false"
            maxlength="512" minlength="16" aria-describedby="shipping-key-help">
          <small id="shipping-key-help"></small></div>
      </div>
      <p class="callout" data-environment-info></p>
      <label class="stock-carrier-confirm">
        <input type="checkbox" name="autoTracking" ${settings.source==='none' || settings.autoTracking?'checked':''}>
        ${E(tr('تحديث حالات الشحنات ومواعيد الاستلام تلقائيًا كل 15 دقيقة حتى عند إغلاق المتصفح.'))}
      </label>
      <div class="panel-header"><h3>${E(tr('المرسل'))}</h3></div>
      <div class="form-grid">
        ${sender('name',tr('الاسم الكامل'))}${sender('phone',tr('رقم الهاتف'),true,32)}
        ${sender('street1',tr('عنوان الشارع'))}${sender('street2',tr('العنوان الإضافي'),false)}
        ${sender('city',tr('المدينة'))}
        ${field(sf('country',tr('الدولة'),countryOptions(document.documentElement.lang || 'ar'),from.country))}
        ${sender('state',tr('المنطقة'))}${sender('zip',tr('الرمز البريدي'))}
        ${field({...tf('email',tr('البريد الإلكتروني'),from.email,false),type:'email',full:true})}
      </div>
      <p role="status" class="callout" data-verification hidden></p>
      <div class="form-error" role="alert"></div>
      <div class="form-foot">
        <button type="submit" value="save" class="btn primary">${I('check')}${E(tr('حفظ وتفعيل الربط'))}</button>
        <button type="button" class="btn" data-action="close-dialog">${E(tr('رجوع'))}</button>
      </div>
      <div class="separator"></div>
      <div class="actions">
        <button type="submit" value="test" class="btn">${E(tr('اختبار الاتصال'))}</button>
        ${settings.enabled?`<button type="submit" value="disable" formnovalidate class="btn danger">${E(tr('تعطيل الربط'))}</button>`:''}
      </div>
    </form>`;
    ui.fields.dialog(title(),model.state.name,content);
    const form=document.getElementById(id);
    const {environment,country}=form.elements;
    const key=form.querySelector('#shipping-api-key');
    const info=form.querySelector('[data-environment-info]');
    const verification=form.querySelector('[data-verification]');
    function sync() {
      const production=environment.value==='production';
      key.required=settings.locked || !settings.hasKey || settings.environment!==environment.value;
      key.placeholder=production?'EZAK…':'EZTK…';
      key.closest('.field').querySelector('.required-mark').hidden=!key.required;
      form.querySelector('#shipping-key-help').textContent=key.required
        ?tr('يُحفظ المفتاح مشفّرًا لهذه المزرعة.'):tr('اتركه فارغًا للاحتفاظ بالمفتاح المحفوظ.');
      info.classList.toggle('warning',production);
      info.textContent=production?tr('قد تُخصم رسوم من حساب الناقل عند شراء ملصق شحن.')
        :tr('ترسل بيئة الاختبار بيانات الشحنة إلى EasyPost. استخدم بيانات تجريبية.');
      const required=requiresRegion(country.value);
      for (const input of [form.elements.state,form.elements.zip]) {
        input.required=required;
        input.closest('.field').querySelector('.required-mark').hidden=!required;
      }
    }
    form.addEventListener('input',({target})=>{
      verification.hidden=true;
      if (target===environment) key.value='';
      if (target===environment || target===country) sync();
    });
    form.closest('dialog').addEventListener('close',()=>{key.value='';},{once:true});
    // A language switch restores the old select values after re-opening.
    queueMicrotask(sync);
  }

  async function submit(form,raw,submitter) {
    if (!current()) return;
    const action=submitter?.value || 'save';
    const body={action,version:Number(form.dataset.version),provider:'easypost'};
    const key=form.querySelector('#shipping-api-key');
    const verification=form.querySelector('[data-verification]');
    verification.hidden=true;
    if (action==='disable') {
      if (!await confirmAction(tr('تعطيل الشحن الخارجي لهذه المزرعة مع الاحتفاظ بالمفتاح؟'))) return;
    } else {
      body.environment=raw.environment;
      body.autoTracking=form.elements.autoTracking.checked;
      body.from=Object.fromEntries(keys.filter(k=>raw[k]?.trim()).map(k=>[k,raw[k].trim()]));
      if (key.value.trim()) body.apiKey=key.value.trim();
      if (action==='save' && raw.environment==='production') {
        if (!await confirmAction(tr('تفعيل الحجز الفعلي لهذه المزرعة؟ قد يُخصم ثمن الملصقات من حساب الناقل.'))) return;
        body.confirm=true;
      }
    }
    form.inert=true;
    try {
      const result=await ui.http.api('inventory/carrier-settings',{method:'POST',body});
      if (action==='test') {
        if (!result?.verified) throw Error(tr('تعذر الاتصال'));
        verification.textContent=tr('نجح اختبار الاتصال. لم تُحفظ التعديلات ولم يُشترَ أي ملصق.');
        verification.hidden=false;
        return;
      }
      key.value='';
      form.closest('dialog')?.close();
      await ui.workspace.refresh();
      ui.widgets.toast(tr('تم الحفظ بنجاح'));
    } finally {
      form.inert=false;
    }
  }
  return {button,dialog,submit};
}
