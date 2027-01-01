import {buttonProgress} from '../../_components/button-progress.js';
import {accountingURL} from '../_components/workspace.js';
import {isProfessional} from '../_components/professional-menu.js';

const endpoint='accounting/payment-entry';
const visibleBoxes=report=>[...report.querySelectorAll('tbody tr[data-ar-index]:not([hidden]) [data-ap-select]')];
// A term may appear more than once in the report due to account or
// dimension splits. Select it once, independently of its sibling terms.
const selectionKey=box=>JSON.stringify([box.value,box.dataset.apTerm]);
function selected(boxes) {
  const rows=new Map(boxes.filter(box=>box.checked).map(box=>[selectionKey(box),box]));
  const refs=[...new Set([...rows.values()].map(box=>box.value))];
  const installments=[...rows.values()].filter(box=>box.dataset.apTerm).map(box=>({
    invoice:box.value,installmentNo:Number(box.dataset.apTerm),
  }));
  return {refs,...(installments.length && {installments})};
}

export function payableSelection(report,source) {
  const all=report.querySelector('[data-ap-all]');
  if (!all) return;
  const boxes=visibleBoxes(report);
  if (source===all || source==='clear') {
    for (const box of boxes) box.checked=source===all && all.checked;
  } else if (source?.hasAttribute('data-ap-select')) {
    for (const box of boxes) if (selectionKey(box)===selectionKey(source)) box.checked=source.checked;
  } else {
    for (const box of report.querySelectorAll('tr[hidden] [data-ap-select]')) box.checked=false;
    const checked=new Set(boxes.filter(box=>box.checked).map(selectionKey));
    for (const box of boxes) box.checked=checked.has(selectionKey(box));
  }
  const count=selected(boxes).refs.length;
  all.disabled=!boxes.length;
  all.checked=!!count && boxes.every(box=>box.checked);
  all.indeterminate=!!count && !all.checked;
  const bar=report.querySelector('.ap-selection');
  bar.hidden=!count;
  bar.querySelector('[data-ap-count]').textContent=count;
}

function review(ui,selection,plan) {
  const {i18n:{tr},format:{E,F},fields:{dialog},widgets:{table,btn}}=ui;
  const {groups,excluded,precision,currency,date,token}=plan;
  const amount=(n,p=precision,unit=currency)=>'<bdi class="num">'+E(F(n/10**p,p))+' '+E(unit)+'</bdi>';
  const reasons={
    paid:tr('مسددة بالكامل'),hold:tr('موقوفة السداد'),draft:tr('مرتبطة بمسودة صرف'),
    internal:tr('تحويل داخلي'),debit:tr('إشعار مدين'),unavailable:tr('الفاتورة غير متاحة'),
    date:tr('تاريخ الفاتورة بعد تاريخ السداد'),rate:tr('لا يوجد سعر صرف صالح للسداد'),
  };
  const skipped=excluded.length?'<section class="tb-difference"><strong>'+E(tr('الفواتير المستبعدة'))+
    '</strong><ul>'+excluded.map(e=>'<li><bdi>'+E(e.ref)+'</bdi> · '+E(reasons[e.reason] || reasons.unavailable)+'</li>').join('')+
    '</ul></section>':'';
  const rows=groups.map(group=>[
    E(group.supplier)+'<br><small>'+E(group.account)+'</small>',
    group.refs.map(ref=>{
      const terms=selection.installments?.filter(r=>r.invoice===ref).map(r=>r.installmentNo);
      return '<bdi>'+E(ref)+'</bdi>'+(terms?.length?' · '+E(tr('الأقساط'))+' '+E(terms.join('، ')):'');
    }).join('<br>'),
    amount(group.amount,group.precision,group.currency)+(group.discounted?
      '<br><small>'+E(tr('خصم السداد المبكر'))+' '+amount(group.discounted,group.precision,group.currency)+'</small>':''),
    amount(group.outstanding),
    amount(group.paymentAmount)+(group.rateRef?'<br><small>'+E(group.rateRef)+'</small>':''),
  ]);
  const total=groups.reduce((value,g)=>value+BigInt(g.paymentAmount),0n);
  const footer=[E(tr('عدد المسودات')),'<bdi>'+groups.length+'</bdi>','','',
    total<=BigInt(Number.MAX_SAFE_INTEGER)?amount(Number(total)):'—'];
  const preview=groups.length?table([tr('المورد والحساب'),tr('الفواتير'),tr('الرصيد بعملة الفاتورة'),
    tr('الرصيد بعملة المزرعة'),tr('مبلغ الصرف')],rows,{compact:true,total:footer}):
    '<p>'+E(tr('لا توجد فواتير مؤهلة للسداد ضمن التحديد.'))+'</p>';
  const submit=groups.length?'<button type="submit" class="btn primary">'+E(tr('إنشاء المسودات'))+'</button>':'';
  const message=tr('تشمل المسودة الرصيد الحالي للأقساط المحددة أو كامل رصيد الفاتورة عند اختيارها دون أقساط. يُرحّل السداد عند اعتماد السند.');
  dialog(tr('إنشاء سندات صرف'),tr('تاريخ السداد')+' · '+date,
    '<form id="acc-ap-create"><p class="caption">'+E(message)+'</p>'+preview+skipped+
    '<div class="form-error" role="alert"></div><div class="form-foot">'+submit+
    btn(tr('رجوع'),'close-dialog')+'</div></form>');
  document.getElementById('acc-ap-create').draftRequest={action:'draftPayables',...selection,date,token};
}

