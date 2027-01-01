import { fail } from './engine.mjs';
import { withholdingAccounts } from '../public/withholding-categories.js';
import { invoiceWithholding, paymentWithholding, withholdingHistory, withholdingPortion } from '../public/withholding-history.js';

const invalid=()=>fail('راجع مبلغ الاستقطاع وحساب المورد.');

// Posted documents carry the exact basis, limits applied and account. Only
// new events resolve the current definition against earlier posted amounts.
// Each pending payment leg becomes visible to the next in the transaction.
export function withholdingPosting(data,events,chart,digits) {
  const pending=new Map();
  function resolve(e,bill,gross) {
    const payment=e.type==='pay';
    const side=e.type==='sale'?'customer':'supplier';
    if (!bill || !gross || (payment && (bill.withholding || bill.side!=='ap' || bill.account==='212'))) invalid();
    if (e.postedWithholding) {
      const w=e.postedWithholding;
      if (w.category!==e.withholdingCategory || w.side!==side || w.gross!==gross ||
          !Number.isSafeInteger(w.tax) || w.tax<0 || w.net!==gross+(side==='supplier'?-w.tax:w.tax) ||
          !Number.isSafeInteger(w.net) || w.net<=0) invalid();
      return w;
    }
    const category=data.professional?.find(r=>r.kind==='tax-withholding-category' && r.code===e.withholdingCategory);
    if (!category || category.disabled || category.deleted ||
        !withholdingAccounts(chart).some(a=>a.code===category.account)) fail('التعريف غير متاح بتاريخ المستند.');
    const party=bill.party;
    const context={date:e.date,group:e.withholdingGroup || '',digits,side,party,ref:e.ref};
    const history=withholdingHistory({events},category,context);
    const quote=payment ? paymentWithholding(category,{...context,...history},bill,gross) :
      invoiceWithholding(category,{...context,...history},{net:bill.net,gross,originalTotal:bill.foreign?.total ?? gross,side});
    if (!quote) fail('لا توجد نسبة استقطاع سارية لهذا التاريخ والمجموعة.');
    const net=gross+(side==='supplier'?-quote.tax:quote.tax);
    if (!Number.isSafeInteger(net) || net<=0) invalid();
    const w={...quote,...history,category:category.code,name:category.name,account:category.account,
      version:category.version,basis:category.basis,gross,net,side,party};
    e.postedWithholding=w;
    pending.set(e.ref,w);
    return w;
  }
  function invoice(e,bill,collections,post) {
    if (!e.withholdingCategory) return;
    const w=resolve(e,bill,bill?.total);
    bill.withholding=w;
    bill.total=bill.balance=w.net;
    if (bill.foreign) bill.foreign.total=bill.foreign.balance=w.total;
    if (!w.tax) return;
    post([[bill.account,w.tax,0],[w.account,0,w.tax]]);
    collections.withhold(e,w.tax,w.gross);
  }
  function payment(e,bill,gross,wallet) {
    if (!e.withholdingCategory) return;
    const w=resolve(e,bill,gross);
    if (wallet) {
      const tax=withholdingPortion(wallet.paymentAmount,w.tax,gross);
      if (!Number.isSafeInteger(tax) || w.tax && !tax || tax>=wallet.paymentAmount) invalid();
      Object.assign(wallet,{paymentTax:tax,paymentNet:wallet.paymentAmount-tax,tax:w.tax});
    }
    return w;
  }
  return {pending,invoice,payment};
}
