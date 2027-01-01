import { baseCurrency, moneyScale } from '../../../public/base-currency.js';
import { matchesSearch } from '../../../public/search-text.js';
import { itemGroupCode } from '../../item-groups/_components/item-groups.js';

function records(state, kind) {
  return new Map((state.stockRecords ?? []).filter(row => row.kind === kind).map(row => [row.code, row]));
}
const choicesFor = row => row?.attributes ?? (row?.attribute ? [{attribute:row.attribute,option:row.option}] : []);

export function stockCatalogue(state, financial) {
  const balances = new Map(state.inventory.map(row => [row.code, row]));
  const attributes = records(state, 'stock-attribute');
  const brands = records(state, 'stock-brand');
  const metadata = records(state, 'stock-item');
  const makers = records(state,'stock-manufacturer');
  const parts = new Map();
  if (financial) for (const part of records(state,'stock-item-manufacturer').values()) {
    if (part.disabled) continue;
    if (!parts.has(part.item)) parts.set(part.item,[]);
    const label = [makers.get(part.manufacturer)?.name,part.partNumber].join(' · ');
    if (part.isDefault) parts.get(part.item).unshift('★ '+label);
    else parts.get(part.item).push(label);
  }
  const items = new Map(state.items.map(item => [item.code, item]));
  const groups = new Map(state.itemGroups.map(group => [group.code, group.name]));
  const purchases = new Map();
  if (financial) for (const move of state.materialMoves) {
    if (move.type === 'purchase' && move.qty > 0) purchases.set(move.item, move);
  }
  const rows = [];
  const cost = row => row?.qty > (row?.rejectedQty ?? 0)
    ? row.value / moneyScale(state) / ((row.qty-(row.rejectedQty ?? 0)) / 1000) : undefined;
  for (const item of state.items) {
    const balance = balances.get(item.code);
    if (!balance && !(financial && item.hasVariants)) continue;
    const link = metadata.get(item.code);
    const brand = brands.get(link?.brand)?.name || item.brand || '';
    const choices = choicesFor(link);
    const result = {
      code:item.code, name:item.name, unit:item.unit, group:groups.get(itemGroupCode(item)),
      disabled:item.disabled, endOfLife:item.endOfLife, qty:balance?.qty,
      hasBatchNo:item.hasBatchNo, hasSerialNo:item.hasSerialNo,
      groupCode:itemGroupCode(item), brand, attribute:choices.map(choice =>
        (attributes.get(choice.attribute)?.name || choice.attribute) + ' · ' + choice.option).join(' / '),
    };
    if (financial) {
      const purchase = purchases.get(item.code);
      Object.assign(result, {
        barcode:item.barcode, template:item.hasVariants, variantOf:item.variantOf,
        parentName:items.get(item.variantOf)?.name, originalBrand:item.brand,
        brandCode:link?.brand, attributeCode:link?.attribute, attributeCodes:choices.map(row=>row.attribute),
        tariff:link?.tariff, manufacturers:parts.get(item.code)?.join(' / '), subcontract:link?.subcontract,
        standard:item.standardRate === '' ? undefined : item.standardRate,
        priceList:item.itemDefaults?.[0]?.priceList, lastCost:cost(purchase), lastDate:purchase?.date,
        average:cost(balance),
      });
    }
    rows.push(result);
  }
  return { rows, brands, attributes };
}

