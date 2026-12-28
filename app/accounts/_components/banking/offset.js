import {minorUnits} from '../../../../public/invoice-currency.js';
import {normalizeSearch} from '../../../../public/search-text.js';
import {bankRemaining} from './distribution.js';

const key=r=>r.fxAccount?'fx:'+r.fxAccount:r.cashAccount;
const locked=(r,state)=>r.date<=(state.closedThrough || '');
const snapshot=r=>({id:r.id,date:r.date,amount:r.amount,remainingAmount:bankRemaining(r),...(r.manual?{manual:true}:{})});
const identity=c=>({...c.fxAccount?{fxAccount:c.fxAccount}:{cashAccount:c.cashAccount},currency:c.currency,precision:c.precision});
const format=(n,c)=>(n/10**c.precision).toFixed(c.precision);

export function oppositeRows(state,source,from,to) {
  if (!source || !bankRemaining(source) || locked(source,state)) return [];
  const rank=r=>Number(bankRemaining(r)===bankRemaining(source))*4+
    Number(!!r.reference && normalizeSearch(r.reference)===normalizeSearch(source.reference || ''))*3+
    Number(!!r.party && r.party===source.party && r.partyType===source.partyType)*2+Number(r.date===source.date);
  return state.bankFeed.rows.filter(r=>key(r)===key(source) && Math.sign(r.amount)!==Math.sign(source.amount) &&
    !locked(r,state) && r.date>=from && r.date<=to && bankRemaining(r) &&
    (!source.fxAccount || r.precision===source.precision && r.currency===source.currency))
    .sort((a,b)=>rank(b)-rank(a) || b.date.localeCompare(a.date));
}

export function undoButton({tr,btn,state},row,part) {
  if (locked(row,state) || part.peerDate<=(state.closedThrough || '')) return '';
  return btn(tr('إلغاء المطابقة'),'acc-br-unpair',JSON.stringify([row.id,part.ref]),'small danger');
}

export function openOffset(ctx,action,value,accounts) {
  const {params,state,dialog,E,formHTML,tr,tf,sf,nf}=ctx;
  const undo=action==='acc-br-unpair';
  const [id,ref]=undo?JSON.parse(value):[value];
  const row=state.bankFeed.rows.find(r=>r.id===id);
  if (!row || locked(row,state)) return;
  const c=accounts.find(a=>a.key===key(row));
  if (!c) return;
  const title=undo?tr('إلغاء المطابقة'):tr('مطابقة حركة عكسية');
  const label=r=>[r.date,r.description,r.reference,r.party,format(bankRemaining(r),c),c.currency].filter(Boolean).join(' · ');
  const attrs='data-source="'+E(JSON.stringify(identity(c)))+'"';
  if (undo) {
    const part=row.allocations?.find(a=>a.offset && a.ref===ref);
    if (!part || part.peerDate<=(state.closedThrough || '')) return;
    const note=[row.description,part.transactionRef,format(part.allocatedAmount,c),c.currency].join(' · ');
    return dialog(title,note,formHTML(action,[{...tf('reason',tr('سبب الإلغاء')),maxLength:500,full:true}],'',
      attrs+' data-ref="'+E(ref)+'"'));
  }
  const peers=oppositeRows(state,row,params.get('bfFrom'),params.get('bfTo'));
  if (!peers.length || c.disabled) return;
  const max=peer=>format(Math.min(bankRemaining(row),bankRemaining(peer)),c);
  const step=String(1/10**c.precision);
  const fields=[{...sf('peer',title,peers.map(p=>[p.id,label(p)]),peers[0].id),full:true},
    {...nf('amount',tr('مبلغ المطابقة')+' · '+c.currency,max(peers[0]),step,step),max:max(peers[0]),full:true}];
  const help='<p class="callout">'+E(tr('تُسوّى الحركتان المتعاكستان في الحساب نفسه دون إنشاء قيد أو تحويل أموال.'))+'</p>';
  dialog(title,label(row),formHTML(action,fields,help,attrs+' data-row="'+E(JSON.stringify(snapshot(row)))+'"'));
  const form=document.getElementById(action);
  const {peer,amount}=form.elements;
  const update=()=>{
    const p=peers.find(r=>r.id===peer.value);
    form.dataset.peer=p?JSON.stringify(snapshot(p)):'';
    amount.value=amount.max=p?max(p):'';
  };
  peer.addEventListener('change',update);
  update();
}

export function offsetPayload(form,raw) {
  const source=JSON.parse(form.dataset.source);
  if (form.dataset.ref) return ['accounting/bank-offset',{...source,ref:form.dataset.ref,reason:raw.reason}];
  const peer=JSON.parse(form.dataset.peer);
  if (peer.id!==raw.peer) throw new Error('Invalid selection');
  return ['accounting/bank-offset',{...source,rows:[JSON.parse(form.dataset.row),peer],
    allocatedAmount:minorUnits(raw.amount,source.precision)}];
}
