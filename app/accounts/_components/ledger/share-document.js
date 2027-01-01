export function shareDocument({tr,E,dialog},title,address) {
  const note=tr('يتطلب فتح الرابط صلاحية المحاسبة في هذه المزرعة.');
  const mail='mailto:?subject='+encodeURIComponent(title)+'&body='+encodeURIComponent(address+'\r\n\r\n'+note);
  dialog(tr('مشاركة'),title,'<div class="cca-share"><label class="field">'+E(tr('الرابط'))+
    '<input dir="ltr" readonly value="'+E(address)+'"></label><p class="caption">'+E(note)+'</p>'+
    '<div class="form-foot"><button type="button" class="btn primary" data-copy-link>'+E(tr('نسخ الرابط'))+'</button>'+
    '<a class="btn" href="'+E(mail)+'">'+E(tr('فتح تطبيق البريد'))+'</a>'+
    (navigator.share?'<button type="button" class="btn" data-share-link>'+E(tr('مشاركة عبر الجهاز'))+'</button>':'')+'</div></div>');
  const sheet=document.querySelector('#dialog .cca-share');
  const select=()=>sheet.querySelector('input').select();
  sheet.querySelector('[data-copy-link]').addEventListener('click',async({currentTarget})=>{
    select();
    try {
      await navigator.clipboard.writeText(address);
      currentTarget.textContent=tr('تم نسخ الرابط');
    } catch { select(); }
  });
  sheet.querySelector('[data-share-link]')?.addEventListener('click',async()=>{
    try { await navigator.share({title,url:address}); }
    catch (error) { if (error.name!=='AbortError') select(); }
  });
}
