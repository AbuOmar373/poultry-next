import {baseCurrency,currencyPrecision,currencyStep,moneyScale} from '../../../../public/base-currency.js';
import {netSource} from './withholding.js';
import {cashMovementKey} from '../../../../public/bank-fx.js';
import {collectDimensions,lineScope} from '../../../../public/accounting-dimensions.js';
import {voucherTypes} from './types.js';
import {accountLabel} from '../ledger/account-scope.js';
import {scopeLabel} from '../ledger/custom-dimensions.js';
import {setupFields} from '../ledger/templates.js';
import {draftSubmit} from '../invoices/sales-editor.js';
import {journalColumns} from './register.js';
import {automationDetails} from './automation.js';

export function quickEntry(ctx) {
  const {state,tr,dialog,formHTML,df,tf,sf,nf,newRef,defaultDate,noteField,E} = ctx;
  const accounts = state.chartOfAccounts.filter(a=>a.manual && !a.isGroup && !a.disabled && !a.frozen)
    .map(a=>[a.code,accountLabel(a)]);
  const fields = [
    {...tf('ref',tr('رقم المستند'),newRef('journal')),maxLength:80},
    df('date',tr('تاريخ الترحيل'),defaultDate('journal')),
    sf('debitAccount',tr('الحساب المدين'),accounts),sf('creditAccount',tr('الحساب الدائن'),accounts),
    {...nf('amount',tr('المبلغ')+' · '+baseCurrency(state),'',currencyStep(state),1/moneyScale(state)),full:true},
    ...setupFields('journal',ctx),noteField(),
  ];
  dialog(tr('إدخال سريع'),state.name,formHTML('acc-journals-quick',fields));
  const form = document.getElementById('acc-journals-quick');
  form.querySelector('[type=submit]').insertAdjacentHTML('afterend',
    '<button class="btn" type="button" data-je-draft>'+E(tr('حفظ كمسودة'))+'</button>');
  form.querySelector('[data-je-draft]').addEventListener('click',()=>draftSubmit(form));
  const {debitAccount,creditAccount} = form.elements;
  const update = ()=>creditAccount.setCustomValidity(creditAccount.value && creditAccount.value===debitAccount.value ?
    tr('اختر حسابين مختلفين للقيد السريع.') : '');
  form.addEventListener('change',update);
  form.addEventListener('draft-restored',update);
}

export function journalSettings({tr,journals:s,E,dialog,formHTML}) {
  const choices = Object.entries(journalColumns(tr)).map(([key,label])=>
    '<label class="checkbox-row"><input type="checkbox" name="'+key+'"'+(s.columns.includes(key)?' checked':'')+
    (['party','ref'].includes(key)?' disabled':'')+'> '+E(label)+'</label>').join('');
  dialog(tr('إعدادات القائمة'),tr('تُحفظ اختيارات العرض في هذا المتصفح لحسابك ومزرعتك فقط.'),
    formHTML('acc-journals-settings',[],'<fieldset class="si-columns"><legend>'+E(tr('الأعمدة الظاهرة'))+'</legend>'+choices+'</fieldset>'));
}

