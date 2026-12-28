import {ruleLimit,rulePreferences,validTargets} from '../../../../public/bank-rules.js';
import {matchingRules} from './rule-suggestions.js';
import {openRuleEditor} from './rule-editor.js';

export {matchingRules};
export {captureRule} from './rule-editor.js';

const settings=state=>state.bankFeed?.rules ?? {items:[],preferences:rulePreferences,version:0};
const help=tr=>tr('تُقترح أول قاعدة مطابقة حسب الأولوية. راجع الاقتراح قبل تسجيل أي قيد.');
export const kinds=tr=>({journal:tr('قيد بنكي'),payment:tr('سند قبض أو صرف'),transfer:tr('تحويل داخلي')});
export const directions=tr=>({any:tr('الكل'),deposit:tr('قبض'),withdrawal:tr('دفع')});

export function rulePanel(ctx) {
  const {state,tr,E,btn,table}=ctx;
  const {items}=settings(state);
  const tools=[btn(tr('تفضيلات المطابقة'),'acc-feed-rule-preferences','','small','settings'),
    items.length?btn(tr('تشغيل القواعد'),'acc-feed-rule-run','','small'):'',
    items.length<ruleLimit?btn(tr('إضافة قاعدة'),'acc-feed-rule-new','','small primary','plus'):''];
  const labels=kinds(tr),options=directions(tr);
  const rows=items.map((rule,i)=>{
    const {name,kind,description,direction,id,checks}=rule;
    const criteria=checks.map(c=>E(c.value)).join(' · ');
    const details=[description,rule.min && tr('من')+' '+rule.min,rule.max && tr('إلى')+' '+rule.max].filter(Boolean);
    const target=rule.partyRef || rule.account || rule.lines.map(l=>l.account).join(' · ');
    const stale=validTargets(rule,state)?'':'<small class="bad">'+E(tr('غير متاح'))+'</small>';
    return [items.length>1?btn(i+1+' · '+tr('ترتيب'),'acc-feed-rule-move',id,'small ghost'):String(i+1),
      '<strong>'+E(name)+'</strong><small>'+E(details.join(' · '))+'</small>',E(options[direction]),criteria,
      E(labels[kind])+'<small>'+E(target)+'</small>'+stale,
      '<div class="actions">'+btn(tr('تعديل'),'acc-feed-rule-edit',id,'small')+
      btn(tr('إزالة'),'acc-feed-rule-remove',id,'small danger')+'</div>'];
  });
  return '<details class="panel br-rules"><summary>'+E(tr('قواعد مطابقة الحركات البنكية'))+' · '+items.length+'</summary>'+
    '<div class="br-tools"><p class="caption">'+E(help(tr))+'</p><div class="actions">'+tools.join('')+'</div></div>'+
    (rows.length?table([tr('الأولوية'),tr('اسم القاعدة'),tr('العملية'),tr('البيان'),tr('التصنيف'),''],rows,{compact:true}):'')+'</details>';
}

function preferences(ctx,attrs,p) {
  const {sf,tr,E,formHTML,dialog}=ctx;
  const days=[0,1,2,3,4,5].map(n=>[String(n),n?String(n):tr('اليوم نفسه')]);
  const fields=[{...sf('transferDays',tr('مهلة مطابقة التحويل بالأيام'),days,p.transferDays,true,
    tr('تُراجع الحركات المقابلة في الحسابات الأخرى قبل التاريخ وبعده.')),full:true}];
  const check=(key,title)=>'<label class="checkbox-row"><input type="checkbox" name="'+key+'"'+
    (p[key]?' checked':'')+'> '+E(title)+'</label>';
  const body='<div class="br-fields">'+check('automatic',tr('تطبيق القواعد تلقائيًا عند عرض الحركات المعلّقة'))+
    check('partyMatching',tr('اقتراح الطرف من المرجع أو الاسم في البيان'))+
    check('fuzzy',tr('السماح بالمطابقة التقريبية لاسم الطرف'))+'</div>';
  const id='acc-feed-rule-preferences';
  dialog(tr('تفضيلات المطابقة'),help(tr),formHTML(id,fields,body,attrs));
  const form=globalThis.document?.getElementById(id);
  if (form) {
    const update=()=>{form.elements.fuzzy.disabled=!form.elements.partyMatching.checked;};
    form.addEventListener('change',update);
    form.addEventListener('draft-restored',update);
    update();
  }
}

function runPreview(ctx,attrs) {
  const {tr,E,state,month,formHTML,dialog,table}=ctx;
  const {suggest}=matchingRules(ctx,true);
  const from=state.bankFeed?.from || month+'-01';
  const found=(state.bankFeed?.rows ?? []).flatMap(row=>{
    const rule=suggest(row);
    return rule?[[E(row.date),E(row.cashAccount || row.fxAccount),E(row.description),E(rule.name)]]:[];
  });
  const body='<p class="callout">'+E(tr('الحركات المطابقة'))+' · '+found.length+'</p>'+
    table([tr('التاريخ'),tr('الحساب'),tr('البيان'),tr('اسم القاعدة')],found,{compact:true});
  dialog(tr('تشغيل القواعد'),help(tr),formHTML('acc-feed-rule-run',[],body,
    attrs+' data-month="'+E(month)+'" data-from="'+E(from)+'"'));
}

export function openRule(ctx,action,source) {
  const {state,tr,E,dialog,formHTML,nf}=ctx;
  const config=settings(state);
  const {items,version}=config;
  const attrs='data-version="'+version+'"';
  if (action==='acc-feed-rule-preferences') return preferences(ctx,attrs,config.preferences);
  if (action==='acc-feed-rule-run') return runPreview(ctx,attrs);
  if (action==='acc-feed-rule-new' && items.length<ruleLimit) {
    const row=state.bankFeed?.rows?.find(r=>r.id===source);
    return openRuleEditor(ctx,attrs,null,row,kinds(tr),directions(tr));
  }
  const index=items.findIndex(item=>item.id===source);
  const rule=items[index];
  if (!rule) return;
  const data=attrs+' data-id="'+E(rule.id)+'"';
  if (action==='acc-feed-rule-edit') return openRuleEditor(ctx,data,rule,null,kinds(tr),directions(tr));
  if (action==='acc-feed-rule-move') return dialog(tr('ترتيب'),rule.name,
    formHTML(action,[{...nf('priority',tr('الأولوية'),index+1,'1',1),max:items.length}],'',data));
  if (action==='acc-feed-rule-remove') dialog(tr('إزالة'),rule.name,formHTML(action,[],
    '<label class="checkbox-row"><input type="checkbox" required>'+E(tr('أؤكد إزالة القاعدة دون تغيير القيود السابقة.'))+'</label>',data));
}
