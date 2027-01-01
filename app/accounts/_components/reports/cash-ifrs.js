// Match the configured category code or its display name. Account numbers
// can be changed independently of the stable codes in the ledger.
const key=value=>(value ?? '').toLowerCase().replace(/[\s_-]+/g,'');
const categories=new Map();
for (const [type,...names] of [
  ['tax','Tax Expense','مصروف الضريبة','مصروف ضريبة الدخل','مصروفات الضرائب'],
  ['finance','Finance Costs','تكاليف التمويل'],
  ['returns','Investment Income','إيرادات الاستثمار','دخل الاستثمار'],
  ['tradeAR','Trade Receivables','الذمم المدينة التجارية'],
  ['inventory','Stock Assets','المخزون','أصول المخزون'],
  ['currentAsset','Other Receivables','Other Current Assets','ذمم مدينة أخرى','الأصول المتداولة الأخرى'],
  ['tradeAP','Trade Payables','الذمم الدائنة التجارية'],
  ['currentLiability','Other Payables','Current Tax Liabilities','Short-term Provisions','Other Current Liabilities',
    'ذمم دائنة أخرى','الالتزامات الضريبية المتداولة','مخصصات قصيرة الأجل','الالتزامات المتداولة الأخرى'],
  ['tangible','Tangible Assets','الأصول الملموسة'],
  ['intangible','Intangible Assets','الأصول غير الملموسة'],
  ['investment','Long-term Investments','Short-term Investments','استثمارات قصيرة الأجل','استثمارات طويلة الأجل'],
  ['borrowings','Long-term Borrowings','Short-term Borrowings','قروض قصيرة الأجل','قروض طويلة الأجل',
    'القروض قصيرة الأجل','القروض طويلة الأجل'],
]) for (const name of names) categories.set(key(name),type);

export function cashIfrs(state,types,tr) {
  const byAccount=new Map();
  for (const row of state.professional ?? []) {
    if (row.kind!=='account-category' || row.disabled || row.deleted) continue;
    const category=[row.code,row.name,...(row.aliases ?? []),...(row.previousNames ?? [])]
      .map(name=>categories.get(key(name))).find(Boolean);
    if (category) for (const id of row.accounts) byAccount.set(id,category);
  }
  const chart=new Map((state.chartOfAccounts ?? []).map(a=>[a.code,a]));
  const trial=new Map(state.trial.map(a=>[a.account,a]));
  const entries=new Map();
  function add(row,id) {
    if (!entries.has(row)) entries.set(row,[]);
    entries.get(row).push(id);
  }
  for (const [id,type] of types) {
    if (type==='cash') continue;
    const category=byAccount.get(id);
    const account=chart.get(id) || trial.get(id);
    const name=account?.name || '';
    const group=trial.get(id)?.group ?? account?.group;
    if (type==='income' || type==='expense' || type==='depreciation') {
      // Uncategorized income and expenses are included in profit before tax.
      // Each adjustment is reversed once on its corresponding flow row.
      // Separate the wallet valuation effect from operating profit. Realized
      // settlement differences remain in the ordinary transaction result.
      if (id==='FX4' || id==='FX5') {
        add('CF_OP100',id);
        add('CF_ADJ_FX',id);
        continue;
      }
      if (category==='tax') {
        add('CF_OP300',id);
        continue;
      }
      add('CF_OP100',id);
      if (type==='depreciation') {
        add('CF_ADJ100',id);
        add('CF_WC_OTHER',id);
      } else if (id==='LN2' || category==='finance') {
        add('CF_ADJ200',id);
        add('CF_OP200',id);
      } else if (category==='returns') {
        add('CF_ADJ300',id);
        add(/dividend|توزيع/i.test(name)?'CF_INV500':'CF_INV400',id);
      }
    } else if (group==='equity' || type==='equity') {
      add(/dividends? paid|توزيعات الأرباح المدفوعة|أرباح موزعة/i.test(name)?'CF_FIN300':'CF_FIN100',id);
    } else if (group==='liability') {
      // Borrowings cannot also increase operating working capital.
      if (id==='LN1' || category==='borrowings') add('CF_FIN200',id);
      else if (category==='tradeAP' || (!category && type==='payable' && id!=='212')) add('CF_WC400',id);
      else add('CF_WC500',id);
    } else if (id==='139' || id==='149' || account?.accountType==='Accumulated Depreciation') {
      // Farm depreciation can be absorbed into inventory or production.
      // Offset the add-back without turning allocations into asset purchases.
      add('CF_WC_OTHER',id);
    } else if (category==='intangible') add('CF_INV200',id);
    else if (category==='investment') add('CF_INV300',id);
    else if (category==='tangible') add('CF_INV100',id);
    else if (category==='currentAsset') add('CF_WC300',id);
    else if (category==='tradeAR' || type==='receivable') add('CF_WC100',id);
    else if (category==='inventory' || type==='stock') add('CF_WC200',id);
    else if (type==='fixed' || account?.accountType==='Capital Work in Progress') add('CF_INV100',id);
    else add('CF_WC300',id);
  }
  const row=(code,label,sign=1)=>({code,label,sign,accounts:entries.get(code) ?? []});
  return [[
    row('CF_OP100',tr('الربح قبل الضريبة')),
    row('CF_ADJ100',tr('الإهلاك والإطفاء'),-1),
    row('CF_ADJ200',tr('تكاليف التمويل'),-1),
    row('CF_ADJ300',tr('إيرادات الاستثمار'),-1),
    row('CF_ADJ_FX',tr('استبعاد فروق إعادة تقييم المحافظ'),-1),
    {code:'CF_OP_BEFORE_WC',label:tr('الربح التشغيلي قبل تغيرات رأس المال العامل'),
      sum:['CF_OP100','CF_ADJ100','CF_ADJ200','CF_ADJ300','CF_ADJ_FX']},
    row('CF_WC100',tr('التغير في الذمم المدينة التجارية')),
    row('CF_WC200',tr('التغير في المخزون')),
    row('CF_WC300',tr('التغير في الأصول المتداولة الأخرى')),
    row('CF_WC400',tr('التغير في الذمم الدائنة التجارية')),
    row('CF_WC500',tr('التغير في الالتزامات المتداولة الأخرى')),
    row('CF_WC_OTHER',tr('تسويات الإهلاك والأرصدة الأخرى')),
    {code:'CF_CASH_GEN',label:tr('النقد الناتج من التشغيل'),
      sum:['CF_OP_BEFORE_WC','CF_WC100','CF_WC200','CF_WC300','CF_WC400','CF_WC500','CF_WC_OTHER']},
    row('CF_OP200',tr('الفوائد وتكاليف التمويل المدفوعة')),
    row('CF_OP300',tr('ضرائب الدخل المدفوعة')),
  ],[
    row('CF_INV100',tr('شراء وبيع الأصول الثابتة')),
    row('CF_INV200',tr('شراء الأصول غير الملموسة')),
    row('CF_INV300',tr('شراء وبيع الاستثمارات')),
    row('CF_INV400',tr('الفوائد المقبوضة')),
    row('CF_INV500',tr('توزيعات الأرباح المقبوضة')),
  ],[
    row('CF_FIN100',tr('التغير في رأس المال والاحتياطيات')),
    row('CF_FIN200',tr('متحصلات القروض وسدادها')),
    row('CF_FIN300',tr('توزيعات الأرباح المدفوعة')),
  ]];
}
