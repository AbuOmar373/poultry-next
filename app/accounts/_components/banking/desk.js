import {bankViews} from '../../../../public/bank-filters.js';
import {bankVoucherIndex} from '../../../../public/bank-fx.js';
import {oppositeRows} from './offset.js';
import {matchesSearch,normalizeSearch} from '../../../../public/search-text.js';
import {bankRemaining,lineLabel} from './distribution.js';
import {sourceKey,streamKey,bankField,bankMoney,reviewLedger,reviewLabels,filterAmounts,bankOrder,statusOf,statusLabels} from './review.js';

export function scope(ctx,local,connections,period) {
  const {params:p,state,tr}=ctx;
  const key=p.has('fxAccount')?'fx:'+p.get('fxAccount'):p.get('account');
  const selected=local.find(c=>c.key===key);
  const accounts=selected?[selected]:local;
  const view=p.get('bfView') || 'transactions';
  const {from,to}=period;
  const invalid=p.has('bfInvalid') || key && !selected || from>to || from<state.start ||
    to>period.limit || from<(state.bankFeed?.from || ctx.month+'-01') ||
    p.has('bfMin') && p.has('bfMax') && Number(p.get('bfMin'))>Number(p.get('bfMax'));
  if (invalid) return {error:tr('راجع الحساب والفترة وفلاتر الحركات البنكية.')};
  const sources=[...connections,...local];
  const shown=new Map(sources.filter(c=>!selected || sourceKey(c)===key).map(c=>[streamKey(c),c]));
  const entries=(state.bankFeed?.rows || []).filter(r=>{
    const c=shown.get(streamKey(r));
    return c && r.date>=from && r.date<=to && (!c.fxAccount || c.currency===r.currency && c.precision===r.precision);
  });
  const byKey=new Map(accounts.map(c=>[c.key,c]));
  const rows=entries.filter(r=>{
    if (p.has('bfSource') && (p.get('bfSource')==='local')!==!!r.manual ||
        p.has('bfBatch') && r.batch!==p.get('bfBatch') || view==='match' && !bankRemaining(r)) return false;
    const refs=(r.allocations || []).flatMap(a=>[a.transactionRef,a.ref]);
    const c=byKey.get(sourceKey(r));
    return c && filterAmounts(p,r,r.amount,c.precision,statusOf(bankRemaining(r),Math.abs(r.amount)),
      [c.label,r.reference,r.party,r.comment,...refs].filter(Boolean));
  }).sort(bankOrder(p,row=>byKey.get(sourceKey(row)).precision));
  const ledger=reviewLedger(state,accounts,from,to);
  return {from,to,view,key,accounts,local,selected,byKey,shown,entries,rows,ledger};
}

const linkParams=(ctx,fields={})=>Object.fromEntries(Object.entries({...Object.fromEntries(ctx.params),...fields})
  .filter(([key,value])=>value && key!=='bfInvalid'));
const types=tr=>({payment:tr('سندات القبض والصرف'),journal:tr('القيود اليومية'),cheque:tr('الشيكات'),
  transfer:tr('تحويل داخلي'),sale:tr('فاتورة مبيعات'),purchase:tr('فاتورة شراء'),other:tr('أخرى')});

export const canTransfer=(state,row)=>state.chartOfAccounts.some(a=>
  a.cash && !a.isGroup && !a.frozen && !a.disabled && a.code!==row.cashAccount);

export function shortcuts({tr,E}) {
  const keys=[['Ctrl / ⌘ + B',tr('إنشاء مستند ومطابقته')],['Ctrl / ⌘ + P',tr('تسجيل دفعة')],
    ['Ctrl / ⌘ + I',tr('تحويل داخلي')],['Ctrl / ⌘ + Alt + R',tr('مراجعة الاقتراح')],
    ['Ctrl / ⌘ + Shift + G',tr('إعدادات المطابقة')],['Ctrl / ⌘ + Z',tr('سجل المطابقة')],
    ['Ctrl / ⌘ + S',tr('حفظ')],['Shift',tr('تحديد نطاق من الحركات')]];
  return '<details class="bf-keys"><summary>'+E(tr('اختصارات لوحة المفاتيح'))+'</summary><div>'+
    keys.map(([key,label])=>'<span><kbd dir="ltr">'+key+'</kbd> '+E(label)+'</span>').join('')+'</div></details>';
}

