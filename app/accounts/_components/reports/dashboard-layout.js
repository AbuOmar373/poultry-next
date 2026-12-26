// Local display choices never contain ledger values or change the shared
// accounting configuration. A link in another profile opens the standard view.
function storageKey({tenant,sessionKey,state}) {
  return 'bayyad.dashboard.'+JSON.stringify([tenant,sessionKey.username,state.mode]);
}
function readLayouts(ctx) {
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey(ctx)) || '[]');
    return entries.filter(v=>v && /^[a-f0-9]{32}$/.test(v.id) && typeof v.name==='string' &&
      v.name.length<=50 && Array.isArray(v.visible) && v.visible.length>0);
  } catch { return []; }
}
export function dashboardLayout(ctx) {
  const entries = readLayouts(ctx);
  const current = entries.find(v=>v.id===ctx.params.get('board'));
  return {entries,current,show:key=>!current || current.visible.includes(key)};
}
export function layoutControls({tr,E,btn},{entries,current}) {
  const picker = !entries.length ? '' : '<select class="select-top" data-acc-filter="board" aria-label="'+
    E(tr('لوحة القيادة'))+'"><option value="">'+E(tr('اللوحة الأساسية'))+'</option>'+
    entries.map(v=>'<option value="'+v.id+'"'+(v===current?' selected':'')+'>'+E(v.name)+'</option>').join('')+'</select>';
  return picker+(current?btn(tr('تعديل'),'acc-dash-edit',current.id,'small','edit'):'')+
    btn(entries.length?tr('لوحة جديدة'):tr('تخصيص اللوحة'),'acc-dash-edit','','small',entries.length?'plus':'settings');
}
export function editLayout(ctx,widgets,id) {
  const {E,tr,dialog,formHTML,tf} = ctx;
  const current = readLayouts(ctx).find(v=>v.id===id);
  const list = (heading,items)=>'<fieldset><legend>'+E(heading)+'</legend>'+
    items.map(([key,label])=>'<label class="checkbox-row"><input type="checkbox" name="'+key+'"'+
      (!current || current.visible.includes(key)?' checked':'')+'> '+E(label)+'</label>').join('')+'</fieldset>';
  const remove = current ? '<label class="checkbox-row bad"><input type="checkbox" name="remove"> '+
    E(tr('حذف هذه اللوحة المخصصة عند الحفظ'))+'</label>' : '';
  dialog(tr('تخصيص اللوحة'),tr('تُحفظ اختيارات العرض في هذا المتصفح لحسابك ومزرعتك فقط.'),
    formHTML('acc-dash-layout',[{...tf('boardName',tr('اسم اللوحة'),current?.name || ''),full:true,maxLength:50}],
      list(tr('المؤشرات'),widgets.cards)+list(tr('الرسوم البيانية'),widgets.charts)+remove,
      'data-board="'+E(id)+'"'));
}
export function saveLayout(ctx,widgets,id,raw) {
  const {tr} = ctx;
  const entries = readLayouts(ctx);
  if (id && !entries.some(v=>v.id===id)) throw new Error(tr('تعذّر حفظ إعدادات اللوحة في المتصفح.'));
  const next = entries.filter(v=>v.id!==id);
  const name = raw.boardName.trim();
  const visible = [...widgets.cards,...widgets.charts].filter(([key])=>raw[key]==='on').map(([key])=>key);
  const remove = id && raw.remove==='on';
  if (!remove) {
    if (!name || name.length>50 || next.some(v=>v.name===name)) throw new Error(tr('أدخل اسمًا فريدًا للوحة.'));
    if (!visible.length) throw new Error(tr('اختر مؤشرًا أو رسمًا واحدًا على الأقل.'));
    if (!id) id = crypto.randomUUID().replaceAll('-','');
    next.push({id,name,visible});
  }
  try { localStorage.setItem(storageKey(ctx),JSON.stringify(next)); }
  catch { throw new Error(tr('تعذّر حفظ إعدادات اللوحة في المتصفح.')); }
  return remove ? '' : id;
}
