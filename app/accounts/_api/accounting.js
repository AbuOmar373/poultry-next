import { extensionFor } from '../_components/extensions.js';
import { salesRequest } from '../_components/invoices/sales-forms.js';
import { paymentPayload } from '../_components/payments/editor.js';
import { paymentBatchRequest } from '../_components/payments/details.js';
import { journalPayload } from '../_components/journals/editor.js';
import { automationPayload } from '../_components/journals/automation.js';
import { journalBatchRequest } from '../_components/journals/details.js';
import { accountingPayload } from './ledger.js';

async function receipt(file) {
  const bytes=new Uint8Array(await file.arrayBuffer());
  let binary='';
  for (let offset=0;offset<bytes.length;offset+=8192)
    binary+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return {name:file.name,data:btoa(binary)};
}

// The shared save callback carries the active farm, language, session and
// translation status. Capture the selected budget month before any async work.
export async function saveAccountingForm(save, form, raw, month) {
  const payload = form.id==='acc-journal' && form.dataset?.journalEntry ? journalPayload :
    form.jeCommand ? automationPayload : form.id.startsWith('acc-journals-') ? journalBatchRequest :
    form.id==='acc-payments-entry' ? paymentPayload :
    form.id.startsWith('acc-payments-') ? paymentBatchRequest :
    form.id.startsWith('acc-sales-') ? salesRequest : extensionFor(form.id)?.payload ?? accountingPayload;
  const [path, values] = payload(form, raw);
  if (form.id==='acc-feed-entry') {
    const input=form.querySelector('[data-bank-files]');
    const files=Array.from(input?.files || []);
    if (files.length>4 || files.reduce((n,f)=>n+f.size,0)>512*1024)
      throw Error(input.parentElement.querySelector('small').textContent);
    if (files.length) values.attachments=await Promise.all(files.map(receipt));
  }
  const body = path === 'accounting/budget' ? { ...values, month } : values;
  const result = await save(path, body);
  return { path, result };
}
