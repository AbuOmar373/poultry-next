import { inGross } from '../../../../public/account-types.js';
import { currencyRequest } from '../../_api/banking.js';
import { baseCurrencies, baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';
import { accountGroups, accountLabel, accountScope } from './account-scope.js';
import { accountTypeLabels } from './account-types.js';

const cashType = type => type==='Bank' || type==='Cash';
const activeCategories = state => state.professional?.filter(c=>c.kind==='account-category' && !c.disabled) ?? [];

export function adjustAccount(form,ctx,changed) {
  const {group,parentCode,kind,accountType,category} = form.elements;
  const parent = ctx.state.chartOfAccounts.find(a=>a.code===parentCode.value);
  if (parent) group.value = parent.group;
  group.disabled = !!parent || !!form.dataset.original;
  const asset = group.value==='asset', branch = kind.value==='group';
  // Choosing another currency opens a wallet in the FX subledger. Its book
  // value posts to FX1, so do not also create a base-currency cash ledger.
  const {currency,precision} = form.elements;
  if (precision) {
    const base = baseCurrency(ctx.state);
    const allowed = asset && !parent && !branch;
    if (!allowed) currency.value = base;
    currency.disabled = !allowed;
    const foreign = !!currency.value && currency.value!==base;
    form.dataset.wallet = String(foreign);
    if (changed==='currency') precision.value = currencyPrecision(currency.value);
    for (const key of ['date','precision']) {
      const input = form.elements[key];
      input.closest('.field').hidden = !foreign;
      input.disabled = !foreign;
    }
    for (const key of ['kind','parentCode','group','accountType']) form.elements[key].closest('.field').hidden = foreign;
    form.querySelector('.coa-flags').hidden = foreign;
    form.elements.namedItem('name').maxLength = foreign ? 80 : 160;
    if (foreign) {
      for (const key of ['category','balanceMustBe','taxRate']) form.elements[key].closest('.field').hidden = true;
      return;
    }
  }
  const builtin = form.dataset.builtin==='true';
  const cashAllowed = asset && (!builtin || kind.value==='cash');
  const cash = kind.querySelector('[value=cash]');
  if (cash) cash.disabled = !cashAllowed;
  if (!asset && kind.value==='cash') kind.value = 'ledger';
  for (const option of accountType.options) if (cashType(option.value)) option.disabled = !cashAllowed;
  if (cashType(accountType.value)) {
    if (!cashAllowed || (changed==='kind' && kind.value==='ledger')) accountType.value = '';
    else if (!branch) kind.value = 'cash';
  }
  for (const c of activeCategories(ctx.state)) {
    const option = [...category.options].find(o=>o.value===c.code);
    option.hidden = option.disabled = !!c.group && c.group!==group.value;
    if (option.disabled && option.selected) category.value = '';
  }
  for (const [name,visible] of [
    ['taxRate',!branch && accountType.value==='Tax'],['category',!branch],['balanceMustBe',!branch],
    ['includeInGross',!branch && ['expense','income'].includes(group.value)],
  ]) {
    const input = form.elements[name];
    input.disabled = !visible;
    input.closest('.field,.checkbox-row').hidden = !visible;
  }
}

export function openChartForm(ctx,action,value,version) {
  const {state,tr,E,sf,tf,nf,dialog,formHTML} = ctx;
  const create = action==='acc-account';
  const row = create ? undefined : state.chartOfAccounts.find(a=>a.code===value);
  if (!create && !row) return;
  const groups = accountGroups(tr);
  const parent = row?.parent || (value.startsWith('parent:')?value.slice(7):'');
  const group = row?.group ?? state.chartOfAccounts.find(a=>a.code===parent)?.group ??
    (Object.hasOwn(groups,value) ? value : 'asset');
  const excluded = row ? accountScope(state.chartOfAccounts,row.code) : new Set();
  const parents = state.chartOfAccounts.filter(a=>a.isGroup && !excluded.has(a.code) &&
    (!a.disabled || a.code===parent) && (create || a.group===group))
    .map(a=>[a.code,groups[a.group]+' · '+accountLabel(a)]);
  const target = {...sf('parentCode',tr('المجموعة الرئيسية'),parents,parent,false),emptyLabel:tr('تحت التصنيف الرئيسي')};
  const identity = [tf('name',tr('اسم الحساب'),row?.name || ''),
    {...tf('code',tr('رقم الحساب'),row ? row.number ?? row.code : '',false,
      create ? tr('اتركه فارغًا للترقيم التلقائي.') : tr('تظل القيود مرتبطة بالحساب بعد تغيير رقمه.')),maxLength:50}];
  const actions = {
    'acc-account':tr('إضافة حساب'),'acc-coa-edit':tr('تعديل الحساب'),
    'acc-coa-rename':tr('تحديث اسم الحساب ورقمه'),'acc-coa-move':tr('نقل إلى مجموعة'),
    'acc-coa-convert':row?.isGroup ? tr('تحويل إلى حساب فرعي') : tr('تحويل إلى مجموعة'),
    'acc-coa-delete':tr('حذف الحساب'),
  };
  const attrs = row ? 'data-original="'+E(row.code)+'" data-version="'+(version ?? row.version ?? 0)+
    '" data-builtin="'+!!row.builtIn+'" data-group="'+row.group+'" data-branch="'+!!row.isGroup+'"' : '';
  let fields = [], extra = '', id = action;
  if (action==='acc-coa-rename') fields = identity;
  else if (action==='acc-coa-move') fields = [{...target,full:true}];
  else if (action==='acc-coa-convert' || action==='acc-coa-delete') {
    const message = action==='acc-coa-delete' ? tr('هل تريد حذف هذا الحساب؟ لا يمكن حذف حساب مرتبط بحركات أو إعدادات.') :
      row.isGroup ? tr('سيصبح الحساب قابلًا للترحيل ولن يقبل حسابات فرعية.') :
        tr('ستقبل المجموعة حسابات فرعية ويتوقف الترحيل المباشر إليها.');
    extra = '<p class="callout">'+E(message)+'</p>';
  } else {
    id = 'acc-account';
    const categories = activeCategories(state);
    const category = row && categories.find(c=>c.accounts.includes(row.code))?.code;
    const kind = row?.isGroup ? 'group' : row?.cash || value==='cash' ? 'cash' : 'ledger';
    const kinds = [['ledger',tr('حساب فرعي')],['group',tr('مجموعة')],['cash',tr('حساب نقدي')]];
    const canOpenWallet = create && value!=='cash';
    const base = baseCurrency(state);
    const currency = canOpenWallet ? sf('currency',tr('عملة الحساب'),baseCurrencies.map(c=>[c,c]),base) :
      {...tf('currency',tr('عملة الحساب'),base,false),readOnly:true};
    fields = [...identity,currency,target,sf('group',tr('التصنيف'),Object.entries(groups),group),
      {...sf('kind',tr('النوع'),kinds.filter(([k])=>!row || (row.isGroup ? k==='group' : k!=='group')),kind),
        disabled:!!row && (row.builtIn || row.isGroup)},
      sf('accountType',tr('نوع الحساب'),Object.entries(accountTypeLabels(tr)),row?.accountType || '',false),
      {...nf('taxRate',tr('نسبة الضريبة'),row?.taxRate ?? '','0.01'),max:100,required:false},
      sf('category',tr('تصنيف الحساب'),categories.map(c=>[c.code,c.name]),category || '',false),
      sf('balanceMustBe',tr('طبيعة الرصيد'),[['Debit',tr('مدين')],['Credit',tr('دائن')]],row?.balanceMustBe || '',false),
      ...(canOpenWallet ? [
        {...ctx.df('date',tr('تاريخ الحركة'),ctx.defaultDate('fx_account')),min:state.start},
        {...nf('precision',tr('منازل العملة العشرية'),2,'1'),max:3},
      ] : []),
    ];
    const flag = (name,label)=>'<label class="checkbox-row"><input type="checkbox" name="'+name+'"'+
      ((name==='includeInGross' ? row && inGross(row) : row?.[name])?' checked':'')+'> '+E(label)+'</label>';
    extra = '<div class="coa-flags">'+flag('frozen',tr('تجميد الترحيل'))+flag('disabled',tr('تعطيل الحساب'))+
      flag('includeInGross',tr('تضمين في مجمل الربح'))+'</div>'+
      '<p class="caption">'+E(tr('تُسجَّل حسابات العملات الأجنبية ضمن أرصدة العملات الأجنبية.'))+'</p>';
  }
  dialog(actions[action],row ? accountLabel(row) : state.name,formHTML(id,fields,extra,attrs));
  const form = document.getElementById(id);
  if (row) form.dataset.originalName = row.name;
  if (id==='acc-account') {
    if (form.elements.precision) form.dataset.ref = ctx.newRef('fx_account');
    adjustAccount(form,ctx);
  }
  if (id==='acc-coa-delete' || id==='acc-coa-convert') form.querySelector('[type=submit]').textContent = actions[id];
  document.getElementById('dialog').reopen = ()=>openChartForm(ctx,action,value,form.dataset.version);
}

export function chartPayload(form,raw) {
  if (form.dataset.wallet==='true') return currencyRequest(form,{
    date:raw.date,ref:raw.code.trim() || form.dataset.ref,fxName:raw.name,currency:raw.currency,precision:raw.precision,
  },'fx_account');
  const {original:originalCode,originalName,version,branch} = form.dataset;
  const value = originalCode ? {version:Number(version)} : {};
  if (form.id==='acc-coa-delete') value.remove = true;
  else if (form.id==='acc-coa-convert') Object.assign(value,{isGroup:branch!=='true',balanceMustBe:'',includeInGross:false});
  else if (form.id==='acc-coa-move') value.parent = raw.parentCode;
  else {
    value.number = raw.code.trim();
    if (raw.name!==originalName) value.name = raw.name;
    if (form.id==='acc-account') {
      const {group,kind} = form.elements;
      Object.assign(value,{parent:raw.parentCode,group:group.value,isGroup:kind.value==='group',cash:kind.value==='cash',
        accountType:raw.accountType,category:raw.category,taxRate:raw.taxRate ?? '',balanceMustBe:raw.balanceMustBe ?? '',
        frozen:raw.frozen==='on',disabled:raw.disabled==='on',includeInGross:raw.includeInGross==='on',currency:raw.currency});
    }
  }
  return ['master',{kind:'account',originalCode,value}];
}
