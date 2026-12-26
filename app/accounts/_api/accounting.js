import { extensionFor } from '../_components/extensions.js';
import { salesRequest } from '../_components/invoices/sales-forms.js';
import { accountingPayload } from './ledger.js';

// The shared save callback carries the active farm, language, session and
// translation status. Capture the selected budget month before any async work.
export async function saveAccountingForm(save, form, raw, month) {
  const payload = form.id.startsWith('acc-sales-') ? salesRequest : extensionFor(form.id)?.payload ?? accountingPayload;
  const [path, values] = payload(form, raw);
  const body = path === 'accounting/budget' ? { ...values, month } : values;
  const result = await save(path, body);
  return { path, result };
}