function voucher(ctx,r,printing) {
  const {state,tr,E,M,table,list,link,btn} = ctx;
  const event = r.event ?? {};
  const company = state.professional?.find(d=>d.kind==='company')?.name || state.name;
  const base = event.baseCurrency || baseCurrency(state);
  const header = [[tr('المرجع'),r.sourceRef],[tr('تاريخ الترحيل'),r.date],[tr('الحالة'),r.status],
    [tr('البيان'),r.title],[tr('الطرف'),r.payee],[tr('طريقة الدفع'),r.mode],[tr('رقم الشيك أو المرجع'),r.referenceNo],
    [tr('تاريخ المرجع'),r.referenceDate],[tr('رقم الفاتورة'),r.billNo],[tr('تاريخ الفاتورة'),r.billDate],
    [tr('تاريخ الاستحقاق'),r.dueDate],[tr('المستند المرتبط'),r.related],[tr('قالب قيد'),event.journalTemplate],
    [tr('سبب الإلغاء'),event.voidReason],[tr('أنشأه'),r.author],[tr('آخر تعديل'),r.modified]];
  if (!printing) header.push([tr('المكلّف'),r.assignee],[tr('الوسوم'),r.tags]);
  if (r.pair || event.target) header.push([tr('الشركة المقابلة'),r.pair?.company || event.target],
    [tr('القيد المقابل'),r.pair?.otherRef]);
  if (r.rule?.enabled) header.push([tr('الموعد التالي'),r.rule.next]);
  if (event.voucherType==='asset_disposal') header.push([tr('الأصل'),event.asset],
    [tr('حساب خسارة الاستبعاد'),event.lossAccount]);
  if (event.voucherType==='periodic') header.push(
    [tr('حساب المخزون'),event.stockAccount==='all'?tr('جميع حسابات المواد'):event.stockAccount],
    [tr('حساب فرق المخزون'),event.differenceAccount]);
  const w = event.postedWithholding;
  if (w) header.push([tr('فئة الاستقطاع الضريبي'),w.category || w.template],[tr('مجموعة الاستقطاع الضريبي'),w.group],
    [tr('نوع الطرف'),w.side==='customer'?tr('عميل'):tr('مورد')],
    [tr('المبلغ الخاضع'),ctx.F(w.taxable/moneyScale(state),state.basePrecision)],
    [tr('نسبة الاستقطاع'),w.rate+'%'],[tr('الاستقطاع'),ctx.F(w.tax/moneyScale(state),state.basePrecision)],
    [tr('تجاهل حد الاستقطاع'),w.ignoreThreshold?tr('نعم'):''],[tr('سبب التعديل'),w.reason]);
  const fx = r.lines.some(l=>l.source.rateRef || l.source.invoiceAmount);
  const scoped = r.lines.some(l=>l.book || l.center || l.project || l.dimensions);
  const related = r.lines.some(l=>l.source.party || l.source.reference || l.source.remark);
  const heads = [tr('رقم البند'),tr('الحساب'),...(scoped?[tr('الأبعاد المحاسبية')]:[]),
    ...(related?[tr('الطرف والمستند والملاحظة')]:[]),...(fx?[tr('المبلغ بالعملة الأجنبية'),tr('سعر الصرف')]:[]),
    tr('مدين')+' · '+base,tr('دائن')+' · '+base];
  const lines = r.lines.map(l=>{
    const account = [l.account,state.accounts[l.account]?.[0]].filter(Boolean).join(' · ') || '—';
    const {reference,remark,party,debit,credit,rateRef,invoiceAmount} = l.source;
    const original = invoiceAmount || (rateRef && (Number(debit)?debit:credit || '0'));
    const source = !printing && reference && state.events.some(e=>e.ref===reference)
      ? btn(reference,'detail',reference,'small ghost') : E(reference || '');
    return [E(l.number),printing || !l.account ? E(account) : link('general-ledger',account,{account:l.account,from:r.date.slice(0,7)}),
      ...(scoped?[E(scopeLabel(state,{},l) || '—')]:[]),
      ...(related?[[E(party || ''),source,E(remark || '')].filter(Boolean).join(' · ') || '—']:[]),
      ...(fx?[original?'<bdi dir="ltr">'+E(original+' '+l.currency)+'</bdi>':'—',E(original && l.fxRate || '—')]:[]),
      M(l.debit),M(l.credit)];
  });
  return '<article class="acc-invoice je-document"><h2>'+E(company)+'</h2><h3>'+E(r.type)+' · '+E(r.sourceRef)+'</h3>'+
    list(header.filter(([,v])=>v).map(([label,value])=>[label,E(value)]))+
    table(heads,lines,{compact:true,total:[E(tr('الإجمالي')),...Array(heads.length-3).fill(''),M(r.debit),M(r.credit)]})+
    (r.debit!==r.credit ? '<p class="bad">'+E(tr('الفرق'))+' · '+M(r.debit-r.credit)+'</p>':'')+'</article>';
}

