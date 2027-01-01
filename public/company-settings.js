export const companyTabs=['profile','branches','accounts','closing','trade','stock','dashboard'];
export const companyFlags=['bookAdvancePaymentsInSeparatePartyAccount','autoExchangeRateRevaluation','submitErrJv',
  'enablePerpetualInventory','enableItemWiseInventoryAccount','enableProvisionalAccountingForNonStockItems',
  'enableStockDeliveredButNotBilled','disableSdbnbInSr'];
export const companyWarehouses=['defaultWarehouse','sampleRetentionWarehouse','defaultInTransitWarehouse',
  'defaultWarehouseForSalesReturn','defaultWipWarehouse','defaultFgWarehouse','defaultScrapWarehouse'];

export const countries=('SA AE BH KW OM QA EG JO IQ YE SY LB PS SD LY TN DZ MA MR SO DJ KM IN PK BD NP LK TR US GB '+
  'AD AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BE BF BG BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DK DM DO EC EE EH ER ES ET FI FJ FK FM FO FR GA GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IO IR IS IT JE JM JP KE KG KH KI KN KP KR KY KZ LA LC LI LR LS LT LU LV MC MD ME MF MG MH MK ML MM MN MO MP MQ MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NR NU NZ PA PE PF PG PH PL PM PN PR PT PW PY RE RO RS RU RW SB SC SE SG SH SI SJ SK SL SM SN SR SS ST SV SX SZ TC TD TF TG TH TJ TK TL TM TO TT TV TW TZ UA UG UM UY UZ VA VC VE VG VI VN VU WF WS XK YT ZA ZM ZW').split(' ');
export const abbreviation=name=>Array.from(name.trim().split(/\s+/u).map(part=>Array.from(part)[0]).join('').toUpperCase()).slice(0,12).join('');

// These defaults already have dedicated editors. Read the current version
// instead of keeping a second, potentially stale value in the company record.
export function companyLinks(data) {
  const lookup=(kind,code=kind)=>data.professional?.find(r=>r.kind===kind && r.code===code);
  const center=lookup('dimension','center'),book=lookup('dimension','book');
  const policy=lookup('policy'),budget=lookup('budget-policy');
  return {costCenter:center?.defaultRef || '',defaultFinanceBook:book?.defaultRef || '',
    saleTerm:policy?.saleTerm || '',purchaseTerm:policy?.purchaseTerm || '',exceptionRole:budget?.exceptionRole || '',
    versions:{settings:data.accountingSettings?.version || 0,center:center?.version || 0,book:book?.version || 0,policy:policy?.version || 0,budget:budget?.version || 0}};
}