export function bankFilters(ctx,f) {
  const {tr,E,params:p,link,view,btn}=ctx;
  const label=(title,html)=>'<label class="gl-field"><span>'+E(title)+'</span>'+html+'</label>';
  const field=(name,title,type='search',value=p.get(name) || '')=>label(title,'<input name="'+name+'" type="'+type+
    '" value="'+E(value)+'" '+(type==='date'?'required min="'+E(ctx.state.start)+'" max="'+E(ctx.state.mode==='live'?ctx.today():'2099-12-31')+'"':
    type==='number'?'step="0.001" min="0"':'maxlength="160"')+'>');
  const select=(name,title,options,value=p.get(name))=>label(title,'<select class="select-top" name="'+name+'">'+
    options.map(([key,text])=>'<option value="'+E(key)+'"'+(key===value?' selected':'')+'>'+E(text)+'</option>').join('')+'</select>');
  const all=['',tr('الكل')],names=reviewLabels(tr);
  const nav=bankViews.map(tab=>link(view,names[tab],linkParams(ctx,{bfView:tab,bfRow:'',bfBatch:'',bfState:'',bfTerm:'',
    bfMin:'',bfMax:'',bfKind:'',bfSource:'',bfVoucher:'',bfType:'',bfExact:'',bfSort:''}),
    'btn small '+(tab===f.view?'primary':'ghost'))).join('');
  const bankRows=['transactions','match'].includes(f.view);
  const advanced=['bfMin','bfMax','bfKind','bfSource','bfOrder','bfType','bfVoucher','bfExact','bfSort'].some(k=>p.has(k));
  const detail=select('bfKind',tr('نوع الحركة'),[all,['receipt',tr('قبض')],['payment',tr('دفع')]])+
    field('bfMin',tr('أقل مبلغ'),'number')+field('bfMax',tr('أعلى مبلغ'),'number')+
    select('bfOrder',tr('الترتيب'),[['desc',tr('الأحدث أولًا')],['asc',tr('الأقدم أولًا')],['large',tr('المبلغ الأكبر')],['small',tr('المبلغ الأصغر')]])+
    (bankRows?select('bfSource',tr('المصدر'),[all,['local',tr('كشف البنك المحلي')],['sync',tr('الربط البنكي')]]):'')+
    (f.view==='match'?field('bfVoucher',tr('بحث في السندات'))+
      select('bfType',tr('نوع السند'),[all,...Object.entries(types(tr))])+
      select('bfSort',tr('ترتيب السندات'),[['rank',tr('الأولوية')],['date',tr('التاريخ')],['amount',tr('المبلغ')]])+
      '<label class="checkbox-row"><input name="bfExact" value="1" type="checkbox"'+(p.has('bfExact')?' checked':'')+'> '+
      E(tr('مطابقة المبلغ بالكامل فقط'))+'</label>':'');
  const account=select('bankAccount',tr('الحساب'),[['',tr('جميع الحسابات')],...f.local.map(c=>[c.key,
    c.label.split(' · ').slice(1).join(' · ')])],f.key);
  const states=Object.entries(statusLabels(tr)).filter(([key])=>f.view!=='match'||!['cleared','pending'].includes(key));
  return '<div class="bf-nav">'+nav+'</div><form class="panel bf-filters" id="acc-bf-filters">'+
    '<input type="hidden" name="bfView" value="'+f.view+'">'+(p.has('bfBatch')?'<input type="hidden" name="bfBatch" value="'+E(p.get('bfBatch'))+'">':'')+
    '<div class="bf-fields">'+account+field('bfFrom',tr('من تاريخ'),'date',f.from)+field('bfTo',tr('إلى تاريخ'),'date',f.to)+
    (f.view==='imports'?'':select('bfState',tr('الحالة'),[all,...states])+field('bfTerm',tr('بحث')))+'</div>'+
    '<div class="bf-footer">'+(f.view==='imports'?'':('<details'+(advanced?' open':'')+'><summary>'+E(tr('فلاتر إضافية'))+
      '</summary><div class="bf-fields">'+detail+'</div></details>'))+
    '<div class="actions"><button class="btn primary small" type="submit">'+E(tr('تطبيق الفلاتر'))+'</button>'+
    link(view,tr('مسح الفلاتر'),{bfView:f.view},'btn ghost small')+
    btn(tr('إعدادات المطابقة'),'acc-feed-rule-preferences','','small ghost','settings')+'</div></div>'+
    '<div class="form-error bad" role="alert"></div></form>';
}

