import { createRegister } from './register.js';
import { currencyPrecision } from '../../../public/base-currency.js';
import { collectDimensions } from '../../../public/accounting-dimensions.js';
import { accountingPageContext } from '../_components/workspace.js';
import { addPaymentPart, openParts, paymentLine } from '../_components/payments/installments.js';
import { paymentPreferences, paymentColumns, paymentRegister, paymentRows } from '../_components/payments/register.js';
import { paymentResults } from '../_components/payments/list.js';
import { paymentEditor } from '../_components/payments/editor.js';
import { paymentDetails, paymentSettings, paymentPrint, paymentBatch, paymentChequePreview } from '../_components/payments/details.js';

export function createPayments(ui,context,openAccounting) {
  const register=createRegister(ui,context,openAccounting,{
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
  function splitQuickPayment(form) {
    const {state,tr}=context();
    const f=form.elements;
    const invoice=()=>state.invoices.find(r=>r.ref===f.invoice.value);
    const button=document.createElement('button');
    button.type='button';
    button.className='btn small ghost';
    button.dataset.splitPayment='';
    button.textContent=tr('توزيع على عدة أقساط');
    f.installmentNo.closest('.field').append(button);
    const toggle=()=>{button.hidden=openParts(invoice()).length<2;};
    form.addEventListener('input',toggle);
    form.addEventListener('change',toggle);
    toggle();
    button.onclick=()=>{
      const bill=invoice();
      if (!bill || openParts(bill).length<2) return;
      const {amount,installmentNo,...raw}=Object.fromEntries(new FormData(form));
      const lines=[paymentLine(bill,{installmentNo,amount})];
      if (!addPaymentPart(lines,0,bill.foreign?.precision ?? currencyPrecision(state)))
        return ui.widgets.toast(tr('راجع القسط ورصيده المتبقي.'),true);
      const entries=lines.map(r=>({invoice:r.ref,installmentNo:r.installmentNo,amount:r.entryAmount}));
      const event={...raw,...collectDimensions(raw),type:form.dataset.type,party:bill.party,partyKey:bill.partyKey,entries};
      const dialog=form.closest('dialog');
      dialog.reopen=()=>paymentEditor(accountingPageContext(context(),'/accounts/payments'),'split',{event});
      dialog.reopen();
    };
  }
  return {...register,splitQuickPayment};
}
