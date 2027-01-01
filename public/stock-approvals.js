// Only inventory operations which can be validated and replayed in one
// tenant transaction belong here. External bookings must never be simulated.
const orders=['submit','transfer','receive','return','reverse','stop','resume','reserve','release','close','cancel'];
const notes=['submit','bill','cancel-bill','return','cancel-return','cancel'];
export const approvalTargets={
  'stock-sales-order':['submit','bill','cancel-bill','reserve','release','stop','resume','close','cancel'],
  'stock-purchase-order':['submit','bill','cancel-bill','stop','resume','close','cancel'],
  'stock-request':['submit','reserve','release','stop','resume','cancel'],
  'stock-voucher':['submit','receive','cancel'],
  'stock-work-order':orders,
  'stock-subcontract-order':[...orders,'return-rejected','return-products'],
  'stock-subcontract-purchase':['submit','cancel'],
  'stock-purchase-receipt':notes,
  'stock-delivery-note':notes,
  'stock-bom':['submit','cancel'],
  'stock-landed-cost':['submit','cancel'],
  'stock-standard-cost':['submit','cancel'],
};
export const voucherPurposes=['transfer','waste','consume','adjust','open_stock','stock_issue','stock_receipt','repack','disassemble'];
export const supplierTargets=['stock-purchase-order','stock-subcontract-purchase','stock-subcontract-order','stock-purchase-receipt'];
export const amountCondition=(target,action)=>
  ['stock-sales-order','stock-purchase-order','stock-purchase-receipt','stock-delivery-note'].includes(target) && ['bill','cancel-bill'].includes(action)?true:
  ['stock-work-order','stock-subcontract-order'].includes(target)?['submit','cancel','receive'].includes(action):
    ['stock-sales-order','stock-purchase-order','stock-subcontract-purchase','stock-purchase-receipt','stock-delivery-note','stock-landed-cost'].includes(target) &&
      ['submit','cancel'].includes(action);

export function mayReview(request,user) {
  if (request.status!=='pending') return false;
  const step=request.steps[request.step];
  return step?.transitions?reviewChoices(request,user).length>0:mayAct(step,user,request.requester);
}

export const conditionFields=(target,action)=>['qty','rejectedQty','item','location',
  ...(supplierTargets.includes(target)?['supplier']:[]),
  ...(amountCondition(target,action) || target==='stock-subcontract-order' && action==='return-products'?['amount']:[])];
export const conditionOperators=field=>['qty','amount','rejectedQty'].includes(field)
  ?['gte','gt','eq','lt','lte','ne']:['eq','ne'];

export function mayAct(step,user,requester) {
  return !!step && step.role===user.role && (!step.username || step.username===user.username) &&
    (step.allowSelf || requester!==user.username);
}

// A back transition may revisit an actual reviewer, never a skipped state.
// The server validates the exact transition index against these same choices.
export function reviewChoices(request,user) {
  if (request.status!=='pending') return [];
  return (request.steps[request.step]?.transitions ?? []).flatMap((t,index)=>{
    if (!mayAct(t,user,request.requester) || t.to<request.step && !request.path?.includes(t.to)) return [];
    return [{...t,index}];
  });
}
