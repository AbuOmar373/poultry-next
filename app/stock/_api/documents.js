export function stockApi(api) {
  const post = (path,body) => api(path,{method:'POST', body});
  return {
    payroll: body => post('inventory/payroll',body),
    save: body => post('inventory/document',body),
    note: (purchase,cancel,body) => post('accounting/' + (purchase?'purchase-receipt':'sales-delivery') + (cancel?'-cancel':''),body),
  };
}
