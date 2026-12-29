import { createRegister } from './register.js';
import { paymentPreferences, paymentColumns, paymentRegister, paymentRows } from '../_components/payments/register.js';
import { paymentResults } from '../_components/payments/list.js';
import { paymentEditor } from '../_components/payments/editor.js';
import { paymentDetails, paymentSettings, paymentPrint, paymentBatch, paymentChequePreview } from '../_components/payments/details.js';

export function createPayments(ui,context,openAccounting) {
  return createRegister(ui,context,openAccounting,{
    prefix:'payments',scope:'payment',desk:'pe-desk',path:'/accounts/payments',
    preferences:paymentPreferences,columnsFor:paymentColumns,register:paymentRegister,results:paymentResults,
    emptyActions:['new','receive','pay','transfer','settings'],
    clearParams:()=>({side:'',status:'',period:'',party:'',partyType:''}),
    resetAfter:form=>['acc-payments-entry','acc-payments-submit','acc-payments-cancel'].includes(form.id),
    open(ctx,name,rows) {
      if (name==='settings') return paymentSettings(ctx);
      if (['new','receive','pay','transfer'].includes(name)) return paymentEditor(ctx,name);
      if (['draft','copy','amend'].includes(name)) return paymentEditor(ctx,name,rows[0]);
      if (name==='open') return paymentDetails(ctx,rows[0]);
      if (name==='cheque') return paymentChequePreview(ctx,paymentRows(ctx).all.find(r=>r.ref===rows[0].ref));
      if (name==='print') return paymentPrint(ctx,rows);
      return paymentBatch(ctx,name,rows);
    },
  });
}