export function bankCards(ctx,f) {
  const {tr,E,btn,state}=ctx;
  const counts=new Map();
  for (const row of f.entries) {
    const key=sourceKey(row);
    if (!counts.has(key)) counts.set(key,{total:0,done:0});
    const n=counts.get(key);
    n.total++;
    if (!bankRemaining(row)) n.done++;
  }
  const primary=f.selected || (counts.size===1?f.byKey.get(counts.keys().next().value):f.accounts.length===1?f.accounts[0]:null);
  const card=(title,value,tools='')=>'<div><span>'+E(title)+'</span><strong>'+value+'</strong>'+tools+'</div>';
  if (!primary) {
    const partial=f.entries.filter(r=>bankRemaining(r) && r.allocatedAmount).length;
    const count=f.entries.filter(r=>!bankRemaining(r)).length;
    return '<div class="gl-balances bf-balances">'+card(tr('الحسابات'),f.accounts.length)+card(tr('الحركات'),f.entries.length)+
      card(tr('تمت المطابقة'),count)+card(tr('مطابقة جزئية'),partial)+card(tr('غير مطابق'),f.entries.length-count-partial)+'</div>';
  }
  const item=f.ledger.get(primary.key),n=counts.get(primary.key);
  const money=v=>bankMoney(ctx,primary,v);
  const edit=!primary.disabled && f.to>(state.closedThrough || '') && (!primary.start || f.to>=primary.start)?
    '<div class="actions">'+btn(item.statement==null?tr('تحديد الرصيد'):tr('تعديل'),'acc-feed-balance',primary.key,'small ghost')+
    (item.statement!=null?btn(tr('حذف'),'acc-feed-drop-balance',primary.key,'small danger'):'')+'</div>':'';
  return '<div class="bf-account">'+E(primary.label.split(' · ').slice(1).join(' · '))+' · '+E(f.to)+'</div>'+
    '<div class="gl-balances bf-balances">'+card(tr('رصيد افتتاحي'),money(item.opening))+
    card(tr('الرصيد المتوقع في كشف البنك'),money(item.expected))+card(tr('الرصيد الختامي لكشف البنك'),money(item.statement),edit)+
    card(tr('الفرق'),'<span class="'+(item.difference?'bad':'')+'">'+money(item.difference)+'</span>')+
    card(tr('تمت المطابقة'),'<bdi>'+(n?.done || 0)+' / '+(n?.total || 0)+'</bdi>',
      '<progress value="'+(n?.done || 0)+'" max="'+(n?.total || 1)+'"></progress>')+'</div>';
}

