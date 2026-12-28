import {localAccounts} from './local-statement.js';
import {bankMoney,sourceKey} from './review.js';
import {bankRemaining} from './distribution.js';

const ownerType=i=>i.account==='212'?'employee':i.side==='ar'?'customer':'supplier';

export function open(ctx,action,source) {
  const {state,tr,E,tf,sf,formHTML,dialog}=ctx;
  const row=state.bankFeed?.rows.find(r=>r.id===source);
  if (!row || !bankRemaining(row) || row.date<=(state.closedThrough || '')) return;
  const account=localAccounts(ctx).find(c=>c.key===sourceKey(row));
  if (!account || account.disabled) return;
  const {id,date,amount,cashAccount,fxAccount,manual,version=0}=row;
  const {currency,precision}=account;
  const snapshot={id,date,amount,cashAccount,fxAccount,manual,currency,precision,version,remainingAmount:bankRemaining(row)};
  const types=[['customer',tr('عميل')],['supplier',tr('مورد')],['employee',tr('الموظف')],['other',tr('أخرى')]];
  const fields=[
    {...tf('reference',tr('الرقم المرجعي'),row.reference,false),maxLength:140,full:true},
    sf('partyType',tr('نوع الطرف'),types,row.partyType,false),
    {...sf('partyRef',tr('الطرف'),[],undefined,false),emptyLabel:tr('طرف جديد')},
    {...tf('party',tr('اسم الطرف'),row.party,false),full:true},
    {...tf('comment',tr('ملاحظات'),row.comment,false),maxLength:250,full:true},
  ];
  const original=[date,row.description,row.memo].filter(Boolean).join(' · ');
  const details='<div class="callout">'+E(original)+' · '+bankMoney(ctx,account,amount)+
    '<p class="caption">'+E(tr('لا يغيّر التعديل بيانات كشف البنك الأصلية.'))+'</p></div>';
  dialog(tr('تعديل الحركة البنكية'),account.label,details+
    formHTML(action,fields,'','data-transaction="'+E(JSON.stringify(snapshot))+'"'));
  const f=document.getElementById(action).elements;
  function updateParty() {
    const typed=!!f.partyType.value && !f.partyRef.value;
    f.party.required=typed;
    f.party.disabled=f.party.closest('.field').hidden=!typed;
  }
  function choices(selected) {
    const parties=new Map();
    for (const i of state.invoices) {
      if (ownerType(i)!==f.partyType.value) continue;
      const key=i.partyKey || i.party;
      if (!parties.has(key) || selected===i.ref) parties.set(key,i);
    }
    const list=[...parties.values()].sort((a,b)=>a.party.localeCompare(b.party));
    f.partyRef.replaceChildren(new Option(tr('طرف جديد'),''),
      ...list.map(i=>new Option(i.party+' · '+i.ref,i.ref)));
    f.partyRef.disabled=f.partyRef.closest('.field').hidden=!list.length;
    if (selected && list.some(i=>i.ref===selected)) f.partyRef.value=selected;
    updateParty();
  }
  f.partyType.addEventListener('change',()=>{
    f.party.value='';
    choices();
  });
  f.partyRef.addEventListener('change',updateParty);
  choices(row.partyRef);
}

export function payload(form,raw) {
  const {partyType='',party='',partyRef='',reference='',comment=''}=raw;
  return ['accounting/bank-transaction',{...JSON.parse(form.dataset.transaction),
    partyType,party,partyRef,reference,comment}];
}
