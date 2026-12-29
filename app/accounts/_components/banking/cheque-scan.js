// A scan is a local alignment aid. No field in this panel has a name and
// only the bounded, re-encoded canvas can be stored, never the source file.
export function chequeScanKey({tenant,sessionKey,state,isCurrent},ref) {
  if (!ref || !tenant || sessionKey?.tenant!==tenant || !sessionKey.username ||
      !['live','demo'].includes(state.mode) || !isCurrent?.() ||
      !state.banking.templates.some(t=>t.ref===ref)) return null;
  return [tenant,sessionKey.username,state.mode,ref];
}

function record(key,action,value) {
  return new Promise((resolve,reject)=>{
    const open = indexedDB.open('bayyad.cheque-scans',1);
    open.onupgradeneeded = ()=>open.result.createObjectStore('scans');
    open.onerror = ()=>reject(open.error);
    open.onsuccess = ()=>{
      const db = open.result;
      try {
        const write = action==='put' || action==='delete';
        const tx = db.transaction('scans',write?'readwrite':'readonly');
        const scans = tx.objectStore('scans');
        const request = action==='put' ? scans.put(value,key) : scans[action](key);
        tx.oncomplete = ()=>resolve(request.result);
        tx.onabort = ()=>reject(tx.error);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

export async function validChequeImage(blob) {
  if (!(blob instanceof Blob) || blob.size>5*1024*1024) return false;
  const bytes = new Uint8Array(await blob.slice(0,12).arrayBuffer());
  const starts = (...head)=>head.every((b,i)=>bytes[i]===b);
  if (blob.type==='image/png') return starts(137,80,78,71,13,10,26,10);
  if (blob.type==='image/jpeg') return starts(255,216,255);
  return blob.type==='image/webp' && starts(82,73,70,70) &&
    String.fromCharCode(...bytes.slice(8))==='WEBP';
}

// Call again after replacing the proof markup. Real cheque printing has no scan panel.
export function bindChequeScan(ctx,root,initialRef) {
  const {E,tr} = ctx;
  const editor = root.querySelector('[data-cp-proof]');
  const area = editor || root.querySelector('article');
  const controls = document.createElement('div');
  const button = (attr,title,style='')=>'<button type="button" class="btn small '+style+'" data-cp-'+attr+
    ' hidden>'+E(title)+'</button>';
  controls.className='cp-scan';
  controls.hidden=true;
  controls.innerHTML = (editor ?
    '<label class="field"><span>'+E(tr('صورة الشيك للمحاذاة'))+'</span>'+
    '<input data-cp-image type="file" accept="image/jpeg,image/png,image/webp"><small>'+
    E(initialRef ? tr('استخدم صورة مطموسة البيانات. لا تُرسل الصورة إلى الخادم ولا تُطبع. احفظها على جهاز موثوق فقط.') :
      tr('صورة محلية للمعاينة فقط، لا تُحفظ ولا تُطبع.'))+'</small></label>':'')+
    '<div class="actions">'+button('scan-load',tr('عرض الصورة المحفوظة'))+
    button('remove',tr('إخفاء الصورة'),'ghost')+
    button('scan-save',tr('حفظ الصورة في هذا المتصفح'))+
    button('scan-delete',tr('حذف الصورة من المتصفح'),'danger')+'</div>'+
    '<div class="cp-scan-options" hidden><label class="field"><span>'+E(tr('عتامة الصورة'))+
    ' <output></output></span><input type="range" min="0" max="100" step="5" value="55" data-cp-scan-opacity></label>'+
    '<label class="field"><span>'+E(tr('ملاءمة الصورة'))+'</span><select data-cp-scan-fit>'+
    '<option value="cover">'+E(tr('تغطية الشيك'))+'</option>'+
    '<option value="contain">'+E(tr('إظهار الصورة كاملة'))+'</option>'+
    '<option value="fill">'+E(tr('تمديد لأبعاد الشيك'))+'</option></select></label></div>'+
    '<p class="caption" role="status" data-cp-scan-status></p><p class="bad" role="alert" data-cp-image-error></p>';
  area.before(controls);

  const get = attr=>controls.querySelector('[data-cp-'+attr+']');
  const upload = get('image'), issue = get('image-error'), status = get('scan-status');
  const save = get('scan-save'), load = get('scan-load'), erase = get('scan-delete'), hide = get('remove');
  const opacity = get('scan-opacity'), fit = get('scan-fit');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  const listeners = new AbortController();
  const {signal} = listeners;
  let ref, key, saved=false, busy=false, epoch=0;
  function clear(keepInput=false) {
    if (upload && !keepInput) upload.value='';
    canvas.width=0;
    canvas.remove();
    issue.textContent=status.textContent='';
    opacity.value='55';
    fit.value='cover';
  }
  function display() {
    controls.hidden=!editor && !saved && !status.textContent && !issue.textContent;
    controls.querySelector('.cp-scan-options').hidden=hide.hidden=!canvas.width;
    load.hidden=!saved || !!canvas.width;
    erase.hidden=!saved;
    save.hidden=!editor || !canvas.width || !key;
    for (const el of controls.querySelectorAll('button,input,select')) el.disabled=busy;
    if (canvas.width) {
      canvas.style.objectFit=fit.value;
      canvas.style.opacity=opacity.value/100;
      controls.querySelector('output').value=opacity.value+'%';
      area.querySelector('.cp-paper')?.prepend(canvas);
    }
  }
  async function run(action) {
    const id = ++epoch;
    const current = ()=>epoch===id && root.isConnected && !signal.aborted && ctx.isCurrent();
    busy=true;
    issue.textContent=status.textContent='';
    display();
    try {
      if (current()) await action(current);
    } catch {
      if (current()) issue.textContent=tr('تعذّر الوصول إلى الصورة في هذا المتصفح.');
    } finally {
      if (current()) { busy=false; display(); }
    }
  }
  async function draw(blob,current) {
    const image = await createImageBitmap(blob);
    try {
      if (!current()) return;
      const scale = Math.min(1,1600/image.width,1200/image.height);
      canvas.width = Math.max(1,Math.round(image.width*scale));
      canvas.height = Math.max(1,Math.round(image.height*scale));
      canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    } finally { image.close(); }
  }
  controls.addEventListener('input',event=>{
    event.stopPropagation();
    status.textContent='';
    display();
  },{signal});
  upload?.addEventListener('change',()=>run(async current=>{
    const file = upload.files[0];
    clear(true);
    if (!file) return;
    try {
      if (!await validChequeImage(file)) throw Error();
      if (current()) await draw(file,current);
    } catch {
      if (!current()) return;
      clear();
      issue.textContent=tr('اختر صورة PNG أو JPEG أو WebP حتى 5 ميغابايت.');
    }
  }),{signal});
  hide.addEventListener('click',()=>{ clear(); display(); },{signal});
  save.addEventListener('click',()=>run(async current=>{
    if (!editor || !canvas.width || !key) return;
    const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    if (!blob) throw Error();
    if (!current()) return;
    await record(key,'put',{blob,fit:fit.value,opacity:Number(opacity.value)});
    if (current()) {
      saved=true;
      status.textContent=tr('حُفظت الصورة في هذا المتصفح فقط.');
    }
  }),{signal});
  load.addEventListener('click',()=>run(async current=>{
    if (!key || !saved) return;
    const entry = await record(key,'get');
    if (!current()) return;
    if (!entry) { saved=false; throw Error(); }
    if (entry.blob?.type!=='image/png' || entry.blob.size>8*1024*1024) throw Error();
    fit.value=['cover','contain','fill'].includes(entry.fit) ? entry.fit : 'cover';
    opacity.value=Number.isFinite(entry.opacity) ? entry.opacity : 55;
    await draw(entry.blob,current);
  }),{signal});
  erase.addEventListener('click',()=>run(async current=>{
    if (!key || !saved) return;
    await record(key,'delete');
    if (current()) {
      saved=false;
      clear();
      status.textContent=tr('حُذفت الصورة من هذا المتصفح.');
    }
  }),{signal});
  root.closest('dialog')?.addEventListener('close',()=>{
    clear();
    controls.remove();
    listeners.abort();
  },{once:true});
  return function redraw(selected=initialRef) {
    if (signal.aborted) return;
    if (selected!==ref) {
      ++epoch;
      ref=selected;
      clear();
      busy=saved=false;
      key=chequeScanKey(ctx,ref);
      // Check existence without reading any pixels. Viewing is a separate action.
      if (key) return run(async current=>{
        const found = await record(key,'getKey');
        if (current()) saved=!!found;
      });
    }
    display();
  };
}