export function importLog(ctx,f,exporting) {
  const {state,tr,E,link,view}=ctx;
  const heads=[tr('التاريخ'),tr('الحساب'),tr('المصدر'),tr('المستخدم'),tr('من تاريخ'),tr('إلى تاريخ'),
    tr('الحركات الجديدة'),tr('المكرر'),tr('الحركات'),tr('تمت المطابقة')];
  const links=[];
  const index=new Map();
  for (const r of f.entries) {
    if (!index.has(r.batch)) index.set(r.batch,[]);
    index.get(r.batch).push(r);
  }
  const rows=(state.bankFeed?.imports || []).flatMap(log=>{
    const included=index.get(log.id);
    if (!included) return [];
    const c=f.byKey.get(sourceKey(log));
    links.push(link(view,tr('عرض'),{...bankField(c),bfView:'transactions',bfBatch:log.id,bfFrom:f.from,bfTo:f.to},'btn small'));
    return [[log.at.slice(0,16).replace('T',' ')+' UTC',c.label,log.manual?tr('كشف البنك المحلي'):tr('مزامنة الحركات'),
      log.actor,log.from,log.to,log.count,log.skipped,included.length,included.filter(r=>!bankRemaining(r)).length]];
  });
  if (exporting) return ctx.csv('bank-imports',heads,rows);
  return ctx.panel(tr('سجل الاستيراد'),tr('يعرض السجل الدفعات التي لها حركات باقية في الفترة المحددة.'),
    ctx.table([...heads,''],rows.map((r,i)=>[...r.map(n=>E(n)),links[i]])));
}

export function voucherIndex(state) {
  const events=new Map((state.events || []).map(e=>[e.ref,e]));
  const vouchers=bankVoucherIndex(state);
  return ref=>{
    const e=events.get(ref),v=vouchers.get(ref) || {kind:'other',party:''};
    const invoice=events.get(e?.invoice) || e;
    return {...v,bill:['sale','purchase'].includes(invoice?.type)?invoice.type:undefined,invoice:e?.invoice};
  };
}

// Explanations and scores are suggestions only. Allocation is validated
// again against the current pending balance under the farm lock.
export function rankCandidates(row,movements,lookup,params,preferences={}) {
  const text=normalizeSearch([row.description,row.memo,row.reference].filter(Boolean).join(' '));
  const left=bankRemaining(row);
  return movements.flatMap(m=>{
    const doc=lookup(m.ref),kind=m.chequeNo?'cheque':doc.kind;
    if (params.has('bfType') && ![kind,doc.bill].includes(params.get('bfType')) ||
      params.has('brParty') && (!row.party || !doc.party || normalizeSearch(doc.party)!==normalizeSearch(row.party) ||
        row.partyType && doc.partyType && doc.partyType!==row.partyType) ||
      params.has('bfExact') && left!==m.remainingAmount ||
      !matchesSearch(params.get('bfVoucher'),m.ref,m.desc,m.chequeNo,doc.party,doc.number,doc.header,doc.invoice)) return [];
    const refs=[m.ref,m.chequeNo,doc.number,doc.header,doc.invoice].filter(Boolean).map(normalizeSearch);
    const exact=refs.some(r=>r===normalizeSearch(row.reference || row.description) || r===text);
    const contains=!exact && refs.some(r=>r.length>=3 && text.includes(r));
    const party=preferences.partyMatching!==false && !!doc.party &&
      (normalizeSearch(row.party || '')===normalizeSearch(doc.party) || text.includes(normalizeSearch(doc.party)) ||
        preferences.fuzzy && normalizeSearch(doc.party).split(' ').filter(w=>w.length>3).some(w=>text.includes(w)));
    const same=m.date===row.date,day=doc.date===row.date,amount=m.remainingAmount===left;
    const score=(exact?50:contains?25:0)+(amount?30:0)+(day?10:0)+(same?8:0)+(party?12:0);
    return [{m,doc,kind,score,exact,contains,amount,party,day,same}];
  }).sort((a,b)=>(params.get('bfSort')==='amount'?b.m.remainingAmount-a.m.remainingAmount:
    params.get('bfSort')==='date'?b.m.date.localeCompare(a.m.date):b.score-a.score) || b.m.date.localeCompare(a.m.date));
}