export function createCatalogue(ui) {
  const { model } = ui;
  const { E, Q, N, F, today } = ui.format;
  const { tr } = ui.i18n;
  const { finance } = ui.permissions;
  const { header, panel, table, btn, pill, refText, csv } = ui.widgets;
  const { tf, sf, nf, flag, field, formHTML } = ui.fields;
  const prefix = 'stock-catalogue-';
  const link = (...args) => ui.stock.link(...args);
  const pageSize = 100;
  let page;
  function editItem(row) {
    const href = ui.routing.withPeriod('/items?code=' + encodeURIComponent(row.code) + '#details');
    return `<a class="stock-text" href="${E(href)}" data-action="item-edit" data-value="${E(row.code)}">${E(row.name)}</a>`;
  }
  function filters(view, params, items = false) {
    const option = (key, value, label) => `<option value="${E(value)}"${params.get(key) === value ? ' selected' : ''}>${E(label)}</option>`;
    const group = items ? `<select name="group" aria-label="${E(tr('مجموعة الصنف'))}">
      ${option('group', '', tr('كل المجموعات'))}${model.state.itemGroups.filter(row => row.code !== 'all')
        .map(row => option('group', row.code, row.name)).join('')}</select>
      <select name="status" aria-label="${E(tr('الحالة'))}">${option('status', '', tr('الكل'))}
        ${option('status', 'active', tr('نشط'))}${option('status', 'disabled', tr('معطل'))}
        ${option('status', 'expired', tr('منتهي الصلاحية'))}
        ${finance()?option('status','subcontract',tr('أصناف التعاقد من الباطن')):''}</select>` : '';
    const scope = ['type','ref','item'].filter(key => params.has(key)).map(key =>
      `<input type="hidden" name="${key}" value="${E(params.get(key))}">`).join('');
    return `<form id="stock-catalogue-filters" class="wh-filters" data-view="${E(view)}">${scope}
      <input type="search" name="term" maxlength="160" value="${E(params.get('term'))}"
        aria-label="${E(tr('بحث'))}" placeholder="${E(tr('بحث'))}">${group}
      <button type="submit" class="btn small">${E(tr('تطبيق'))}</button>
      ${link(view, tr('مسح الفلاتر'), {}, 'btn small ghost')}</form>`;
  }

  function definitions(view, params, { brands, attributes, rows }) {
    const brand = view === 'brand';
    const action = prefix + (brand ? 'brand' : 'attribute');
    const title = brand ? tr('العلامات التجارية') : tr('خصائص الأصناف');
    const create = brand ? tr('إضافة علامة تجارية') : tr('إضافة سمة');
    const entries = [...(brand ? brands : attributes).values()];
    const counts = new Map();
    for (const row of rows) {
      for (const key of brand ? [row.brandCode] : row.attributeCodes)
        if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const matches = entries.filter(row => matchesSearch(params.get('term'), row.code, row.name, row.description, row.options));
    return header(title, tr('اربط البيانات بالأصناف من خلال زر التصنيف في دليل المخزون.'),
      btn(create, action, '', 'primary', 'plus') + link('item', tr('الأصناف'))) +
      panel(title + ' · ' + F(matches.length), '', filters(view, params) +
        table([tr('الرمز'), tr('الاسم'), brand ? tr('الوصف') : tr('القيم'), tr('الأصناف المرتبطة'), ''],
          matches.map(row => [
            refText(row.code), E(row.name), brand ? E(row.description || '—') :
              row.options.map(option => pill(option)).join(' '),
            counts.has(row.code) ? link('item', F(counts.get(row.code)), { type:view, ref:row.code }) : F(0),
            btn(tr('تعديل'), action, row.code, 'small', 'edit'),
          ]), { mobileLabels:true, empty:tr('لا توجد نتائج'), hint:entries.length ? tr('مسح الفلاتر') : create }));
  }

  function render(view, params = new URLSearchParams(), exporting = false) {
    const financial = finance();
    if (!financial && view !== 'item') return '';
    if (!exporting) page = undefined;
    const catalogue = stockCatalogue(model.state, financial);
    if (view === 'brand' || view === 'item-attribute') return definitions(view, params, catalogue);
    const variants = view === 'item-variants', prices = view === 'item-prices';
    const title = variants ? tr('متغيرات الأصناف') : prices ? tr('أسعار الأصناف') : tr('الأصناف');
    const now = today();
    const status = row => row.disabled ? 'disabled' : row.endOfLife && row.endOfLife < now ? 'expired' : 'active';
    const statusLabels = { active:tr('نشط'), disabled:tr('معطل'), expired:tr('منتهي الصلاحية') };
    const ref = params.get('ref'), brand = params.get('type') === 'brand';
    const tariff = params.get('type') === 'tariff';
    const scope = ref && (tariff ? { name:ref } : (brand ? catalogue.brands : catalogue.attributes).get(ref));
    const rows = catalogue.rows.filter(row =>
      (variants ? row.variantOf || row.template : !row.template) &&
      (!params.get('item') || params.get('item') === row.code || (variants && params.get('item') === row.variantOf)) &&
      (!ref || (brand ? row.brandCode === ref : tariff ? row.tariff === ref : row.attributeCodes?.includes(ref))) &&
      (!params.get('group') || ui.masters.groupDesk.contains(params.get('group'), row.groupCode)) &&
      (!params.get('status') || status(row) === params.get('status') || params.get('status')==='subcontract' && row.subcontract) &&
      matchesSearch(params.get('term'), row.code, row.name, row.group, row.barcode, row.brand, row.originalBrand,
        row.attribute, row.parentName, row.variantOf, row.priceList,row.tariff,row.manufacturers,row.subcontract?.supplier));
    if (variants) rows.sort((a, b) => (a.variantOf || a.code).localeCompare(b.variantOf || b.code) ||
      Number(!!b.template) - Number(!!a.template));
    const pricesHint = tr('سعر البيع من بطاقة الصنف. تشمل تكلفة آخر استلام المصاريف المحمّلة على المخزون لكل وحدة.') +
      ' · ' + baseCurrency(model.state);
    const description = prices ? pricesHint : variants ? tr('أنشئ متغيّرًا من قالب الصنف، ثم اربطه بقيمة السمة.') :
      tr('اختر الصنف لمراجعة رصيده وحركاته بوحدة المخزون.');
    const heads = [tr('الصنف'), tr('الرمز'), tr('وحدة المخزون')];
    if (prices) heads.push(tr('قائمة الأسعار'), tr('سعر البيع القياسي'), tr('تكلفة آخر استلام'), tr('التاريخ'), tr('متوسط الوحدة'));
    else heads.push(variants ? tr('قالب الصنف') : tr('مجموعة الصنف'), tr('العلامة التجارية'), tr('السمة'),
      tr('الحالة'), tr('الرصيد'));
    const showParts = financial && !prices && rows.some(r=>r.manufacturers || r.tariff);
    if (showParts) heads.push(tr('مصنّعو الأصناف'),tr('رقم التعرفة الجمركية'));
    const contractors = financial && !prices && rows.some(r=>r.subcontract);
    if (contractors) heads.push(tr('المقاول الافتراضي'));
    const values = row => prices ? [row.priceList, row.standard, row.lastCost, row.lastDate, row.average] :
      [variants ? (row.template ? tr('قالب') : row.parentName) : row.group, row.brand, row.attribute,
        statusLabels[status(row)], row.qty == null ? '' : row.qty / 1000,
        ...(showParts ? [row.manufacturers,row.tariff] : []), ...(contractors ? [row.subcontract?.supplier] : [])];
    if (exporting) return csv(view, heads, rows.map(row => [row.name, row.code, row.unit, ...values(row)]));
    const show = row => {
      const data = values(row);
      const cells = prices ? [E(data[0] || '—'), N(data[1], 4), N(data[2], 4), refText(data[3] || '—'), N(data[4], 4)] :
        [E(data[0] || '—'), E(row.brand || '—'), E(row.attribute || '—'),
          pill(data[3], status(row) === 'active' ? 'open' : 'closed'), Q(row.qty)];
      if (showParts) cells.push(row.template ? '—' : link('item-manufacturer',row.manufacturers || tr('إضافة'),
        {item:row.code},'stock-text'),E(row.tariff || '—'));
      if (contractors) cells.push(row.subcontract?
        link('subcontracting-order',row.subcontract.supplier,{item:row.code},'stock-text'):'—');
      const buttons = row.template ? row.disabled ? '' : btn(tr('إضافة متغيّر'), 'item-variant', row.code, 'small', 'plus') :
        link('stock-balance', tr('الرصيد'), { item:row.code }) +
        link('stock-ledger', tr('الحركات'), { item:row.code }, 'btn small ghost') +
        (financial && !prices ? btn(tr('التصنيف'), prefix + 'item', row.code, 'small ghost', 'edit') : '');
      const label = financial ? editItem(row) : link('stock-balance', row.name, { item:row.code }, 'stock-text');
      const tracking=[
        row.hasBatchNo && link('batch',tr('الدفعة'),{item:row.code},'stock-text'),
        row.hasSerialNo && link('serial-no',tr('الأرقام التسلسلية'),{item:row.code},'stock-text'),
      ].filter(Boolean).join(' · ');
      return [label+(tracking?'<br><small>'+tracking+'</small>':''), refText(row.code), E(row.unit), ...cells,
        '<div class="actions">' + buttons + '</div>'];
    };
    const create = financial ? `<a class="btn primary" href="${E(ui.routing.withPeriod('/items?new=1#details'))}"
      data-action="item-edit">${E(tr('أضف صنفًا'))}</a>` : '';
    const links = financial && !prices && !variants ?
      link('brand', tr('العلامات التجارية')) + link('item-attribute', tr('خصائص الأصناف')) +
      link('item-variants', tr('متغيرات الأصناف')) + link('item-prices', tr('أسعار الأصناف')) :
      variants ? link('item-variant-settings',tr('إعدادات متغيرات الأصناف')) : '';
    const tools = rows.length ? btn(tr('تصدير CSV'), prefix + 'export', view + '?' + params, 'small', 'download') : '';
    page = index => {
      const start = index * pageSize, end = Math.min(start + pageSize, rows.length);
      const controls = rows.length <= pageSize ? '' : `<div class="actions stock-report-page">
        ${index ? btn(tr('السابق'), prefix + 'page', index - 1, 'small') : ''}
        <bdi>${F(start + 1)}–${F(end)} / ${F(rows.length)}</bdi>
        ${end < rows.length ? btn(tr('التالي'), prefix + 'page', index + 1, 'small') : ''}
      </div>`;
      return table([...heads, ''], rows.slice(start, end).map(show),
        { mobileLabels:true, empty:tr('لا توجد نتائج'), hint:tr('مسح الفلاتر') }) + controls;
    };
    return header(title, description, create + links) +
      panel(title + ' · ' + F(rows.length), scope?.name || params.get('item') || '',
        filters(view, params, true) + '<div data-stock-catalogue>' + page(0) + '</div>', tools);
  }

  function contractorFields(contract) {
    const meta=records(model.state,'stock-warehouse');
    const warehouses=model.state.locations.filter(loc=>!meta.get(loc.code)?.isRejected)
      .map(loc=>[loc.code,loc.name+' · '+loc.code]);
    const fields=[
      {...tf('supplier',tr('المقاول الافتراضي'),contract?.supplier),partyType:'purchase'},
      sf('warehouse',tr('مستودع المورّد'),warehouses,contract?.warehouse),
      nf('rate',tr('أجرة المورّد للوحدة')+' · '+baseCurrency(model.state),contract?.rate ?? '0','0.0001'),
      {...nf('leadDays',tr('مدة التعاقد بالأيام'),contract?.leadDays ?? 0,'1'),max:365},
    ];
    return `<section data-subcontract-fields hidden>
      <p class="caption">${E(tr('ينقل أمر التعاقد المواد إلى مستودع المورّد ويضيف أجرة الوحدة إلى تكلفة الإنتاج عند الاستلام.'))}</p>
      <div class="form-grid">${fields.map(field).join('')}</div></section>`;
  }

  function dialog(action, id) {
    if (!finance()) return;
    const item = action === prefix + 'item', brand = action === prefix + 'brand';
    const kind = item ? 'stock-item' : brand ? 'stock-brand' : 'stock-attribute';
    const row = records(model.state, kind).get(id);
    let fields, title, hint = '';
    if (item) {
      const source = model.state.items.find(item => item.code === id);
      if (!source) return;
      title = source.name + ' · ' + tr('التصنيف');
      const brands = [...records(model.state, 'stock-brand').values()];
      const attrs = [...records(model.state, 'stock-attribute').values()];
      const required = source.variantOf && records(model.state,'stock-item-variant-settings').get('settings')?.attributes;
      const tariffs = [...records(model.state,'stock-customs-tariff-number').values()];
      fields = [
        { ...sf('brand', tr('العلامة التجارية'), brands.map(b => [b.code, b.name]), row?.brand, false),
          emptyLabel:source.brand || tr('— اختر —') },
        ...attrs.map((attr,i) => {
          const current = choicesFor(row).find(choice=>choice.attribute===attr.code)?.option;
          return sf(i ? 'choice-'+attr.code : 'choice',attr.name,
            attr.options.map(option=>[JSON.stringify([attr.code,option]),option]),
            current ? JSON.stringify([attr.code,current]) : '',!!required?.includes(attr.code));
        }),
        ...(tariffs.length ? [sf('tariff',tr('رقم التعرفة الجمركية'),
          tariffs.map(t=>[t.code,[t.code,t.description].filter(Boolean).join(' · ')]),row?.tariff,false)] : []),
        {...flag('subcontract',tr('إسناد التجميعة تلقائيًا إلى مقاول'),row?.subcontract?'yes':'no'),full:true,
          help:tr('يسري الإعداد على أوامر التجميعات الفرعية الجديدة عند اعتماد خطة الإنتاج.')},
      ];
      hint = tr('عند ترك العلامة فارغة، تظهر العلامة المسجلة في بطاقة الصنف.');
    } else {
      title = brand ? id ? tr('تعديل علامة تجارية') : tr('إضافة علامة تجارية') :
        id ? tr('تعديل سمة') : tr('إضافة سمة');
      fields = [
        { ...tf('code', tr('الرمز'), id), readOnly:!!id, maxLength:50 },
        tf('name', tr('الاسم'), row?.name),
        brand ? { ...tf('description', tr('الوصف'), row?.description, false), type:'textarea', full:true } :
          { ...tf('options', tr('القيم'), row?.options.join('\n'), true, tr('اكتب كل قيمة في سطر مستقل.')),
            type:'textarea', maxLength:1000, full:true },
      ];
    }
    ui.fields.dialog(title, hint, formHTML(action + '-form', fields, item?contractorFields(row?.subcontract):'',
      `data-version="${row?.version || 0}" data-original="${E(id)}" data-kind="${kind}"`));
    if (item) {
      const form=document.getElementById(action+'-form');
      const section=form.querySelector('[data-subcontract-fields]');
      const toggle=()=>{
        section.hidden=form.elements.subcontract.value!=='yes';
        for (const input of section.querySelectorAll('input,select,button')) input.disabled=section.hidden;
      };
      form.elements.subcontract.addEventListener('change',toggle);
      form.addEventListener('draft-restored',toggle);
      toggle();
    }
  }

  function submit(form) {
    const { code, choice, ...values } = Object.fromEntries(new FormData(form));
    if (form.id === prefix + 'filters') return ui.stock.go(form.dataset.view, values);
    if (!finance()) return;
    const { kind, version, original } = form.dataset;
    if (kind === 'stock-item') {
      if (values.subcontract==='yes') {
        const {supplier,warehouse,rate,leadDays}=values;
        values.subcontract={supplier,warehouse,rate,leadDays:Number(leadDays),currency:baseCurrency(model.state)};
      } else if (records(model.state,kind).get(original)?.subcontract) values.subcontract=null;
      else delete values.subcontract;
      for (const key of ['supplier','warehouse','rate','leadDays']) delete values[key];
      const inputs = [choice];
      for (const key of Object.keys(values)) if (key.startsWith('choice-')) {
        inputs.push(values[key]);
        delete values[key];
      }
      const selected = inputs.filter(Boolean).map(input => {
        const [attribute,option] = JSON.parse(input);
        return {attribute,option};
      });
      if (selected.length > 1) values.attributes = selected;
      else Object.assign(values,selected[0] || {attribute:'',option:''});
    }
    return ui.stock.save({ kind, code:original || code, version:Number(version), values });
  }
  function action(name, id) {
    if (name === prefix + 'page') {
      const container = ui.root.querySelector('[data-stock-catalogue]');
      if (!page || !container) return;
      container.innerHTML = page(Number(id));
      container.scrollIntoView({ block:'start' });
      return;
    }
    if (name === prefix + 'export') {
      const [view, query] = id.split('?');
      return render(view, new URLSearchParams(query), true);
    }
    if (finance()) return ui.dialogs.openDialog(name, id);
  }
  return { render:(view, params) => render(view, params), action, dialog, submit };
}
