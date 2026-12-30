import { invoiceTemplates } from './sales-tax-templates.js';

// The editor and the store must agree on which statement a transaction belongs to.
export function partySide(type, values, state) {
  switch (type) {
    case 'sale':
    case 'dispose':
      return 'ar';
    case 'purchase':
    case 'flock':
    case 'asset':
    case 'asset_add':
    case 'expense':
    case 'item':
    case 'itemGroup':
      return 'ap';
    case 'open_due':
      if (values.direction === 'wages') return 'ap';
      return ['ar', 'ap'].includes(values.direction) ? values.direction : undefined;
    case 'advance':
      return ['ar', 'ap'].includes(values.direction) ? values.direction : undefined;
    case 'deferred_contract':
    case 'subscription': {
      const flow = type === 'deferred_contract' ? values.flow :
        state.accruals?.plans?.find(row => row.ref === values.planRef)?.flow ??
        state.events?.find(row => !row.voided && row.type === 'subscription_plan' && row.ref === values.planRef)?.flow;
      return flow === 'income' ? 'ar' : flow === 'expense' ? 'ap' : undefined;
    }
    case 'tax-rule': {
      const template = invoiceTemplates(state).find(row => row.ref === values.template);
      return template?.appliesTo === 'sale' ? 'ar' : template?.appliesTo === 'purchase' ? 'ap' : undefined;
    }
    case 'bank_guarantee':
      return 'both';
  }
}
