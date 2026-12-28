import {readDelimited,validReference} from './statement-import.js';
const columns=['ref','date','accountName','bank','isCompanyAccount','cashAccount','fxAccount','partyType','party',
  'accountType','subtype','branchCode','swift','website','accountNumber','iban','isDefault','isCreditCard','disabled'];
const batches=new WeakMap();

export function downloadTemplate({csv}) {
  return csv('bank-accounts-template',columns,[]);
}

export function parseAccounts(text,tr=String) {
  const invalid=()=>{throw Error(tr('راجع أعمدة الملف والمراجع والحسابات. الحد الأقصى 100 حساب.'));};
  const [header,...rows]=readDelimited(text,tr);
  if (!rows.length || rows.length>100 || header.some(k=>!columns.includes(k)) || header.length!==new Set(header).size ||
    !columns.slice(0,5).every(k=>header.includes(k))) invalid();
  const refs=new Set();
  return rows.map(values=>{
    if (values.length!==header.length) invalid();
    const item=Object.fromEntries(header.map((key,i)=>[key,values[i]]));
    if (!validReference(item.ref) || refs.has(item.ref) || !item.accountName || !item.bank || !item.isCompanyAccount) invalid();
    refs.add(item.ref);
    for (const flag of ['isDefault','isCompanyAccount','disabled','isCreditCard']) {
      const raw=item[flag]?.toLowerCase();
      if (raw && !['1','0','true','false'].includes(raw)) invalid();
      item[flag]=raw==='1' || raw==='true';
    }
    if (item.isCompanyAccount?(!!item.cashAccount===!!item.fxAccount || item.party || item.partyType):
      (!item.party || !['customer','supplier','employee'].includes(item.partyType) || item.cashAccount || item.fxAccount)) invalid();
    return item;
  });
}

export function openBankImport(ctx) {
  const {tr,E,dialog,btn,formHTML,table}=ctx;
  const id='acc-ba-import';
  const body='<div class="field"><label for="ba-source">'+E(tr('اختيار الملف'))+
    ' · CSV / TSV</label><input required type="file" accept=".csv,.tsv,.txt" id="ba-source"></div>'+
    '<div class="actions">'+btn(tr('تنزيل قالب CSV'),'acc-ba-template','','small')+'</div>'+
    '<p class="caption">'+E(tr('اختر 1 لحساب الشركة أو 0 لحساب الطرف. أدخل نوع الطرف بالإنجليزية واحفظ الأرقام كنص.'))+
    ' <bdi>customer / supplier / employee</bdi></p><div data-ba-preview></div>';
  dialog(tr('استيراد الحسابات'),tr('تُضاف الحسابات الجديدة معًا بعد المراجعة.'),formHTML(id,[],body));
  const form=document.getElementById(id);
  const source=form.querySelector('#ba-source'),preview=form.querySelector('[data-ba-preview]');
  const submit=form.querySelector('[type=submit]');
  submit.disabled=true;
  let selection=0;
  source.onchange=async()=>{
    const file=source.files[0],current=++selection;
    batches.delete(form);
    submit.disabled=true;
    preview.replaceChildren();
    if (!file) return;
    try {
      if (file.size>256*1024) throw Error(tr('حجم الملف كبير.'));
      const rows=parseAccounts(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()),tr);
      if (current!==selection || !form.isConnected) return;
      preview.innerHTML=table([tr('المرجع'),tr('اسم الحساب'),tr('اسم البنك'),tr('صاحب الحساب')],
        rows.map(r=>[r.ref,r.accountName,r.bank,r.cashAccount || r.fxAccount || r.party].map(E)),{compact:true});
      batches.set(form,rows);
      submit.disabled=false;
    } catch(error) {
      if (current===selection) preview.textContent=error instanceof TypeError?tr('راجع ترميز الملف.'):error.message;
    }
  };
}
export function importPayload(form) {
  return ['accounting/bank-account',{action:'import',rows:batches.get(form)}];
}