// Reuse the printable voucher with the current form amounts. The API still
// validates and prices the final document against the current farm data.
export function journalPreview(ctx,event,totals,rates,setup) {
  const {tr} = ctx;
  const lines = totals.rows.map((row,index)=>{
    const entered = event.lines[index] ?? {account:row.account};
    const source = netSource(entered,event.postedWithholding,index,currencyPrecision(ctx.state),
      row.precision,rates.get(entered.rateRef)?.fxRate);
    const invoice = source.invoiceAmount && ctx.state.invoices.find(b=>b.ref===source.reference)?.foreign;
    const scope = event.postedWithholding && index===event.lines.length?event.lines[event.postedWithholding.line-1]:source;
    return {...row,source,account:source.account,number:index+1,...lineScope(event,scope),
      currency:invoice?.currency ?? row.currency,fxRate:invoice?.fxRate ?? rates.get(source.rateRef)?.fxRate};
  });
  return voucher(ctx,{...event,event,lines,sourceRef:event.ref,payee:event.party,
    type:voucherTypes(tr)[event.voucherType],title:event.note,status:tr('معاينة'),
    mode:setup.get(event.paymentMode)?.name,debit:totals.debit,credit:totals.credit},true);
}

function clearance({tr,M,E,table,btn},r) {
  if (!r.bank.length) return '';
  return '<h3>'+E(tr('المطابقة البنكية'))+'</h3>'+table([tr('رقم البند'),tr('الحساب'),tr('مدين'),tr('دائن'),tr('الباقي'),tr('المطابقة')],
    r.lines.filter(l=>l.bank).map(({number,bank:m})=>[E(number),E(m.account),M(m.debit),M(m.credit),M(m.remainingAmount),
      m.clearance?btn(m.clearance.ref,'detail',m.clearance.ref,'small ghost')+' · '+E(m.clearance.date):
        btn(tr('مطابقة'),'acc-clear',cashMovementKey(m.account,m.ref,m.lineNo),'small')]),{compact:true});
}

export function journalDetails(ctx,r) {
  const {tr,dialog,link,btn,state} = ctx;
  const action = (label,name,css='small')=>btn(label,'acc-journals-'+name,r.ref,css);
  const tools = [];
  if (r.kind==='posted') {
    if (state.collections?.withheld?.some(w=>w.journal && w.ref===r.sourceRef)) {
      tools.push(btn(tr('شهادة استقطاع'),'acc-collections-certificate',r.sourceRef,'small'));
      tools.push(link('tax-withholding',tr('الاستقطاع وتوريده'),{},'btn small'));
    }
    tools.push(link('general-ledger',tr('دفتر الأستاذ العام'),{from:r.date.slice(0,7),voucher:r.sourceRef,day:r.date},'btn small'));
    if (r.event) tools.push(btn(tr('عرض التفاصيل'),'detail',r.sourceRef,'small'));
    if (r.canReverse) tools.push(btn(tr('عكس القيد'),'acc-reverse',r.sourceRef,'small'));
    if (r.event?.transfer || state.paymentEntries?.some(p=>p.refs?.includes(r.sourceRef)))
      tools.push(link('payments',tr('تدوينات المدفوعات'),{},'btn small'));
  }
  if (r.kind==='draft') tools.push(action(tr('تعديل'),'draft'),action(tr('اعتماد'),'submit','small primary'));
  if (r.canCopy) tools.push(action(tr('تكرار'),'copy'));
  if (r.kind==='cancelled' && r.canCopy && !r.successor) tools.push(action(tr('تعديل بعد الإلغاء'),'amend','small primary'));
  if (r.related) tools.push(btn(r.related,'acc-journals-open',r.related,'small'));
  if (r.successor) tools.push(btn(r.successor,'acc-journals-open',r.successor,'small'));
  if (r.canCancel) tools.push(action(tr('إلغاء القيد'),'cancel','small danger'));
  tools.push(action(tr('طباعة'),'print'));
  dialog(r.type,r.sourceRef,'<div class="actions si-document-tools">'+tools.join('')+'</div>'+
    automationDetails(ctx,r)+voucher(ctx,r,false)+clearance(ctx,r));
}

