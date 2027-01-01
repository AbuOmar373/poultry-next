export function disposalPanel({state,tr,E,field,sf,offsets},source) {
  const assets = (state.assets ?? []).filter(a=>a.ready && !a.disposed).map(a=>[a.code,a.code+' · '+a.name]);
  const account=state.professional?.find(r=>r.kind==='company')?.disposalAccount;
  const fallback=offsets.ar.some(([code])=>code===account)?account:'519';
  return '<fieldset class="je-disposal" hidden disabled><legend>'+E(tr('قيد استبعاد أصل'))+'</legend>'+
    '<div class="form-grid">'+field(sf('asset',tr('الأصل'),assets,source.asset))+
    field(sf('lossAccount',tr('حساب خسارة الاستبعاد'),offsets.ar,source.lossAccount || fallback))+'</div>'+
    '<p class="caption" role="status"></p><div class="je-footer">'+
    '<button type="button" class="btn small" data-je-disposal>'+E(tr('جلب بنود الاستبعاد'))+'</button>'+
    '<button type="button" class="btn small ghost" data-je-reset-disposal>'+E(tr('إزالة بنود الاستبعاد'))+'</button>'+
    '</div></fieldset>';
}

const sameRequest = (a,b)=>a?.asset===b.asset && a.date===b.date && a.lossAccount===b.lossAccount;

export function attachDisposal(ctx,form,snapshot,replaceLines) {
  const {tr,state,api,isCurrent} = ctx;
  const f = form.elements, panel = form.querySelector('.je-disposal');
  const generate = panel.querySelector('[data-je-disposal]');
  const reset = panel.querySelector('[data-je-reset-disposal]');
  const info = panel.querySelector('[role=status]');
  const draft = form.querySelector('[data-je-draft]');
  const request = ()=>({asset:f.asset.value,date:f.date.value,lossAccount:f.lossAccount.value});
  let pending, failure = '';
  function lock(value) {
    form.disposal = value;
    if (value) f.voucherType.value = 'asset_disposal';
    for (const option of f.voucherType.options) option.disabled = !!value && option.value!=='asset_disposal';
  }
  if (snapshot) lock(snapshot);

  function update(changed='') {
    if (changed && !['date','asset','lossAccount','voucherType'].includes(changed)) return;
    const active = f.voucherType.value==='asset_disposal';
    const selected = request();
    if (pending && (!active || !sameRequest(pending,selected))) {
      pending.controller.abort();
      pending = undefined;
    }
    if (changed) failure = '';
    panel.disabled = panel.hidden = !active;
    form.classList.toggle('je-disposal-active',active);
    if (!active) return;
    if (f.journalTemplate) f.journalTemplate.disabled = true;
    const asset = state.assets?.find(a=>a.code===selected.asset && a.ready && !a.disposed);
    const ready = asset && asset.ready<=selected.date && selected.lossAccount;
    const valid = ready && !failure && !pending && sameRequest(form.disposal,selected) &&
      form.disposal.versionRef===asset.versionRef;
    const message = failure || (pending ? tr('جارٍ احتساب بنود الاستبعاد…') :
      !ready ? tr('اختر أصلًا جاهزًا بتاريخ الترحيل وحساب خسارة.') :
      !valid ? tr('اجلب بنود الاستبعاد من جديد عند تغيير الأصل أو التاريخ أو حساب الخسارة.') : '');
    info.textContent = message || tr('سيُستبعد الأصل عند الاعتماد. لإعادته ألغِ القيد.');
    info.classList.toggle('bad',!!failure || !pending && !!form.disposal && !valid);
    f.asset.setCustomValidity(message);
    draft.disabled = !valid;
    reset.hidden = !form.disposal;
    generate.disabled = !!pending || !ready;
    form.classList.toggle('je-disposal-pending',!valid);
  }
  generate.addEventListener('click',async()=>{
    if (generate.disabled || !f.date.reportValidity()) return;
    const selected = request();
    const token = pending = {...selected,controller:new AbortController()};
    failure = '';
    update();
    // Never apply a late response after a selection, farm or dialog changed.
    const current = ()=>pending===token && isCurrent() && form.closest('dialog')?.open &&
      sameRequest(selected,request()) && f.voucherType.value==='asset_disposal';
    try {
      const result = await api('accounting/journal-entry',{method:'POST',body:{action:'disposal',...selected},
        signal:token.controller.signal});
      if (!current()) return;
      const asset = state.assets.find(a=>a.code===selected.asset);
      if (!sameRequest(result,selected) || !result.versionRef || result.versionRef!==asset.versionRef ||
          !Array.isArray(result.lines) || result.lines.length<2)
        throw new Error(tr('تغيّرت بيانات الأصل. حدّث القائمة وأعد جلب بنود الاستبعاد.'));
      const refresh = selected.asset===form.disposal?.asset;
      if (f.journalTemplate) f.journalTemplate.value = '';
      lock({...selected,versionRef:result.versionRef});
      pending = undefined;
      replaceLines(result.lines,refresh);
      form.querySelector('.je-preview').open = true;
    } catch (error) {
      if (!current()) return;
      pending = undefined;
      failure = error.message || tr('تعذر الاتصال');
      update();
    }
  });
  reset.addEventListener('click',()=>{
    pending?.controller.abort();
    pending = undefined;
    failure = '';
    lock(null);
    replaceLines([{},{}]);
  });
  return update;
}
