const endpoint='inventory/attachments';
const maxSize=512*1024;
const validId=value=>typeof value==='string' && /^[a-f0-9-]{36}$/.test(value);
const image=meta=>['image/png','image/jpeg'].includes(meta?.type);
export const isAttachment=field=>field.fieldtype==='Attach' || field.fieldtype==='Attach Image';

// Reopening an editor to change languages can replace every field. Keep
// only the stage's name and ID for this signed-in application instance.
const staged=new WeakMap();
function stages(ctx) {
  if (!staged.has(ctx.api)) staged.set(ctx.api,new Map());
  return staged.get(ctx.api);
}
function metadata(ctx,id) {
  return ctx.state?.stockAttachments?.find(file=>file.id===id) ?? staged.get(ctx.api)?.get(id);
}

export function attachmentLink(ctx,id) {
  const {E,tr}=ctx;
  const file=validId(id) && metadata(ctx,id);
  if (!file) return E(tr('المرفق غير متاح.'));
  const url='/api/'+endpoint+'?id='+encodeURIComponent(id);
  const thumb=image(file)?'<img src="'+url+'&amp;preview=1" alt="" loading="lazy" decoding="async">':'';
  return '<a class="stock-file-link" href="'+url+'&amp;download=1" download="'+E(file.name)+'">'+thumb+
    '<bdi>'+E(file.name)+'</bdi></a>';
}

async function encode(file) {
  const bytes=new Uint8Array(await file.arrayBuffer());
  let raw='';
  for (let i=0;i<bytes.length;i+=8192) raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(raw);
}

export function attachmentControl(ctx,grid,field,name,initial,path) {
  const {tr,E,api}=ctx;
  const form=grid.closest('form');
  const target=form.customConfig.target;
  const picture=field.fieldtype==='Attach Image';
  const hint=picture?tr('صورة PNG أو JPEG حتى 512 كيلوبايت.'):tr('ملف PDF أو صورة PNG أو JPEG حتى 512 كيلوبايت.');
  const box=document.createElement('div');
  box.className='field stock-custom-file';
  box.innerHTML='<label for="f-'+E(name)+'">'+E(field.label)+'</label>'+
    '<div data-attachment-file></div><input type="file" id="f-'+E(name)+'" name="'+E(name)+'" accept="'+
    (picture?'.png,.jpg,.jpeg':'.pdf,.png,.jpg,.jpeg')+'">'+
    '<input type="hidden" value="'+E(initial)+'" data-file-id>'+
    '<button type="button" class="btn small ghost" data-file-remove>'+E(tr('إزالة المرفق'))+'</button>'+
    (field.description?'<small>'+E(field.description)+'</small>':'')+
    '<small role="status" data-file-status>'+E(hint)+'</small>';
  grid.append(box);
  const preview=box.querySelector('[data-attachment-file]');
  const status=box.querySelector('[data-file-status]');
  const remove=box.querySelector('[data-file-remove]');
  const upload=box.querySelector('[type=file]');
  const value=()=>box.querySelector('[data-file-id]');
  let shown,locked=false;
  const busy=()=>box.hasAttribute('aria-busy');
  function display() {
    const id=value().value;
    if (id!==shown) {
      preview.innerHTML=id?attachmentLink(ctx,id):'';
      shown=id;
    }
    preview.hidden=!id;
    remove.hidden=locked || !id;
    remove.disabled=busy() || locked;
    upload.hidden=locked;
    upload.disabled=busy() || locked || box.hidden;
    status.hidden=locked;
  }
  function discard(id) {
    const files=stages(ctx);
    if (!files.has(id) || ctx.state.stockAttachments?.some(file=>file.id===id) ||
        [...form.querySelectorAll('[data-file-id]')].some(input=>input.value===id)) return;
    files.delete(id);
    // Unused stages expire on the server even if the browser closes offline.
    api(endpoint,{method:'POST',body:{action:'discard',id}}).catch(()=>{});
  }
  function changed(id) {
    const old=value().value;
    value().value=id;
    if (old && old!==id) discard(old);
    status.textContent=hint;
    status.classList.remove('bad');
    display();
    value().dispatchEvent(new Event('input',{bubbles:true}));
  }
  remove.onclick=()=>{if (!locked && !busy()) changed('');};
  upload.onchange=async()=>{
    const file=upload.files[0];
    upload.value='';
    if (!file || busy() || locked) return;
    box.setAttribute('aria-busy','true');
    status.classList.remove('bad');
    status.textContent=tr('جارٍ رفع المرفق…');
    display();
    try {
      if (!file.size || file.size>maxSize || !(picture?/\.jpe?g$|\.png$/i:/\.(?:pdf|png|jpe?g)$/i).test(file.name))
        throw Error(hint);
      const body={target,field:path,name:file.name,data:await encode(file)};
      const meta=await api(endpoint,{method:'POST',body});
      if (!validId(meta?.id)) throw Error(tr('المرفق غير متاح.'));
      stages(ctx).set(meta.id,meta);
      if (!box.isConnected || locked || box.hidden) discard(meta.id);
      else changed(meta.id);
    } catch (error) {
      status.textContent=error.message;
      status.classList.add('bad');
    } finally {
      box.removeAttribute('aria-busy');
      display();
    }
  };
  const read=state=>{
    locked=state.locked || !!field.role_read_only;
    if (locked) value().value=initial;
    upload.setAttribute('aria-required',String(state.required && state.visible));
    display();
    return value().value;
  };
  return {box,read};
}
