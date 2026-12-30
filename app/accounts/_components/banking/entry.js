import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {collectDimensions} from '../../../../public/accounting-dimensions.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {accountLabel} from '../ledger/account-scope.js';
import {setupFields} from '../ledger/templates.js';
import {decimal} from '../payments/allocation.js';
import {bankRemaining} from './distribution.js';
import {bankPayment} from './entry-payment.js';

const editors=new WeakMap();
const action='acc-feed-entry';

export function captureBankEntry(form) {
  const previous=editors.get(form)?.snapshot();
  const files=form.querySelector('[data-bank-files]')?.files;
  return ()=>{
    const next=document.getElementById(action);
    if (previous && next && next!==form) {
      editors.get(next)?.restore(previous);
      if (files?.length) next.querySelector('[data-bank-files]').files=files;
    }
  };
}

export function bankEntryRequest(form,raw) {
  const body=editors.get(form)?.request(raw);
  if (!body) throw Error(form.id);
  return ['accounting/bank-entry',body];
}

export function openBankEntry(ctx,source,defaults={}) {
  const {state,tr,E,sf,tf,nf,df,F,newRef,field,dialog,formHTML,noteField}=ctx;
  const rows=[...(defaults.rows?.length?defaults.rows:[source])].sort((a,b)=>a.date.localeCompare(b.date));
  const {date,cashAccount,fxAccount,manual}=rows[0];
  const incoming=source.amount>0,base=baseCurrency(state);
  const precision=fxAccount?source.precision:currencyPrecision(state);
  const currency=fxAccount?source.currency:base;
  const total=rows.reduce((n,row)=>n+bankRemaining(row),0);
  if (!rows.some(r=>r.id===source.id) || rows.length>100 || new Set(rows.map(r=>r.id)).size!==rows.length ||
      !Number.isSafeInteger(total) || rows.some(r=>r.cashAccount!==cashAccount || r.fxAccount!==fxAccount ||
        !!r.manual!==!!manual || (r.amount>0)!==incoming || r.date<=state.closedThrough || !bankRemaining(r)))
    return ctx.toast(tr('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.'),true);
  const copy=r=>({id:r.id,date:r.date,amount:r.amount,remainingAmount:bankRemaining(r)});
  const snapshot=rows.map(copy);
  const format=n=>F(n/10**precision,precision)+' '+currency;
  const active=state.chartOfAccounts.filter(a=>!a.isGroup && !a.frozen && !a.disabled);
  const option=a=>[a.code,accountLabel(a)];
  const cash=active.filter(a=>a.cash && a.code!==cashAccount).map(option);
  const counter=active.filter(a=>a.manual && !a.cash).map(option);
  const expenses=active.filter(a=>a.manual && a.group==='expense').map(option);
  const types=[...(!fxAccount?[['journal',tr('قيد بنكي')]]:[]),
    ['payment',incoming?tr('سند قبض'):tr('سند صرف')],...(cash.length?[['transfer',tr('تحويل داخلي')]]:[])];
  const kind=types.some(([key])=>key===defaults.kind)?defaults.kind:types[0][0];
  const setup=setupFields('journal',ctx).filter(f=>f.name!=='project');
  const centers=setup.find(f=>f.name==='center');
  const method=setupFields(incoming?'receive':'pay',ctx).find(f=>f.name==='paymentMode');
  const referenceNo=(source.reference || source.description || source.id).slice(0,140);
  const firstOpen=state.closedThrough?new Date(Date.parse(state.closedThrough)+86400000).toISOString().slice(0,10):state.start;
  const min=[firstOpen,state.start].sort().at(-1);
  const walletStart=state.fx?.accounts.find(w=>w.ref===fxAccount)?.date;
  const summary=rows.map(r=>[r.date,r.description || r.id.slice(-8),format(bankRemaining(r))].join(' · '));
  const details=rows.length===1?'<p class="caption">'+E(summary[0])+'</p>':
    '<details><summary>'+E(tr('الحركات'))+' · '+rows.length+'</summary><ul>'+
    summary.map(line=>'<li>'+E(line)+'</li>').join('')+'</ul></details>';
  const grid=fields=>'<div class="form-grid">'+fields.map(field).join('')+'</div>';
  const button=(attr,label)=>'<button type="button" class="btn small" '+attr+'>'+E(label)+'</button>';
  const payment=bankPayment(ctx,rows[0],defaults,total);
  const peer=defaults.peer && rows.length===1 && !fxAccount && state.bankFeed.rows.find(r=>
    r.id===defaults.peer && !r.fxAccount && r.cashAccount!==cashAccount && r.cashAccount===defaults.account &&
    r.date>state.closedThrough && (r.amount>0)!==incoming && bankRemaining(r)===total);
  const confirmPeer=peer?'<label class="check" data-entry-peer><input type="checkbox" name="matchPeer">'+
    E(tr('مطابقة الحركتين بسند تحويل واحد')+' · '+[peer.cashAccount,peer.date,
      peer.description || peer.id.slice(-8),format(Math.sign(peer.amount)*total)].join(' · '))+'</label>':'';
  const transfer='<fieldset class="pe-refs" data-entry-part="transfer">'+grid([
    sf('account',incoming?tr('من حساب'):tr('إلى حساب'),cash,defaults.account),
    ...(!fxAccount?[{...nf('fee',tr('رسوم التحويل'),defaults.fee || ''),required:false},
      sf('feeAccount',tr('حساب رسوم التحويل'),expenses,defaults.feeAccount)]:[]),
  ])+confirmPeer+'</fieldset>';
  const journal='<fieldset class="pe-refs" data-entry-part="journal"><div data-entry-lines></div>'+
    button('data-entry-add',tr('إضافة سطر بالفرق'))+'</fieldset>';
  const fields=[sf('kind',tr('نوع السند'),types,kind),{...tf('ref',tr('رقم المستند'),newRef('BANK')),maxLength:80},
    {...df('postingDate',tr('تاريخ الترحيل'),date),min:walletStart>min?walletStart:min,max:date},
    {...df('referenceDate',tr('تاريخ المرجع'),date),min,max:date},
    {...tf('referenceNo',tr('رقم الشيك أو المرجع'),referenceNo),maxLength:140},
    sf('paymentRateRef',tr('سعر صرف عملة السداد'),[]),
    ...(method?[{...method,value:defaults.paymentMode || method.value}]:[])];
  const extra=details+journal+payment.html+transfer+
    grid([...setup.map(f=>({...f,value:defaults[f.name] ?? f.value})),noteField()])+
    '<label class="field">'+E(tr('مرفقات السند'))+
    '<input type="file" multiple accept=".png,.jpg,.jpeg,.pdf" data-bank-files><small>'+
    E(tr('أرفق حتى 4 ملفات PDF أو PNG أو JPEG بحجم إجمالي لا يتجاوز 512 كيلوبايت.'))+'</small></label>'+
    '<div class="acc-line-totals" data-entry-summary role="status"></div><p class="caption">'+
    E(tr('يُرحّل المستند ويُطابق مع كشف البنك عند الاعتماد. لا يُرسل أي أمر إلى البنك.'))+'</p>';
  dialog(tr('إنشاء مستند ومطابقته'),[date,fxAccount || cashAccount,incoming?tr('قبض'):tr('دفع'),format(total)].join(' · '),
    formHTML(action,fields,extra));
  const form=document.getElementById(action),f=form.elements;
  const modal=form.closest('dialog');
  const expand=document.createElement('button');
  expand.type='button';
  expand.className='btn small';
  expand.dataset.entryExpand='';
  expand.setAttribute('aria-controls',form.id);
  modal.querySelector('.dialog-head').append(expand);
  function resize(expanded) {
    form.toggleAttribute('data-expanded',expanded);
    expand.setAttribute('aria-expanded',String(expanded));
    expand.textContent=expanded?tr('تصغير المحرر'):tr('توسيع المحرر');
  }
  resize(!!defaults.expanded);
  expand.onclick=()=>resize(!form.hasAttribute('data-expanded'));
  modal.addEventListener('keydown',collapse);
  modal.addEventListener('close',()=>modal.removeEventListener('keydown',collapse),{once:true});
  function collapse(event) {
    if (event.key!=='Escape' || !form.hasAttribute('data-expanded') || !form.isConnected) return;
    event.preventDefault();
    resize(false);
    expand.focus();
  }
  const pay=payment.mount(form),container=form.querySelector('[data-entry-lines]');
  const info=form.querySelector('[data-entry-summary]');
  const submit=form.querySelector('[type=submit]');
  const add=form.querySelector('[data-entry-add]');
  let index=0,stale=false;
  function append(line={}) {
    const i=index++;
    const pieces=[{...sf('counter'+i,tr('الحساب'),counter,line.account),full:true},
      {...nf('debit'+i,tr('مدين'),line.debit),required:false},
      {...nf('credit'+i,tr('دائن'),line.credit),required:false},
      ...(centers?[{...centers,name:'lineCenter'+i,value:line.center || '',required:false}]:[]),
      tf('remark'+i,tr('الملاحظات'),line.remark,false)];
    container.insertAdjacentHTML('beforeend','<fieldset class="acc-invoice-row" data-entry-line="'+i+'">'+
      grid(pieces)+button('data-entry-remove',tr('إزالة'))+'</fieldset>');
  }
  function lines() {
    return Array.from(container.children,line=>{
      const i=line.dataset.entryLine;
      return {account:f['counter'+i].value,debit:f['debit'+i].value,credit:f['credit'+i].value,
        center:f['lineCenter'+i]?.value,remark:f['remark'+i].value};
    });
  }
  function balance() {
    let difference=incoming?total:-total;
    for (const line of lines())
      difference+=(minorUnits(line.debit,precision) || 0)-(minorUnits(line.credit,precision) || 0);
    return difference;
  }
  function validate(submitting=false) {
    let invalid=stale;
    const parts=[];
    if (peer) {
      const available=f.kind.value==='transfer' && f.account.value===peer.cashAccount &&
        minorUnits(f.fee.value || '0',precision)===0;
      if (!available) f.matchPeer.checked=false;
      f.matchPeer.closest('[data-entry-peer]').hidden=f.matchPeer.disabled=!available;
      f.fee.closest('.field').hidden=f.fee.disabled=f.matchPeer.checked;
      const max=f.matchPeer.checked && peer.date<date?peer.date:date;
      for (const input of [f.postingDate,f.referenceDate]) {
        if (input.value===input.max) input.value=max;
        input.max=max;
      }
    }
    if (f.kind.value==='journal') {
      const n=balance(),all=lines();
      add.disabled=all.length>=99;
      for (const remove of container.querySelectorAll('[data-entry-remove]')) remove.disabled=all.length===1;
      invalid ||= n!==0 || all.some(l=>!!Number(l.debit)===!!Number(l.credit));
      parts.push(tr('الفرق')+' · '+format(n));
    } else if (f.kind.value==='payment') {
      const {invalid:bad,spent}=pay.read();
      invalid ||= bad;
      parts.push(tr('المبلغ المخصص')+' · '+format(spent),tr('دفعة مقدمة')+' · '+format(total-spent));
    } else if (!fxAccount) {
      const fee=minorUnits(f.fee.value || '0',precision);
      f.feeAccount.closest('.field').hidden=f.feeAccount.disabled=!fee;
      invalid ||= fee==null || (!incoming && fee>=total);
      parts.push(tr('المبلغ المدفوع')+' · '+format(total+(incoming?fee:0)),
        tr('المبلغ المستلم')+' · '+format(total-(incoming?0:fee)));
    }
    if (stale) parts.push(tr('تغيّرت حركة بنكية محفوظة. راجع كشف البنك قبل المتابعة.'));
    else if (invalid) parts.push(tr('راجع مبالغ البنود قبل اعتماد المطابقة.'));
    info.textContent=parts.join(' · ');
    if (submitting!==true) submit.disabled=invalid;
    return !invalid;
  }
  function update(saved) {
    const type=f.kind.value;
    for (const block of form.querySelectorAll('[data-entry-part]'))
      block.disabled=block.hidden=block.dataset.entryPart!==type;
    for (const el of [f.paymentMode,f.referenceNo,f.referenceDate]) if (el)
      el.closest('.field').hidden=el.disabled=!!fxAccount && type==='transfer';
    pay.update(type,saved);
    validate();
  }
  function request(raw) {
    if (!validate(true)) throw Error(tr('راجع مبالغ البنود قبل اعتماد المطابقة.'));
    const {kind,ref,book,center,note,paymentMode,referenceNo,paymentRateRef}=raw;
    const common={kind,ref,book,center,note,paymentMode,referenceNo,paymentRateRef,
      postingDate:f.postingDate.value,referenceDate:f.referenceDate.disabled?undefined:f.referenceDate.value,...collectDimensions(raw),
      rows:snapshot,currency,precision,...(manual && {manual:true}),...(fxAccount?{fxAccount}:{cashAccount})};
    if (kind==='journal') return {...common,lines:lines()};
    if (kind==='transfer') {
      const transfer={...common,account:raw.account};
      if (peer && f.matchPeer.checked) return {...transfer,peer:{...copy(peer),cashAccount:peer.cashAccount,
        ...(peer.manual && {manual:true})}};
      return {...transfer,fee:raw.fee,feeAccount:raw.feeAccount};
    }
    return {...common,...pay.read().details};
  }
  function capture() {
    return {rows:snapshot,kind:f.kind.value,lines:lines(),entries:pay.read().details.entries,
      expanded:form.hasAttribute('data-expanded'),postingDate:f.postingDate.value,referenceDate:f.referenceDate.value,
      settlementRateRef:f.settlementRateRef.value,paymentRateRef:f.paymentRateRef.value,
      invoiceCurrency:f.invoiceCurrency.value,asAdvance:f.asAdvance.checked,stale};
  }
  function restore(previous) {
    stale=previous.stale || JSON.stringify(previous.rows)!==JSON.stringify(snapshot);
    if (peer) f.matchPeer.checked=false;
    resize(previous.expanded);
    f.postingDate.value=previous.postingDate;
    f.referenceDate.value=previous.referenceDate;
    f.kind.value=previous.kind;
    container.replaceChildren();
    previous.lines.forEach(append);
    update(previous);
  }
  editors.set(form,{request,snapshot:capture,restore});
  if (defaults.lines?.length) defaults.lines.forEach(append);
  else append({account:defaults.account,[incoming?'credit':'debit']:decimal(total,precision)});
  add.onclick=()=>{
    const n=balance();
    append(n?{[n>0?'credit':'debit']:decimal(Math.abs(n),precision)}:{});
    validate();
  };
  container.onclick=event=>{
    const remove=event.target.closest('[data-entry-remove]');
    if (remove && container.children.length>1) {remove.closest('[data-entry-line]').remove();validate();}
  };
  form.querySelector('[data-entry-distribute]').onclick=()=>{pay.allocate();validate();};
  form.oninput=event=>{
    if (event.target.name?.startsWith('invoiceAmount') || event.target.name?.endsWith('RateRef'))
      f.asAdvance.checked=false;
    validate();
  };
  form.onchange=event=>{
    const name=event.target.name;
    if (name==='kind') return update();
    if (name==='postingDate') {
      const prior=pay.read().details.entries;
      pay.update(f.kind.value,{entries:prior,invoiceCurrency:f.invoiceCurrency.value,asAdvance:false});
    }
    if (name==='partyRef' || name==='invoiceCurrency') pay.render(name==='invoiceCurrency'?f.invoiceCurrency.value:'');
    validate();
  };
  update();
}
