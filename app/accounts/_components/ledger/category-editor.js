import { normalizeSearch } from '../../../../public/search-text.js';
import { accountGroups, accountLabel } from './account-scope.js';

const kind='account-category';

// Keep a disabled category's old links visible even if another category now
// owns one of them. The user must resolve that conflict before reactivation.
export function categoryAccounts(state,row,tr) {
  const selected=new Set(row?.accounts);
  const owners=new Map();
  for (const item of state.professional ?? []) {
    if (item.kind!==kind || item.code===row?.code || item.disabled || item.deleted) continue;
    for (const code of item.accounts) owners.set(code,item.name);
  }
  const groups=accountGroups(tr);
  return state.chartOfAccounts.filter(a=>!a.isGroup && (!owners.has(a.code) || selected.has(a.code))).map(a=>{
    const label=accountLabel(a), group=groups[a.group], owner=owners.get(a.code);
    return {code:a.code,group:a.group,label,detail:owner || group,checked:selected.has(a.code),conflict:!!owner,
      search:normalizeSearch([a.code,label,group,owner].join(' '))};
  });
}

function accountPicker({tr,E},accounts) {
  const rows=accounts.map(a=>'<label class="category-account"><input type="checkbox" name="accounts" value="'+
    E(a.code)+'"'+(a.checked?' checked':'')+'><span><bdi>'+E(a.label)+'</bdi><small>'+E(a.detail)+'</small></span></label>');
  return '<fieldset class="category-accounts"><legend>'+E(tr('الحسابات المرتبطة'))+'</legend>'+
    '<div class="field"><label for="category-account-search">'+E(tr('ابحث باسم الحساب أو رقمه'))+'</label>'+
    '<input type="search" id="category-account-search" name="accountSearch" dir="auto" maxlength="160" autocomplete="off"></div>'+
    '<div class="category-tools"><span class="caption" data-category-count role="status"></span>'+
    '<button type="button" data-category-select class="btn small">'+E(tr('تحديد الحسابات الظاهرة'))+'</button>'+
    '<button type="button" data-category-clear class="btn small ghost">'+E(tr('إلغاء تحديد الحسابات الظاهرة'))+'</button></div>'+
    '<p class="bad" data-category-warning role="alert" hidden></p>'+
    '<div class="category-choices">'+rows.join('')+'</div>'+
    '<p class="caption" data-category-empty hidden>'+E(tr('لا توجد نتائج'))+'</p></fieldset>';
}

function bindAccounts(form,accounts,tr) {
  const field=name=>form.elements.namedItem(name);
  const rows=[...form.querySelectorAll('[name="accounts"]')];
  const select=form.querySelector('[data-category-select]'), clear=form.querySelector('[data-category-clear]');
  const warning=form.querySelector('[data-category-warning]');
  function refresh() {
    const group=field('group'), enabled=field('disabled').value!=='yes';
    const words=normalizeSearch(field('accountSearch').value).split(' ');
    let checked=0,visible=0,marked=0,available=0,mismatch=false,conflict=false;
    rows.forEach((input,i)=>{
      const item=accounts[i], label=input.parentElement;
      const wrongGroup=group.value && group.value!==item.group;
      // A root change never removes checked rows behind the user's back.
      const invalid=input.checked && (wrongGroup || enabled && item.conflict);
      label.hidden=!invalid && (wrongGroup || !words.every(word=>item.search.includes(word)));
      label.classList.toggle('invalid',!!invalid);
      input.disabled=!input.checked && item.conflict;
      if (input.checked) {
        checked++;
        if (wrongGroup) mismatch=true;
        if (item.conflict && enabled) conflict=true;
      }
      if (!label.hidden) {
        visible++;
        if (input.checked) marked++;
        else if (!input.disabled) available++;
      }
    });
    const error=mismatch?tr('ألغِ تحديد الحسابات المخالفة للنوع الجذري أو غيّر النوع.'):
      conflict?tr('أحد الحسابات مرتبط بتصنيف نشط آخر.'):checked>500?tr('اختر 500 حساب على الأكثر.'):'';
    group.setCustomValidity(error);
    warning.textContent=error;
    warning.hidden=!error;
    select.disabled=!available;
    clear.disabled=!marked;
    form.querySelector('[data-category-count]').textContent=tr('المحدد')+' '+checked+' · '+tr('نتيجة البحث')+' '+visible;
    form.querySelector('[data-category-empty]').hidden=visible!==0;
  }
  function bulk(value) {
    for (const input of rows) if (!input.parentElement.hidden && !input.disabled) input.checked=value;
    refresh();
  }
  select.addEventListener('click',()=>bulk(true));
  clear.addEventListener('click',()=>bulk(false));
  form.addEventListener('input',event=>{if (event.target.name==='accountSearch') refresh();});
  form.addEventListener('keydown',event=>{
    if (event.target.name==='accountSearch' && event.key==='Enter') event.preventDefault();
  });
  form.addEventListener('change',refresh);
  form.addEventListener('draft-restored',refresh);
  refresh();
}

export function openCategory(ctx,id,row,group='',copy) {
  const {state,tr,E,tf,sf,dialog,formHTML}=ctx;
  const accounts=categoryAccounts(state,row,tr);
  const fields=[
    tf('name',tr('اسم التصنيف'),row?.name),
    {...sf('group',tr('النوع الجذري'),Object.entries(accountGroups(tr)),row?.group ?? copy?.group ?? group,false),
      emptyLabel:tr('جميع الأنواع')},
    {...tf('code',tr('الرمز'),row?.code,false,row?'':tr('يُنشأ الرمز من الاسم إذا تركته فارغًا.')),
      maxLength:50,readOnly:!!row},
    sf('disabled',tr('تعطيل التصنيف'),[['no',tr('لا')],['yes',tr('نعم')]],row?.disabled?'yes':'no'),
    {...tf('description',tr('الوصف'),row?.description ?? copy?.description,false),type:'textarea',full:true,maxLength:2000},
  ];
  const data='data-version="'+(row?.version ?? 0)+'" data-code="'+E(row?.code ?? '')+'"';
  dialog(tr('تصنيف الحساب'),copy?.name || state.name,formHTML(id,fields,accountPicker(ctx,accounts),data));
  bindAccounts(document.getElementById(id),accounts,tr);
}

export function categoryPayload(form,raw) {
  const {code,group,version}=form.dataset;
  const accounts=[...form.querySelectorAll('[name="accounts"]:checked')].map(input=>input.value);
  const values={name:raw.name,group:raw.group ?? group ?? '',description:raw.description ?? '',
    disabled:raw.disabled==='yes',accounts};
  return ['accounting/professional',{kind,code:code || raw.code?.trim() || '',version:Number(version),values}];
}
