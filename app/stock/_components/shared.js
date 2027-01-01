import { matchesSearch } from '../../../public/search-text.js';

export function stockControls(ui) {
  const { model } = ui;
  const { E,I,today,endMonth } = ui.format;
  const { tr } = ui.i18n;
  const { sf,tf,field } = ui.fields;
  const rows = kind => (model.state.stockRecords ?? []).filter(row=>row.kind==='stock-'+kind);
  const settings = () => rows('settings')[0] ?? {expiryDays:30};
  const asOf = () => model.month===today().slice(0,7) ? today() : endMonth(model.month);
  const chooseItems = () => model.state.inventory.map(row=>[row.code,row.name+' · '+row.code+' · '+row.unit]);
  const locations = () => model.state.locations.map(row=>[row.code,row.name+' · '+row.code]);
  const quantity = value => Math.round(Number(value) * 1000);
  const attrs = row => `data-version="${row?.version || 0}" data-original="${E(row?.code)}"`;
  function filters(params,states,extra=[]) {
    const fields = [tf('term',tr('بحث'),params.get('term') || '',false)];
    if (states) fields.push({...sf('status',tr('الحالة'),Object.entries(states),params.get('status'),false),emptyLabel:tr('الكل')});
    return `<form id="stock-filters" class="stock-filters">${[...fields,...extra].map(f=>field({...f,id:'filter-'+f.name})).join('')}
      <button type="submit" class="btn">${I('search')}${E(tr('بحث'))}</button>${ui.stock.link(ui.stock.active(),tr('مسح عوامل التصفية'),{},'btn ghost')}</form>`;
  }
  const matches = (params,...args) => matchesSearch(params.get('term'),...args);
  return { rows, settings, asOf, chooseItems, locations, quantity, attrs, filters, matches };
}
