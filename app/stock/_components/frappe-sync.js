import {tradeTargets} from '../../../public/stock-field-access.js';
import {formTargets,bindFormTargets,targetLabels} from './form-targets.js';

const edit='stock-frappe-settings';
export function createFrappeSync(ui) {
  const {model,permissions:{owner},i18n:{tr},format:{E,F},widgets:{panel,btn,toast},
    fields:{dialog:open,field,confirmAction}}=ui;
  const title=()=>tr('مزامنة تخصيصات Frappe');
  const current=()=>owner() && model.state.frappeSync;
  const post=body=>ui.http.api('inventory/frappe-sync',{method:'POST',body});
  const minutes=n=>F(n)+' '+tr('دقيقة');
  const date=s=>s?E(new Date(s).toLocaleString(document.documentElement.lang || 'ar')):'—';
  function report(data) {
    if (!data) return '';
    const labels=targetLabels(tr);
    const states={same:tr('دون تغيير'),update:tr('تحديث متاح'),applied:tr('تم التطبيق'),
      conflict:tr('تعديلات محلية'),removed:tr('حذف أو تغيير نوع'),skipped:tr('تم التخطي')};
    const reasons={unsupported:tr('تخصيص غير مدعوم'),permissions:tr('تعذّر تحديد الصلاحيات'),table:tr('جدول غير مدعوم')};
    const categories={added:tr('إضافة'),modified:tr('تعديل'),removed:tr('حذف')};
    return '<div class="frappe-report">'+data.changes.map(change=>{
      const text=E(labels[change.code] || change.code)+' · '+E(states[change.state]);
      const details=Object.entries(categories).map(([key,label])=>change[key]?.length?
        `<p>${E(label)} · <bdi dir="ltr">${E(change[key].join(', '))}</bdi></p>`:'').join('');
      return details?`<details><summary>${text}</summary>${details}</details>`:
        `<div>${text}${change.reason?' · '+E(reasons[change.reason]):''}</div>`;
    }).join('')+'</div>';
  }
  function render() {
    const s=current();
    if (!s) return '';
    const status=s.enabled?tr('مزامنة تلقائية')+' · '+minutes(s.intervalMinutes):
      s.hasCredentials?tr('متوقفة مؤقتًا'):tr('غير مرتبط');
    const body=`<p class="caption">${E(tr('تستورد المزامنة تعريفات النماذج فقط. تتطلب التعديلات المحلية والحذف وتغيير النوع موافقة المالك.'))}</p>`+
      (s.hasCredentials?`<p><bdi>${E(s.url)}</bdi> · ${E(s.accountantRole)}</p>
        <p>${E(tr('آخر قراءة ناجحة'))} <bdi>${date(s.lastSuccess)}</bdi> · ${E(tr('الموعد التالي'))} <bdi>${date(s.nextRun)}</bdi></p>
        ${s.failed?'<p class="form-error">'+E(tr('تعذّرت آخر مزامنة تلقائية. راجع الاتصال وصلاحيات القراءة.'))+'</p>':''}
        ${report(s.report)}
        <div class="actions">${s.enabled?btn(tr('مزامنة الآن'),'stock-frappe-sync')+btn(tr('إيقاف مؤقت'),'stock-frappe-disable'):''}
        ${btn(tr('فصل الربط'),'stock-frappe-disconnect')}</div>`:'');
    return panel(title(),status,body,btn(tr('إعداد المزامنة'),edit,'','small','edit'));
  }

  function dialog(name) {
    const s=current();
    if (!s || name!==edit) return;
    const fields=[
      {name:'url',type:'url',label:tr('عنوان موقع Frappe'),value:s.url || 'http://127.0.0.1:8080',full:true},
      ...['apiKey','apiSecret'].map((key,i)=>({name:key,label:i?'API Secret':'API Key',
        type:'password',autocomplete:'new-password',required:!s.hasCredentials})),
      {name:'accountantRole',label:tr('دور المحاسب في Frappe'),value:s.accountantRole,maxLength:100},
      {name:'intervalMinutes',label:tr('فترة المزامنة'),value:s.intervalMinutes,
        options:[5,15,30,60,360,1440].map(n=>[n,minutes(n)])},
    ];
    const controls=formTargets(ui,{selected:s.hasCredentials?s.targets:tradeTargets});
    open(title(),tr('قراءة فقط من ERPNext'),`<form id="${edit}" data-version="${s.version}" autocomplete="off">
      ${s.hasCredentials?'<p class="caption">'+E(tr('اترك المفتاح والسر فارغين لاستخدام الاعتماد المحفوظ للموقع نفسه.'))+'</p>':''}
      <div class="form-grid">${fields.map(field).join('')}</div>
      ${controls}
      <div data-comparison aria-live="polite"></div>
      <div class="form-error" role="alert"></div>
      <div class="form-foot">
        <button type="submit" class="btn primary" value="preview">${E(tr('معاينة الفروق'))}</button>
        <button type="submit" class="btn primary" value="connect" hidden>${E(tr('تطبيق وتفعيل المزامنة'))}</button>
        <button type="button" class="btn" data-action="close-dialog">${E(tr('رجوع'))}</button>
      </div></form>`);
    const form=document.getElementById(edit);
    bindFormTargets(form.querySelector('[data-stock-targets]'),ui);
    form.closest('dialog').addEventListener('close',()=>{
      form.reset();
      form.preview=null;
    },{once:true});
    form.oninput=e=>{
      if (e.target.name==='replace' || e.target.closest('[data-target-controls]')) return;
      form.preview=null;
      form.querySelector('[data-comparison]').replaceChildren();
      form.querySelector('[value=connect]').hidden=true;
      form.querySelector('[value=preview]').hidden=false;
    };
  }
  async function finish(body) {
    await post(body);
    document.getElementById('dialog')?.close();
    await ui.workspace.refresh();
    toast(tr('تم الحفظ بنجاح'));
  }
  async function submit(form,raw,button) {
    if (!current() || form.dataset.stale) return;
    const {url,apiKey,apiSecret,accountantRole,intervalMinutes}=raw;
    const config={url,apiKey,apiSecret,accountantRole,version:Number(form.dataset.version),
      intervalMinutes:Number(intervalMinutes),targets:new FormData(form).getAll('targets')};
    if (!config.targets.length) throw Error(tr('اختر نموذجًا واحدًا على الأقل للمزامنة.'));
    if (button?.value==='connect' && form.preview) {
      try {
        return await finish({...config,action:'connect',token:form.preview.token,replace:!!raw.replace});
      } catch (error) {
        if (error.status===409 && form.isConnected) form.dispatchEvent(new Event('input'));
        throw error;
      }
    }
    form.inert=true;
    try {
      const data=await post({...config,action:'preview'});
      if (!form.isConnected || !form.closest('dialog[open]')) return;
      const blocked=data.changes.every(c=>c.state==='skipped');
      form.preview=data;
      form.querySelector('[data-comparison]').innerHTML=report(data)+(data.requiresReplace?
        `<label class="frappe-replace"><input type="checkbox" name="replace" required>${E(tr('أوافق على استبدال التخصيصات المحلية الموضحة في المعاينة.'))}</label>`:'');
      form.querySelector('[value=connect]').hidden=blocked;
      form.querySelector('[value=preview]').hidden=!blocked;
    } finally { form.inert=false; }
  }
  async function action(name) {
    const s=current();
    if (!s) return;
    if (name===edit) return ui.dialogs.openDialog(name);
    if (name==='stock-frappe-disconnect' &&
      !await confirmAction(tr('حذف اعتماد الربط وإيقاف المزامنة مع إبقاء التخصيصات الحالية؟'))) return;
    return finish({action:name.slice('stock-frappe-'.length),version:s.version});
  }
  return {render,dialog,submit,action};
}