export function journalPrint(ctx,rows) {
  const {dialog,tr,btn} = ctx;
  dialog(tr('طباعة'),tr('القيود اليومية')+' · '+rows.length,'<div class="si-print">'+
    rows.map(r=>voucher(ctx,r,true)).join('')+'</div><div class="form-foot">'+btn(tr('طباعة'),'acc-print','','primary')+'</div>');
}

export function journalBatch(ctx,action,rows) {
  const {state,tr,E,dialog,tf,sf,table,formHTML,M} = ctx;
  const names = {submit:tr('اعتماد'),cancel:tr('إلغاء القيد'),delete:tr('حذف المسودة'),tag:tr('إضافة وسوم'),assign:tr('تكليف')};
  const fields = [];
  if (action==='cancel') fields.push({...tf('reason',tr('سبب الإلغاء')),type:'textarea',maxLength:500,full:true});
  if (action==='tag') fields.push({...tf('tags',tr('الوسوم'),rows.length===1?rows[0].tags:'',false,
    tr('افصل الوسوم بفاصلة أو اترك الحقل فارغًا لإزالتها.')),full:true});
  if (action==='assign') fields.push({...sf('assignee',tr('المكلّف'),(state.salesAssignees ?? []).map(a=>[a.username,a.name+' · '+a.username]),
    rows.length===1?rows[0].organization?.assignee:'',false),emptyLabel:tr('إلغاء التكليف'),full:true});
  const hint = action==='cancel'?tr('يُلغى القيد بكامل بنوده بعد التحقق من الارتباطات.'):
    action==='submit'?tr('يؤثر الاعتماد في الأرصدة والقيود.'):action==='delete'?tr('سيتم حذف المسودات المحددة.'):
      tr('المحدد')+' · '+rows.length;
  const review = table([tr('المرجع'),tr('البيان'),tr('مدين'),tr('دائن')],
    rows.map(r=>[E(r.sourceRef),E(r.title),M(r.debit),M(r.credit)]),{compact:true});
  const id = 'acc-journals-'+action;
  dialog(names[action],hint,formHTML(id,fields,'<div class="si-review">'+review+'</div>'));
  const form = document.getElementById(id);
  form.querySelector('[type=submit]').textContent = names[action];
  if (action==='submit') form.dataset.postingDate = rows.map(r=>r.date).sort().at(-1);
  form.journals = rows.map(r=>({ref:r.ref,version:['tag','assign'].includes(action)?r.organization?.version ?? 0:r.event.version}));
}

export function journalBatchRequest(form,raw) {
  const path = 'accounting/journal-entry';
  const action = form.id.slice('acc-journals-'.length);
  if (action==='quick') {
    const {ref,date,center,book,project,amount,debitAccount,creditAccount,note} = raw;
    return [path,{action:form.dataset.savingDraft==='yes'?'save':'submit',version:0,
      event:{ref,date,note,type:'journal',voucherType:'journal',center,book,project,...collectDimensions(raw),
        lines:[{account:debitAccount,debit:amount},{account:creditAccount,credit:amount}]}}];
  }
  const rows = form.journals;
  if (action==='cancel') return [path,{action,refs:rows.map(r=>r.ref),reason:raw.reason}];
  if (['tag','assign'].includes(action)) return [path,{action:'organize',entries:rows,
    ...(action==='tag'?{tags:raw.tags}:{assignee:raw.assignee})}];
  return [path,{action,drafts:rows.map(({ref,version})=>({originalRef:ref,version}))}];
}