export async function payableAction(ui,action,button) {
  const report=button.closest('.ap-report');
  if (!report || ui.model.accountingPath.split('?')[0]!=='/accounts/payables') return;
  if (action==='acc-ap-clear') return payableSelection(report,'clear');
  if (action!=='acc-ap-preview') return;
  const selection=selected(visibleBoxes(report));
  const {refs,installments=[]}=selection;
  const {tr}=ui.i18n;
  const lines=refs.length+installments.length-new Set(installments.map(row=>row.invoice)).size;
  if (!lines || lines>100) return ui.widgets.toast(tr('حدّد من سطر واحد إلى 100 سطر من الفواتير والأقساط.'),true);
  const date=ui.format.today();
  const finish=buttonProgress(button,tr('جارٍ التحديث…'),ui.signal);
  try {
    const plan=await ui.http.api(endpoint,{method:'POST',body:{action:'previewPayables',...selection,date}});
    if (!report.isConnected || !ui.permissions.finance() || JSON.stringify(selected(visibleBoxes(report)))!==JSON.stringify(selection)) return;
    const modal=document.getElementById('dialog');
    if (modal.open) return;
    modal.reopen=()=>review(ui,selection,plan);
    modal.reopen();
  } finally {finish?.();}
}

export async function createPayableDrafts(ui,form,save) {
  const {model,fields:{dialog},i18n:{tr},format:{E},routing:{withPeriod}}=ui;
  if (!form.draftRequest || model.accountingPath.split('?')[0]!=='/accounts/payables') return;
  const result=await save(endpoint,form.draftRequest);
  form.closest('dialog')?.close();
  await ui.workspace.refresh();
  if (model.page!=='accounts' || !ui.permissions.finance()) return;
  const modal=document.getElementById('dialog');
  modal.reopen=()=>{
    const href=accountingURL('payments',{status:'draft',side:'ap',period:'all'},isProfessional(model.accountingPath));
    dialog(tr('مسودات سندات الصرف'),tr('عدد المسودات')+' · '+result.count,
      '<p>'+E(tr('حُفظت المسودات للمراجعة دون ترحيل أي مبالغ.'))+'</p><ul>'+
      result.refs.map(ref=>'<li><bdi>'+E(ref)+'</bdi></li>').join('')+'</ul><div class="form-foot">'+
      '<a class="btn primary acc-link" data-action="acc-link" href="'+E(withPeriod(href))+'">'+E(tr('مراجعة مسودات الصرف'))+'</a>'+
      ui.widgets.btn(tr('إغلاق'),'close-dialog')+'</div>');
  };
  modal.reopen();
}
