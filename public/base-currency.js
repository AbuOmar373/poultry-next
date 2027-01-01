// Keep an explicit ledger scale across browsers and server versions, even
// when the locale's default cash rounding differs (e.g. Iraqi dinars).
const thousandths = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
export const baseCurrencies = Object.freeze((
  'SAR USD EUR AED QAR EGP GBP INR ' + [...thousandths].join(' ') + ' ' +
  'AMD AOA ARS AUD AWG AZN BAM BBD BDT BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CNY CRC CUP CVE CZK ' +
  'DKK DOP DZD ERN ETB FJD FKP GEL GHS GIP GMD GTQ GYD HKD HNL HTG ILS JMD KES KGS KHR KYD KZT LKR LRD ' +
  'LSL MAD MDL MKD MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD PAB PEN PGK PHP PLN ' +
  'RON RSD RUB SBD SCR SDG SEK SGD SHP SLE SRD SSP STN SVC SZL THB TJS TMT TOP TRY TTD TWD TZS UAH UYU ' +
  'UZS VES WST XCD XCG ZAR ZMW ZWG'
).split(' '));

export function baseCurrency(data) {
  return data?.baseCurrency ?? data?.professional?.find(row => row.kind === 'company')?.currency ?? 'SAR';
}

export function currencyPrecision(data) {
  return thousandths.has(typeof data === 'string' ? data : baseCurrency(data)) ? 3 : 2;
}

export const moneyScale = data => 10 ** currencyPrecision(data);
export const currencyStep = data => currencyPrecision(data) === 3 ? '0.001' : '0.01';

// Definitions without a monetary value may be set up before the company.
const neutral = new Set(['cost_center', 'finance_book', 'payment_term', 'payment_mode', 'tax_template', 'statement_template']);
export function currencyLocked(data) {
  return !!(data.currencyLocked || data.closedThrough || data.events?.some(e => !e.voided && !neutral.has(e.type)) ||
    data.budgets?.some(plan => plan.lines.length) || data.professional?.some(row => row.kind === 'annual-budget' || row.kind==='budget-document' && !row.deleted ||
      (row.kind==='company' && (row.monthlySalesTarget>0 || row.creditLimit>0)) ||
      (row.kind==='stock-shipment' && row.standalone && row.valueOfGoods>0) ||
      (['stock-standard-cost','stock-supplier-quote','stock-purchase-receipt','stock-delivery-note',
        'stock-sales-order','stock-purchase-order'].includes(row.kind) && !row.cancelled) ||
      (['stock-work-order','stock-subcontract-order'].includes(row.kind) && !row.cancelled && Number(row.rate)>0) ||
      (row.kind==='stock-item' && Number(row.subcontract?.rate)>0) ||
      (row.kind==='stock-bom' && !row.cancelled && row.secondary?.some(l=>Number(l.rate)>0)) ||
      (['stock-workstation','stock-job-card'].includes(row.kind) && !row.cancelled && Number(row.hourlyRate ?? row.rate)>0) ||
      (row.kind==='stock-voucher' && row.status==='draft' && row.lines.some(l=>l.amount || l.price)) ||
      (row.kind==='distribution-target' && !row.deleted && row.amount>0) ||
      (row.kind === 'tax-withholding-category' && !row.deleted && row.rates.some(rate=>Number(rate.singleThreshold) || Number(rate.cumulativeThreshold)))) ||
    data.items?.some(item => Number(item.standardRate) > 0 || Number(item.valuationRate) > 0));
}