export function matchPane(ctx,f,partial,rules) {
  const {tr,params,E,btn,link,view}=ctx;
  const row=f.rows.find(r=>r.id===params.get('bfRow')) || f.rows[0];
  if (!row) return '';
  const c=f.byKey.get(sourceKey(row)),locked=row.date<=(ctx.state.closedThrough || '');
  const options=rankCandidates(row,partial(row),voucherIndex(ctx.state),params,rules.preferences);
  const rule=rules.suggest(row);
  const money=n=>bankMoney(ctx,c,n);
  const labels=types(tr);
  const lines=options.map(({m,doc,kind,exact,contains,party,amount,same,day})=>{
    const reasons=[amount?tr('مطابقة كاملة للمبلغ'):tr('مطابقة جزئية'),exact?tr('تطابق المرجع'):contains?tr('تطابق جزئي للمرجع'):'',
      party?tr('الطرف'):'',same?tr('تاريخ الترحيل'):'',day?tr('تاريخ المرجع'):''].filter(Boolean);
    return [E(labels[kind])+(doc.bill && doc.invoice?'<small>'+E(labels[doc.bill]+' · '+doc.invoice)+'</small>':''),
      btn(lineLabel(tr,m.ref,m.lineNo),'detail',m.ref,'small ghost'),
      E(doc.party || m.desc || ''),E(m.date),E([m.chequeNo || doc.number,doc.date].filter(Boolean).join(' · ')),
      money(m.remainingAmount),E(reasons.join(' · ')),locked?E(tr('فترة مقفلة')):
        btn(tr('مطابقة'),'acc-feed-pick',JSON.stringify([row.id,m.ref,m.lineNo]),'small')];
  });
  const actions=locked || c.disabled?'':'<div class="actions">'+
    (ctx.view==='bank-reconciliation'?btn(tr('تعديل الحركة البنكية'),'acc-br-transaction',row.id,'small'):'')+
    (ctx.view==='bank-reconciliation' && oppositeRows(ctx.state,row,f.from,f.to).length?
      btn(tr('مطابقة حركة عكسية'),'acc-br-pair',row.id,'small'):'')+
    (row.fxAccount?'':btn(tr('قيد بنكي'),'acc-feed-entry',row.id,'small primary'))+
    btn(tr('تسجيل دفعة'),'acc-feed-payment',row.id,'small')+
    (canTransfer(ctx.state,row)?btn(tr('تحويل داخلي'),'acc-feed-transfer',row.id,'small'):'')+
    btn(tr('قاعدة جديدة'),'acc-feed-rule-new',row.id,'small ghost')+'</div>';
  const suggestion=rule && !locked && !c.disabled?'<div class="callout">'+E(tr('قاعدة مطابقة')+' · '+rule.name)+' '+
    btn(tr('مراجعة الاقتراح'),'acc-feed-apply',row.id,'small')+'</div>':'';
  const move=offset=>{
    const r=f.rows[f.rows.indexOf(row)+offset];
    return r?link(view,offset<0?tr('السابق'):tr('التالي'),linkParams(ctx,{bfRow:r.id}),'btn small'):'';
  };
  return '<div class="bf-current" data-bf-focus="'+E(row.id)+'">'+ctx.panel(
    [row.date,row.description || row.id.slice(-8),row.reference,row.party,row.memo,row.comment].filter(Boolean).join(' · '),
    f.shown.get(streamKey(row)).label+' · '+(row.amount>0?tr('قبض'):tr('دفع'))+' · '+tr('متبقي الحركة'),
    '<div class="bf-footer"><strong>'+money(bankRemaining(row))+'</strong>'+actions+'</div>'+suggestion+
    ctx.table([tr('نوع السند'),tr('المرجع'),tr('الطرف'),tr('التاريخ'),tr('رقم الشيك أو المرجع'),tr('المتبقي للمطابقة'),tr('الأولوية'),''],
      lines,{compact:true,empty:tr('لا يوجد سند مطابق')}),move(-1)+move(1))+'</div>';
}
